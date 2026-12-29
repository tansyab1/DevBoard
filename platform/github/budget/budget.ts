import type { UsageEvent } from "@/features/usage/application";
import type { RateLimitResource } from "@/platform/metrics/labels";
import { createWrites } from "../breaker/writes";
import type {
  Budget,
  Outcome,
  PartOptions,
  PauseRecorder,
  RequestInfo,
  Reservation,
} from "../gateway";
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
import type { LimitStore } from "./store";

export interface BudgetOptions extends Pick<PartOptions, "clock" | "log" | "onResume"> {
  readonly pauses: PauseRecorder;
  readonly store: LimitStore;
  /** Never fails. */
  readonly record: (event: UsageEvent, generation: number) => Promise<unknown>;
}

/** What a request that may leave has taken. */
interface Grant {
  readonly resource: RateLimitResource;
  readonly payment: Payment;
  readonly generation: number;
}

/** After "Delete all data", only these may leave. Nothing about them is stored then. */
const isAllowedAfterDeletion = ({ purpose, cost }: RequestInfo): boolean =>
  purpose === "revoke" || cost === 0;

/** The budget over any store. `index.ts` connects it with the database. */
export function createBudgetOn(options: BudgetOptions): Budget {
  const { clock, log, store, record } = options;
  const pace = createPace(clock);
  const pause = createPause(options);
  const storeLater = createWrites(options);
  /**
   * The rows as they were last. GitHub does not forget what was used before "Delete all data", so a new row
   * starts from here. The request that gives the token back is counted only here.
   */
  const remembered = new Map<RateLimitResource, LimitRow>();
  const firstRow = (resource: RateLimitResource) => remembered.get(resource) ?? newRow(clock.now());

  /** `undefined`: all data was deleted, and nothing was stored. */
  async function change<T extends { readonly row: LimitRow }>(
    { resource, generation }: Pick<Grant, "resource" | "generation">,
    work: (row: LimitRow, blockedUntil: number) => T,
  ): Promise<T | undefined> {
    const target = { resource, generation, first: firstRow(resource) };
    const result = await store.change(target, (row, blockedUntil) => {
      const value = work(row, blockedUntil);
      return { row: value.row, value };
    });
    if (result.outcome === "refused") return undefined;
    remembered.set(resource, result.value.row);
    return result.value;
  }

  function changeInMemory<T extends { readonly row: LimitRow }>(
    resource: RateLimitResource,
    work: (row: LimitRow, blockedUntil: number) => T,
  ): T {
    const value = work(firstRow(resource), 0);
    remembered.set(resource, value.row);
    return value;
  }

  /** Counts what a request has cost in the end, and how long GitHub wants to hear nothing. */
  async function count(grant: Grant, outcome: Outcome, until: number): Promise<void> {
    const { resource, payment } = grant;
    const work = (row: LimitRow) => {
      const now = clock.now();
      return { row: blocked(settled(refreshed(row, now), payment, outcome, now), until) };
    };
    try {
      if (!(await change(grant, work))) changeInMemory(resource, work);
    } catch (error) {
      // What was reserved stays counted, so the count is rather too high than too low.
      log.error("What a request to GitHub has cost is not stored", { resource }, error);
      if (until === 0) return;
      // A restart must not forget the pause. Written twice, it is the same.
      storeLater(async () => {
        await change(grant, (row) => ({ row: blocked(row, until) }));
      });
    }
  }

  async function settle(grant: Grant, hitsBefore: number, outcome: Outcome): Promise<void> {
    const hit = outcome.isSent ? outcome.hit : null;
    if (!hit) {
      pause.answered(outcome, hitsBefore);
      return count(grant, outcome, 0);
    }
    // In memory first, so that nothing leaves while the database works.
    const { until, isNew } = pause.hit(hit, hitsBefore);
    await count(grant, outcome, until);
    if (!isNew) return;
    const fields = { resource: grant.resource, kind: hit.kind };
    await record({ name: "rate_limit_hit", fields }, grant.generation);
  }

  const refusedUntil = (until: number): Reservation => ({
    isGranted: false,
    reason: "rate_limit",
    expectedAt: new Date(until),
  });

  /** Takes the cost from the budget, or says why it cannot. */
  async function take(request: RequestInfo): Promise<Grant | Reservation> {
    const activeUntil = pause.activeUntil();
    if (activeUntil !== undefined) return refusedUntil(activeUntil);
    const { resource } = request;
    const generation = await store.generation();
    const work = (
      stored: LimitRow,
      blockedUntil: number,
    ): Decision | { readonly row: LimitRow; readonly blockedUntil: number } => {
      const now = clock.now();
      const row = refreshed(stored, now);
      return blockedUntil > now ? { row, blockedUntil } : pay(row, request, now);
    };
    let answer = await change({ resource, generation }, work);
    if (!answer) {
      if (!isAllowedAfterDeletion(request)) return { isGranted: false, reason: "budget" };
      answer = changeInMemory(resource, work);
    }
    if ("blockedUntil" in answer) {
      pause.found(answer.blockedUntil);
      return refusedUntil(answer.blockedUntil);
    }
    if (answer.payment) return { resource, generation, payment: answer.payment };
    return { isGranted: false, reason: "budget", expectedAt: new Date(answer.expectedAt) };
  }

  async function reserve(request: RequestInfo, signal?: AbortSignal): Promise<Reservation> {
    const endTurn = await pace.takeTurn(request.purpose, signal);
    let isGranted = false;
    try {
      const grant = await take(request);
      if ("isGranted" in grant) return grant;
      const giveBack = () => count(grant, { isSent: false }, 0);
      try {
        signal?.throwIfAborted();
        await pace.space(signal);
      } catch (error) {
        await giveBack();
        // The clock may fail with an error of its own.
        signal?.throwIfAborted();
        throw error;
      }
      // Another request may have run into a limit meanwhile.
      const activeUntil = pause.activeUntil();
      if (activeUntil !== undefined) {
        await giveBack();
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

  return { reserve };
}
