import "server-only";
import { sql } from "drizzle-orm";
import type { Database } from ".";
import { errorCode } from "./migration-error";
import { instanceState } from "./schema";

/*
 * The one row of `instance_state` orders every write against "Delete all data", "Sign out everywhere", a
 * purge and a reconcile (ADR-0007, plan.md §4.2). These functions open the transaction, take the lock,
 * check the state, and only then hand the transaction to the writer.
 *
 * Every writer keeps this order, or it can deadlock with another one: this lock, then the app rows by ID,
 * then runs, items and people by ID and the other children, and job rows last. Only a deletion locks the
 * table by name, before its row. Inside `write`, never call GitHub, and never call one of these functions
 * again: it would wait on a second connection for the first.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type LockMode = "key share" | "no key update" | "update";
declare const instanceLock: unique symbol;

/**
 * A transaction that holds the lock. Code that writes asks for this type, so that it cannot run without,
 * and names the mode if not every one will do.
 */
export type LockedTransaction<M extends LockMode = LockMode> = Transaction & {
  readonly [instanceLock]: M;
};

/** What a write is checked against. `dataGeneration` goes up with every "Delete all data". */
export type InstanceState = Pick<typeof instanceState.$inferSelect, "status" | "dataGeneration">;

/** `refused`: everything was deleted since the work started, so its result must be dropped. */
export type WriteResult<T> =
  | { readonly outcome: "written"; readonly value: T }
  | { readonly outcome: "refused"; readonly reason: "unconfigured" | "old_generation" };

type Write<T, M extends LockMode> = (
  transaction: LockedTransaction<M>,
  state: InstanceState,
) => Promise<T>;

/**
 * How the wait for the lock ends without it: the statement limit of the pool, which is 5 seconds, or the
 * deadline of a deletion. PostgreSQL's `lock_timeout` is not used, because it counts each wait of the one
 * statement anew, so a writer behind a waiting deletion could wait twice as long.
 */
const WAIT_ENDED = ["57014", "25P04"];
/** "Delete all data" may take this long (ADR-0007). */
const LONGEST_DELETION_MS = 30_000;

/** The lock was not free in time. Nothing was written, so the caller may say so and try again. */
export class InstanceLockTimeoutError extends Error {
  override readonly name = "InstanceLockTimeoutError";

  constructor() {
    super("The lock on instance_state was not free in time. Nothing was written.");
  }
}

/** The migration makes the row and nothing deletes it, so this database is damaged. */
export class InstanceStateMissingError extends Error {
  override readonly name = "InstanceStateMissingError";

  constructor() {
    super("The table instance_state has no row.");
  }
}

const CHECKED = { status: instanceState.status, dataGeneration: instanceState.dataGeneration };

/** The state when a piece of work starts. Its generation goes with the work until `writeWithLock()`. */
export async function readInstanceState(db: Pick<Database, "select">): Promise<InstanceState> {
  return onlyRow(await db.select(CHECKED).from(instanceState));
}

function onlyRow([state]: readonly InstanceState[]): InstanceState {
  if (!state) throw new InstanceStateMissingError();
  return state;
}

/**
 * For every writer that plan.md §4.2 does not name below. `key share` lets other writers run at the same
 * time. `no key update` is for a purge, an import, a reconcile, and a change of `instance_state` itself:
 * they run one after the other.
 */
export async function writeWithLock<T, M extends "key share" | "no key update">(
  db: Database,
  { lock, generation }: { readonly lock: M; readonly generation: number },
  write: Write<T, M>,
): Promise<WriteResult<T>> {
  return transactionWithLock(db, lock, async (transaction, state) => {
    if (state.status === "unconfigured") return { outcome: "refused", reason: "unconfigured" };
    if (state.dataGeneration !== generation)
      return { outcome: "refused", reason: "old_generation" };
    return { outcome: "written", value: await write(transaction, state) };
  });
}

/**
 * Only for the owner's sign-in. It skips the check: a session is either deleted with everything else or
 * belongs to a new sign-in (ADR-0007).
 */
export function signInWithLock<T>(db: Database, write: Write<T, "key share">): Promise<T> {
  return transactionWithLock(db, "key share", write);
}

/**
 * Only for "Sign out everywhere" and "Delete all data": waits for the writers before it, and later ones
 * queue behind it, also while it still waits. If it gives up, they go on at once. With `timeLeftMs`, this
 * time replaces the limits of the pool and covers the wait and every statement.
 */
export function deleteWithLock<T>(
  db: Database,
  write: Write<T, "update">,
  { timeLeftMs }: { readonly timeLeftMs?: number } = {},
): Promise<T> {
  return transactionWithLock(db, "update", write, timeLeftMs);
}

const holders = new WeakSet<object>();

/** For code that gets its transaction through a library, where the type is lost. */
export function assertInstanceLock(transaction: object): asserts transaction is LockedTransaction {
  if (!holders.has(transaction)) throw new TypeError("This transaction holds no instance lock.");
}

async function transactionWithLock<T, M extends LockMode>(
  db: Database,
  mode: M,
  write: Write<T, M>,
  timeLeftMs?: number,
): Promise<T> {
  const failures: unknown[] = [];
  const run = async (transaction: Transaction): Promise<T> => {
    try {
      if (timeLeftMs !== undefined) await setDeadline(transaction, timeLeftMs);
      const state = await lockState(transaction, mode);
      holders.add(transaction);
      return await write(transaction as LockedTransaction<M>, state);
    } catch (error) {
      failures.push(error);
      throw error;
    } finally {
      holders.delete(transaction);
    }
  };
  try {
    // At a higher level, a writer that waited for a deletion would fail instead of seeing the new state.
    return await db.transaction(run, { isolationLevel: "read committed" });
  } catch (error) {
    // After a lost connection, Drizzle throws the error of its ROLLBACK and hides the first one.
    throw failures.length > 0 ? failures[0] : error;
  }
}

async function lockState(transaction: Transaction, mode: LockMode): Promise<InstanceState> {
  try {
    if (mode === "update") await lockTable(transaction);
    return onlyRow(await transaction.select(CHECKED).from(instanceState).for(mode));
  } catch (error) {
    if (WAIT_ENDED.includes(errorCode(error) ?? "")) throw new InstanceLockTimeoutError();
    throw error;
  }
}

/**
 * Shared row locks do not queue behind a `FOR UPDATE` that waits, so writers that overlap could pass a
 * deletion until it gives up. Table locks do queue, and every row lock brings one that conflicts with this.
 * The row is free afterwards, so the deletion waits only once. PostgreSQL's manual does not promise the
 * queue; the tests do (`document-gaps-m0`, DG-6).
 */
async function lockTable(transaction: Transaction): Promise<void> {
  await transaction.execute(sql`lock table ${instanceState} in exclusive mode`);
}

async function setDeadline(transaction: Transaction, timeLeftMs: number): Promise<void> {
  // PostgreSQL reads 0 as "no limit".
  if (!Number.isInteger(timeLeftMs) || timeLeftMs < 1 || timeLeftMs > LONGEST_DELETION_MS) {
    throw new RangeError("The time left must be 1 to 30000 whole milliseconds.");
  }
  await transaction.execute(sql`set local statement_timeout = 0`);
  // A running limit keeps its old end when only its length changes, so it is switched off first.
  await transaction.execute(sql`set local transaction_timeout = 0`);
  await transaction.execute(
    sql`select set_config('transaction_timeout', ${String(timeLeftMs)}, true)`,
  );
}
