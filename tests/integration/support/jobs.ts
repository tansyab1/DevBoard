import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { expect, onTestFinished, vi } from "vitest";
import type { Database } from "@/platform/db";
import { writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import { instanceState } from "@/platform/db/schema";
import { JOBS, startJobs, type Jobs, type JobSettings } from "@/platform/jobs";
import { createLogger } from "@/platform/logging";
import type { TestDatabase, TestPostgres } from "./postgres";

/** Stands for the name of a repository. No table of pg-boss may ever hold it. */
export const MARKER = "MARKER-acme-secret-repo";
const GENERATION = 3;
export const UNTIL = { timeout: 60_000, interval: 50 };
export const LOCK = { lock: "key share", generation: GENERATION } as const;

export async function activeInstance(postgres: TestPostgres): Promise<TestDatabase> {
  const database = await postgres.createDatabase();
  await database.owner.update(instanceState).set({ status: "active", dataGeneration: GENERATION });
  return database;
}

interface Started {
  readonly jobs: Jobs;
  readonly log: string[];
}

/** Our jobs, with every queue ready. They stop before the pools of the test end. */
export async function start(
  { app }: TestDatabase,
  process: "web" | "worker" = "worker",
  definitions?: readonly JobSettings[],
): Promise<Started> {
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line));
  const jobs = await startJobs({ pool: app.$client, process, log, definitions });
  onTestFinished(() => jobs.stop({ timeoutMs: 1_000 }));
  await jobs.prepareQueues();
  return { jobs, log: lines };
}

/** pg-boss as it is, to show what our code prevents and to play a second process. */
export async function startRaw({ app }: TestDatabase): Promise<PgBoss> {
  const boss = new PgBoss({
    db: { executeSql: (text, values) => app.$client.query(text, values as unknown[]) },
    migrate: false,
    persistWarnings: false,
    persistQueueStats: false,
    registerInstance: false,
    supervise: false,
    schedule: false,
  });
  boss.on("error", () => {});
  await boss.start();
  onTestFinished(() => boss.stop({ graceful: false }));
  return boss;
}

interface JobRow extends Record<string, unknown> {
  readonly id: string;
  readonly state: string;
  readonly priority: number;
  readonly data: unknown;
  readonly output: unknown;
}

export async function jobRows(db: Database, queue: string): Promise<JobRow[]> {
  const { rows } = await db.execute<JobRow>(
    sql`select id, state, priority, data, output from pgboss.job where name = ${queue} order by created_on, id`,
  );
  return rows;
}

/** Every table of the schema `pgboss` that holds the text in any column of any row. */
export async function tablesWith(db: Database, text: string): Promise<string[]> {
  const { rows } = await db.execute<{ name: string }>(sql`
    select relname as name from pg_class
    where relnamespace = 'pgboss'::regnamespace and relkind = 'r' order by 1`);
  expect(rows.map(({ name }) => name)).toEqual(expect.arrayContaining(["job_common", "queue"]));
  const found: string[] = [];
  for (const { name } of rows) {
    const table = sql`pgboss.${sql.identifier(name)}`;
    const hits = await db.execute(
      sql`select 1 from ${table} as t where strpos(t::text, ${text}) > 0 limit 1`,
    );
    if (hits.rows.length > 0) found.push(name);
  }
  return found;
}

export const settled = (db: Database, queue: string, amount = 1) =>
  vi.waitFor(async () => {
    const ended = (await jobRows(db, queue)).filter(({ state }) =>
      ["completed", "failed"].includes(state),
    );
    expect(ended).toHaveLength(amount);
    return ended;
  }, UNTIL);

export const inLock = <T>(db: Database, write: (transaction: LockedTransaction) => Promise<T>) =>
  writeWithLock(db, LOCK, write);

/** Queues one job in a transaction of its own. */
export async function queue(
  jobs: Jobs,
  db: Database,
  appId: string,
  priority?: "manual" | "webhook" | "import",
): Promise<string> {
  const result = await inLock(db, (transaction) =>
    jobs.send(transaction, JOBS.appSync, { appId }, { priority }),
  );
  if (result.outcome !== "written") throw new Error(result.reason);
  return result.value;
}
