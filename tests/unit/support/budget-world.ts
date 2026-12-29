import { vi, type Mock } from "vitest";
import { createLogger } from "@/platform/logging";
import type {
  Outcome,
  Purpose,
  RequestInfo,
  Reservation,
  TokenAdmission,
} from "@/platform/github/gateway";
import { createBudgetOn } from "@/platform/github/budget/budget";
import type { LimitRow } from "@/platform/github/budget/shares";
import type { Change, ChangeOptions, LimitStore } from "@/platform/github/budget/store";

export const NOW = Date.parse("2026-12-29T12:00:00Z");
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const LIMIT = 5_000;
export const ALL = LIMIT / 2;

type Granted = Extract<Reservation, { isGranted: true }>;
type Refused = Extract<Reservation, { isGranted: false }>;
type Resource = RequestInfo["resource"];

interface World {
  time: number;
  waits: readonly { readonly due: number; readonly resolve: () => void }[];
  rows: Partial<Record<Resource, LimitRow>>;
  generation: number;
  isDeleted: boolean;
  /** All data is deleted, and set up again, right after the next change of a row. */
  isDeletedNext: boolean;
  storeFails: boolean;
  /** While it is set, changes of a row wait for it. `changes` counts them. */
  held: Promise<void> | undefined;
  changes: number;
  recordFails: boolean;
  events: unknown[];
  lines: string[];
  /** The rows of `sync_pauses`. */
  recorded: { kind: string; startedAt: number; endedAt?: number }[];
  onResume: Mock<() => void>;
  budget: ReturnType<typeof newBudget>;
}

/** Everything around one budget. `resetWorld` makes it new for each test. */
export const world = {} as World;

export const clock = {
  now: () => world.time,
  wait: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const entry = { due: world.time + ms, resolve };
      world.waits = [...world.waits, entry];
      signal?.addEventListener("abort", () => {
        world.waits = world.waits.filter((other) => other !== entry);
        reject(signal.reason as Error);
      });
    }),
};
export const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Moves the time from one timer to the next. */
export async function pass(ms: number): Promise<void> {
  const end = world.time + ms;
  await flush();
  for (;;) {
    const next = Math.min(...world.waits.map(({ due }) => due));
    if (next > end) break;
    world.time = Math.max(world.time, next);
    const ready = world.waits.filter(({ due }) => due <= world.time);
    world.waits = world.waits.filter(({ due }) => due > world.time);
    for (const { resolve } of ready) resolve();
    await flush();
  }
  world.time = end;
}

export const storedRows = () => Object.values(world.rows);

/** Lets every change of a row wait, until the result is called. */
export function holdStore(): () => void {
  let release = () => {};
  world.held = new Promise((resolve) => (release = resolve));
  return () => {
    world.held = undefined;
    release();
  };
}

/** Like `rate_limit_state`, one change after the other. */
export const memoryStore: LimitStore = {
  generation: () => Promise.resolve(world.generation),
  pauses: () =>
    world.storeFails
      ? Promise.reject(new Error("the database is out"))
      : Promise.resolve(storedRows()),
  change: async <T>({ resource, first, ...options }: ChangeOptions, change: Change<T>) => {
    world.changes++;
    if (world.held) await world.held;
    if (world.storeFails) throw new Error("the database is out");
    if (world.isDeleted) return { outcome: "refused", reason: "unconfigured" };
    if (options.generation !== world.generation)
      return { outcome: "refused", reason: "old_generation" };
    const { row, value } = change(world.rows[resource] ?? first, storedRows());
    world.rows = { ...world.rows, [resource]: row };
    if (world.isDeletedNext) {
      Object.assign(world, { rows: {}, generation: world.generation + 1, isDeletedNext: false });
    }
    return { outcome: "written", value };
  },
};

export const newBudget = () =>
  createBudgetOn({
    clock,
    onResume: world.onResume,
    log: createLogger((line) => world.lines.push(line)),
    pauses: {
      started: (kind, startedAt) => {
        world.recorded.push({ kind, startedAt: startedAt.getTime() });
        return Promise.resolve();
      },
      becamePartial: () => Promise.resolve(),
      ended: (_kind, endedAt) => {
        const last = world.recorded.at(-1);
        if (last) last.endedAt = endedAt.getTime();
        return Promise.resolve();
      },
    },
    store: memoryStore,
    record: (event, atGeneration) => {
      if (world.recordFails) return Promise.resolve(false);
      world.events.push({ event, generation: atGeneration });
      return Promise.resolve(true);
    },
  });

export const request = (purpose: Purpose, more: Partial<RequestInfo> = {}): RequestInfo => ({
  purpose,
  resource: "rest",
  cost: 1,
  repository: undefined,
  ...more,
});
/** Reserves, and lets the time pass that the pace needs. */
export async function reserve(purpose: Purpose, more?: Partial<RequestInfo>): Promise<Reservation> {
  const reservation = world.budget.reserve(request(purpose, more));
  let hasEnded = false;
  void reservation.catch(() => {}).finally(() => (hasEnded = true));
  await flush();
  for (let step = 0; !hasEnded && step < 100; step++) await pass(100);
  return reservation;
}
export const granted = (reservation: Reservation): Granted => {
  if (!reservation.isGranted) throw new Error(`refused: ${reservation.reason}`);
  return reservation;
};
export const refused = (reservation: Reservation | TokenAdmission): Refused => {
  if (reservation.isGranted) throw new Error("granted");
  return reservation;
};

export const answer = (more: Partial<Extract<Outcome, { isSent: true }>> = {}): Outcome => ({
  isSent: true,
  status: 200,
  numbers: null,
  hit: null,
  ...more,
});
export const secondary = (retryAt: number | null): Outcome =>
  answer({ status: 403, hit: { kind: "secondary", retryAt } });
export const numbers = (used: number, limit = LIMIT, resetAt = NOW + HOUR) => ({
  numbers: { limit, used, remaining: limit - used, resetAt },
});

/** Sends until there is no room, and says how many left. */
export async function sendAll(purpose: Purpose, atMost = Infinity): Promise<number> {
  for (let sent = 0; sent < atMost; sent++) {
    const reservation = await reserve(purpose);
    if (!reservation.isGranted) return sent;
    await reservation.settle(answer());
  }
  return atMost;
}
export const restRow = (more: Partial<LimitRow> = {}): LimitRow => ({
  limit: LIMIT,
  used: 0,
  resetAt: NOW + HOUR,
  blockedUntil: 0,
  scheduledTokens: 60,
  starTokens: 25 / 3,
  refilledAt: NOW,
  ...more,
});
export const used = () => world.rows.rest?.used;

/** Call it before each test. */
export function resetWorld(): void {
  Object.assign(world, {
    time: NOW,
    waits: [],
    rows: {},
    generation: 1,
    isDeleted: false,
    isDeletedNext: false,
    storeFails: false,
    held: undefined,
    changes: 0,
    recordFails: false,
    events: [],
    lines: [],
    recorded: [],
    onResume: vi.fn<() => void>(),
  } satisfies Omit<World, "budget">);
  world.budget = newBudget();
}
