import { sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { vi } from "vitest";
import type { Database } from "@/platform/db";
import { deleteWithLock, type LockedTransaction } from "@/platform/db/instance-lock";

/*
 * Runs a writer against "Delete all data", in both orders, on real connections. Nothing here waits for a
 * fixed time: PostgreSQL says who waits for whom.
 *
 * Until T-109, the deletion is this file's own: the lock, every table and every job, and a new generation.
 */

/** The accesses of `TestDatabase` that a race needs. */
interface RaceDatabase {
  readonly app: Database;
  readonly owner: Database;
}

export interface RaceResult<T> {
  /** How the writer ended. */
  readonly writer: PromiseSettledResult<T>;
  /** Every table but `instance_state` that has rows after both have ended. */
  readonly tablesWithRows: readonly string[];
}

const LIMIT = { timeout: 30_000, interval: 10 };

/**
 * The deletion has the lock, the writer comes and waits, then the deletion commits. Fails if the writer
 * does not wait, because then it writes without the lock.
 */
export async function deletionFirst<T>(
  { app, owner }: RaceDatabase,
  writer: () => Promise<T>,
): Promise<RaceResult<T>> {
  const { running } = await deleteWithLock(app, async (transaction) => {
    const started = track(writer());
    await waitBehind(owner, await backendOf(transaction), started, "wait for the deletion");
    await deleteEverything(transaction);
    return { running: started };
  });
  return { writer: await running.settled, tablesWithRows: await tablesWithRows(owner) };
}

/**
 * The writer has the lock and is stopped at its first write to `table`. The deletion comes and waits, the
 * writer goes on and commits, and then the deletion. Fails if the deletion does not wait for the writer,
 * or fails itself, for example with a deadlock.
 */
export async function writerFirst<T>(
  { app, owner }: RaceDatabase,
  table: PgTable,
  writer: () => Promise<T>,
): Promise<RaceResult<T>> {
  const { running, deletion } = await owner.transaction(async (barrier) => {
    await barrier.execute(sql`lock table ${table} in share mode`);
    const started = track(writer());
    const goal = `write to ${getTableConfig(table).name}`;
    const writerPid = await waitBehind(owner, await backendOf(barrier), started, goal);
    const deleting = track(deleteWithLock(app, deleteEverything));
    await waitBehind(owner, writerPid, deleting, "wait for the writer");
    return { running: started, deletion: deleting };
  });
  const [writerEnd, deletionEnd] = await Promise.all([running.settled, deletion.settled]);
  if (deletionEnd.status === "rejected") throw deletionEnd.reason;
  return { writer: writerEnd, tablesWithRows: await tablesWithRows(owner) };
}

export interface Tracked<T> {
  readonly settled: Promise<PromiseSettledResult<T>>;
  readonly hasEnded: () => boolean;
}

/** Follows work that goes on meanwhile. A failure is not lost and does not end the test early. */
export function track<T>(work: Promise<T>): Tracked<T> {
  let ended = false;
  const settled = Promise.allSettled([work]).then(([result]) => {
    ended = true;
    return result;
  });
  return { settled, hasEnded: () => ended };
}

/**
 * Waits until a connection waits for a lock of one of these process IDs, and gives the ID of the one that
 * waits. Name every holder: PostgreSQL waits for them one by one and shows only the current one. Fails at
 * once if `work` ends before that.
 */
export async function waitBehind(
  observer: Database,
  holders: number | readonly number[],
  work: Tracked<unknown>,
  goal: string,
): Promise<number> {
  const wanted = new Set([holders].flat());
  return vi.waitUntil(async () => {
    const hasEnded = work.hasEnded();
    const { rows } = await observer.execute<{ pid: number; blockers: number[] }>(
      sql`select pid, pg_blocking_pids(pid) as blockers from pg_locks where not granted`,
    );
    const waiting = rows.find(({ blockers }) => blockers.some((pid) => wanted.has(pid)));
    if (waiting) return waiting.pid;
    if (!hasEnded) return undefined;
    const end = await work.settled;
    throw new Error(`It ended and did not ${goal}.`, {
      cause: end.status === "rejected" ? end.reason : undefined,
    });
  }, LIMIT);
}

export async function backendOf(connection: Pick<Database, "execute">): Promise<number> {
  const { rows } = await connection.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  if (!rows[0]) throw new Error("PostgreSQL gave no process ID.");
  return rows[0].pid;
}

interface TableRow extends Record<string, unknown> {
  readonly name: string;
  /** The tables whose rows refer to this one. */
  readonly children: readonly string[];
}

async function applicationTables(db: Pick<Database, "execute">): Promise<TableRow[]> {
  const { rows } = await db.execute<TableRow>(sql`
    select c.relname as name, array(
      select distinct child.relname::text from pg_constraint f join pg_class child on child.oid = f.conrelid
      where f.contype = 'f' and f.confrelid = c.oid and f.conrelid <> c.oid
    ) as children
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'instance_state'
    order by 1`);
  return rows;
}

/** Children first, as ADR-0007 asks, then the jobs, then the one row that stays. */
export async function deleteEverything(transaction: LockedTransaction): Promise<void> {
  let left = await applicationTables(transaction);
  while (left.length > 0) {
    const names = new Set(left.map(({ name }) => name));
    const free = left.filter(({ children }) => !children.some((child) => names.has(child)));
    if (free.length === 0) throw new Error("The tables refer to each other in a circle.");
    for (const { name } of free) {
      await transaction.execute(sql`delete from ${sql.identifier(name)}`);
    }
    left = left.filter((table) => !free.includes(table));
  }
  await transaction.execute(sql`delete from pgboss.job`);
  await transaction.execute(sql`
    update instance_state set status = 'unconfigured', data_generation = data_generation + 1,
      next_slot_number = default, sync_interval_minutes = default, include_forks = default,
      include_archived = default`);
}

export async function tablesWithRows(db: Pick<Database, "execute">): Promise<string[]> {
  const found: string[] = [];
  const names = (await applicationTables(db)).map(({ name }) => sql.identifier(name));
  for (const table of [...names, sql`pgboss.job`]) {
    const { rows } = await db.execute(sql`select 1 from ${table} limit 1`);
    if (rows.length > 0) found.push("value" in table ? table.value : "pgboss.job");
  }
  return found;
}
