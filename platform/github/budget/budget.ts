import type { UsageEvent } from "@/features/usage/application";
import { RATE_LIMIT_RESOURCES, type RateLimitResource } from "@/platform/metrics/labels";
import { createWrites } from "../breaker/writes";
import type {
  Budget,
  Outcome,
  PartOptions,
  PauseRecorder,
  RequestInfo,
  Reservation,
} from "../gateway";
import type { RateLimitHit } from "../schemas";
import { createPace } from "./pace";
import { createPause } from "./pause";
import {
  blocked,
  newRow,
  pay,
  refreshed,
  settled,
  type Decision,
  type LimitRow,
  type Payment,
} from "./shares";
import type { Change, LimitStore } from "./store";

export interface BudgetOptions extends Pick<PartOptions, "clock" | "log" | "onResume"> {
  readonly pauses: PauseRecorder;
  readonly store: LimitStore;
  /** `false`: the event was not stored, or all data was deleted meanwhile. */
  readonly record: (event: UsageEvent, generation: number) => Promise<boolean>;
}

type Refusal = Extract<Reservation, { isGranted: false }>;

interface Target {
  readonly resource: RateLimitResource;
  /** Of the data when the request started. */
  readonly generation: number;
}
/** What a request that may leave has taken. */
interface Grant extends Target {
  readonly payment: Payment;
}

type RowChange<T extends { readonly row: LimitRow }> = (...stored: Parameters<Change<T>>) => T;

/** After "Delete all data", only these leave: one gives the token back, the others cost nothing. */
const leavesAfterDeletion = ({ purpose, cost }: RequestInfo): boolean =>
  purpose === "revoke" || cost === 0;

const refusedUntil = (until: number): Refusal => ({
  isGranted: false,
  reason: "rate_limit",
  expectedAt: new Date(until),
});

/** The budget over any store. `index.ts` connects it with the database. */
export function createBudgetOn(options: BudgetOptions): Required<Budget> {
  const { clock, log, store, record } = options;
  const pace = createPace(clock);
  const pause = createPause({ ...options, onEnd: () => storePause(clearPauses) });
  const storePause = createWrites(options);
  /** A queue of its own: an event that cannot be stored must not hold up a pause. */
  const storeEvent = createWrites(options);
  /**
   * The rows as they were last. GitHub does not forget what was used before "Delete all data", so a new row
   * starts from here. The request that gives the token back is counted only here.
   */
  const remembered = new Map<RateLimitResource, LimitRow>();
  const firstRow = (resource: RateLimitResource) => remembered.get(resource) ?? newRow(clock.now());

  /** `undefined`: all data was deleted, and nothing was stored. */
  async function change<T extends { readonly row: LimitRow }>(
    { resource, generation }: Target,
    work: RowChange<T>,
  ): Promise<T | undefined> {
    const target = { resource, generation, first: firstRow(resource) };
    const result = await store.change(target, (...stored) => {
      const value = work(...stored);
      return { row: value.row, value };
    });
    if (result.outcome === "refused") return undefined;
    remembered.set(resource, result.value.row);
    return result.value;
  }

  function changeInMemory<T extends { readonly row: LimitRow }>(
    resource: RateLimitResource,
    work: RowChange<T>,
  ): T {
    const value = work(firstRow(resource), []);
    remembered.set(resource, value.row);
    return value;
  }

  async function count(
    target: Target,
    work: RowChange<{ row: LimitRow }>,
  ): Promise<"stored" | "deleted" | "failed"> {
    try {
      if (await change(target, work)) return "stored";
      changeInMemory(target.resource, work);
      return "deleted";
    } catch (error) {
      // What was reserved stays counted, so the count is rather too high than too low.
      const { resource } = target;
      log.error("What a request to GitHub has cost is not stored", { resource }, error);
      return "failed";
    }
  }

  const settledRow = (row: LimitRow, payment: Payment, outcome: Outcome): LimitRow => {
    const now = clock.now();
    return settled(refreshed(row, now), payment, outcome, now);
  };
  const giveBack = ({ payment, ...target }: Grant) =>
    count(target, (row) => ({ row: settledRow(row, payment, { isSent: false }) }));

  /** Stores the pause and its event, and what the request has cost if it was counted. */
  async function meetLimit(
    target: Target,
    hit: RateLimitHit,
    hitsBefore: number,
    cost: (row: LimitRow) => LimitRow,
  ): Promise<void> {
    // In memory first, so that nothing leaves while the database works.
    const { until, isNew } = pause.hit(hit, hitsBefore);
    const { resource, generation } = target;
    const fields = { resource, kind: hit.kind };
    const isRecorded = async () =>
      !isNew || (await record({ name: "rate_limit_hit", fields }, generation));

    const result = await count(target, (row) => ({ row: blocked(cost(row), until) }));
    if (result === "deleted") return;
    if (result === "failed") {
      // A restart must not forget the pause. The end as it is then: the clock can have been set back.
      storePause(async () => {
        await change(target, (row) => ({ row: blocked(row, pause.activeUntil() ?? 0) }));
      });
    }
    if (result === "stored" && (await isRecorded())) return;
    storeEvent(async () => {
      // After "Delete all data" there is nothing left to store.
      if (!(await change(target, (row) => ({ row })))) return;
      if (!(await isRecorded())) throw new Error("The usage event of a limit is not stored");
    });
  }

  /**
   * A row that nobody uses would keep the end of a pause that is over, and with a clock that is set back
   * later the next worker would start it again.
   */
  async function clearPauses(): Promise<void> {
    const generation = await store.generation();
    for (const resource of RATE_LIMIT_RESOURCES) {
      await change({ resource, generation }, (row) => ({
        row: pause.activeUntil() === undefined ? { ...row, blockedUntil: 0 } : row,
      }));
    }
  }

  async function settle(grant: Grant, hitsBefore: number, outcome: Outcome): Promise<void> {
    const { payment, ...target } = grant;
    const cost = (row: LimitRow) => settledRow(row, payment, outcome);
    const hit = outcome.isSent ? outcome.hit : null;
    if (hit) return meetLimit(target, hit, hitsBefore, cost);
    pause.answered(outcome, hitsBefore);
    await count(target, (row) => ({ row: cost(row) }));
  }

  /** Takes the cost from the budget, or says why it cannot. */
  async function take(request: RequestInfo): Promise<Grant | Refusal> {
    const activeUntil = pause.activeUntil();
    if (activeUntil !== undefined) return refusedUntil(activeUntil);
    const { resource } = request;
    const target = { resource, generation: await store.generation() };
    const work: RowChange<Decision | { row: LimitRow; pausedUntil: number }> = (stored, pauses) => {
      const now = clock.now();
      pause.found(pauses);
      const pausedUntil = pause.activeUntil();
      const row = refreshed(stored, now);
      if (pausedUntil !== undefined) return { row, pausedUntil };
      // The pause is over, also if the clock was set back and the row says otherwise.
      return pay({ ...row, blockedUntil: Math.min(row.blockedUntil, now) }, request, now);
    };
    let answer = await change(target, work);
    if (!answer) {
      if (!leavesAfterDeletion(request)) return { isGranted: false, reason: "budget" };
      answer = changeInMemory(resource, work);
    }
    if ("pausedUntil" in answer) return refusedUntil(answer.pausedUntil);
    if (answer.payment) return { ...target, payment: answer.payment };
    return { isGranted: false, reason: "budget", expectedAt: new Date(answer.expectedAt) };
  }

  /** The database cannot be stopped, so what it still grants after the signal is given back. */
  function takeUntil(request: RequestInfo, signal: AbortSignal): Promise<Grant | Refusal> {
    return new Promise((resolve, reject) => {
      // It can have come after the wait for the turn. A listener would not hear of it any more.
      if (signal.aborted) return reject(signal.reason as Error);
      let hasLeft = false;
      const leave = () => {
        hasLeft = true;
        reject(signal.reason as Error);
      };
      signal.addEventListener("abort", leave, { once: true });
      const end = (work: () => void, workAfter: () => void) => {
        signal.removeEventListener("abort", leave);
        (hasLeft ? workAfter : work)();
      };
      take(request).then(
        (answer) =>
          end(
            () => resolve(answer),
            () => void ("payment" in answer && giveBack(answer)),
          ),
        (error: Error) =>
          end(
            () => reject(error),
            () => log.warn("A reservation that nobody waits for has failed", {}, error),
          ),
      );
    });
  }

  async function reserve(request: RequestInfo, signal?: AbortSignal): Promise<Reservation> {
    const endTurn = await pace.takeTurn(request.purpose, signal);
    let isGranted = false;
    try {
      const grant = await (signal ? takeUntil(request, signal) : take(request));
      if ("isGranted" in grant) return grant;
      try {
        await pace.space(request.purpose, signal);
      } catch (error) {
        await giveBack(grant);
        throw error;
      }
      // Another request may have run into a limit meanwhile.
      const activeUntil = pause.activeUntil();
      if (activeUntil !== undefined) {
        await giveBack(grant);
        return refusedUntil(activeUntil);
      }
      isGranted = true;
      const hits = pause.hits();
      return {
        isGranted,
        settle: (outcome) => {
          endTurn();
          return settle(grant, hits, outcome);
        },
      };
    } finally {
      if (!isGranted) endTurn();
    }
  }

  return {
    reserve,
    async admitToken() {
      if (pause.activeUntil() === undefined) pause.found(await store.pauses());
      const activeUntil = pause.activeUntil();
      if (activeUntil !== undefined) return refusedUntil(activeUntil);
      const target = { resource: "rest", generation: await store.generation() } as const;
      const hits = pause.hits();
      return {
        isGranted: true,
        hitLimit: (hit) => meetLimit(target, hit, hits, (row) => refreshed(row, clock.now())),
      };
    },
  };
}
