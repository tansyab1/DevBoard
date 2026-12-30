import { asc, eq, type SQL } from "drizzle-orm";
import type { PgTable, SelectedFields } from "drizzle-orm/pg-core";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import type { PackageLookup } from "@/features/packages/application/lookup";
import { refreshPackageVersions } from "@/features/packages/application";
import {
  readEnrichTarget,
  requestOf,
  storeOfApp,
} from "@/features/trends/application/contributors";
import type { Database } from "@/platform/db";
import { apps, packages } from "@/platform/db/schema";
import { writeWithLock } from "@/platform/db/instance-lock";
import type { GithubGateway } from "@/platform/github/gateway";
import { deletionFirst, writerFirst } from "@/tests/support/deletion-race";
import { startFakeGithub } from "@/tools/fake-github/server";
import { appEnrich } from "@/worker/handlers/app-enrich";
import { ago, DAY, MINUTE, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { listen } from "./support/proxy";
import { setupPostgres } from "./support/postgres";
import { present } from "./support/schema";

/*
 * The package versions of `app-enrich` (R-022, R-023) with a real database, the fake GitHub, the fake registries
 * and a real sync before.
 */

const CHECK = "GET /repos/{owner}/{repo}";
const NPM = { "package.json": JSON.stringify({ name: "demo-kit" }) };
const BOTH = { ...NPM, "pyproject.toml": '[project]\nname = "Demo_Kit"\n' };
const postgres = setupPostgres();
let world: SyncWorld;
let registries: Awaited<ReturnType<typeof startFakeGithub>>;
let addresses: { npmRegistryUrl: string; pypiUrl: string };

beforeEach(async () => {
  [world, registries] = await Promise.all([startSyncWorld(postgres), startFakeGithub()]);
  onTestFinished(() => registries.close());
  addresses = { npmRegistryUrl: registries.urls.npm, pypiUrl: registries.urls.pypi };
  registries.control.putPackage({
    registry: "npm",
    name: "demo-kit",
    versions: ["1.0.0", "1.2.3"],
  });
  registries.control.putPackage({ registry: "pypi", name: "demo-kit", versions: ["0.9"] });
});

interface EnrichOptions {
  readonly gateway?: GithubGateway;
  readonly signal?: AbortSignal;
}
/** One job, as the queue runs it. */
function enrich({ gateway, signal = new AbortController().signal }: EnrichOptions = {}) {
  const config = {
    ...{
      environment: "test",
      githubApiUrl: registries.urls.api,
      githubWebUrl: registries.urls.web,
    },
    ...addresses,
  };
  const context = { ...world.context, config } as typeof world.context;
  return appEnrich(gateway ? { ...context, gateway } : context).run(
    { appId: world.appIdOf() },
    {
      jobId: "",
      signal,
      write: (db, lock, write) => {
        signal.throwIfAborted();
        return writeWithLock(db, lock, write);
      },
    },
  );
}
/** What the registries were asked since the last call. */
function asked(): string[] {
  const sent = registries.control.requests({});
  registries.control.clearRequests();
  return sent.map(({ service, path }) => `${service} ${path}`).toSorted();
}
const stored = async () =>
  (await world.owner.select().from(packages).orderBy(asc(packages.registry))).map(
    ({ registry, name, latestVersion, lookupStatus }) => [
      registry,
      name,
      latestVersion,
      lookupStatus,
    ],
  );
const setPrivate = (isPrivate: boolean) =>
  world.control.updateRepository({ id: world.repositoryOf(), private: isPrivate });
const syncAgain = async () => {
  await world.makeDue();
  await world.run();
};
/** Files on GitHub, and a sync that has stored them. */
async function given(files: Record<string, string>) {
  world.content({ files, commits: 1 });
  await world.run();
}

describe("a public repository", () => {
  test("a real app-enrich job stores the version", async () => {
    await given(BOTH);
    expect([asked(), await stored()]).toEqual([[], []]);
    await enrich();
    expect(await stored()).toEqual([
      ["npm", "demo-kit", "1.2.3", "found"],
      ["pypi", "Demo_Kit", "0.9", "found"],
    ]);
    expect(asked()).toEqual(["npm /demo-kit/latest", "pypi /pypi/demo-kit/json"]);
    const [row] = await world.owner.select().from(packages);
    expect(row?.checkedAt?.getTime()).toBeGreaterThan(ago(MINUTE).getTime());
  });

  test("a later job stores the newer version", async () => {
    await given(NPM);
    await enrich();
    registries.control.putPackage({ registry: "npm", name: "demo-kit", versions: ["2.0.0"] });
    await enrich();
    expect(await stored()).toEqual([["npm", "demo-kit", "2.0.0", "found"]]);
  });

  test("a package that the files name no more is gone", async () => {
    await given(BOTH);
    await enrich();
    world.control.push({
      repository: world.repositoryOf(),
      files: { "package.json": JSON.stringify({ name: "other-kit" }), "pyproject.toml": null },
    });
    await syncAgain();
    await enrich();
    expect(await stored()).toEqual([["npm", "other-kit", null, "not_published"]]);
  });

  test("without a package nobody is asked, not even GitHub", async () => {
    await given({ "package.json": JSON.stringify({ name: "demo-kit", private: true }) });
    const checks: string[] = [];
    await enrich({ gateway: world.watched({ asked: (name) => checks.push(name) }) });
    expect(checks).not.toContain(CHECK);
    expect([asked(), await stored()]).toEqual([[], []]);
  });

  test("a name that breaks the rules of the registry is not asked for and not stored", async () => {
    await given({ "package.json": JSON.stringify({ name: "../../x" }) });
    await enrich();
    expect([asked(), await stored()]).toEqual([[], []]);
  });
});

describe("the registry fails", () => {
  const answer = (status: number) =>
    registries.control.addFailures({
      match: { service: "npm" },
      effects: { type: "answer", status },
    });

  test("it is stored as failed without a version, the other registry is not touched, and the job is fine", async () => {
    await given(BOTH);
    await enrich();
    answer(503);
    await expect(enrich()).resolves.toBeUndefined();
    expect(await stored()).toEqual([
      ["npm", "demo-kit", null, "failed"],
      ["pypi", "Demo_Kit", "0.9", "found"],
    ]);
    const log = world.logged.join("\n");
    expect(log).toContain('"code":"unexpected_status"');
    expect(log).not.toContain("demo-kit");
  });

  test.each([
    ["markup", "<b>1.0.0</b>"],
    ["5,000 characters", "1".repeat(5_000)],
  ])("a version with %s is refused like a failed lookup", async (_, version) => {
    registries.control.putPackage({ registry: "npm", name: "demo-kit", versions: [version] });
    await given(NPM);
    await enrich();
    expect(await stored()).toEqual([["npm", "demo-kit", null, "failed"]]);
  });

  test("a job that has to stop during a lookup stores nothing", async () => {
    await given(NPM);
    registries.control.addFailures({ match: { service: "npm" }, effects: { type: "hang" } });
    const stop = new AbortController();
    const job = enrich({ signal: stop.signal });
    await vi.waitUntil(() => registries.control.requests({ kind: "npm_package" }).length > 0);
    const stoppedAt = performance.now();
    stop.abort(new Error("stop"));
    await expect(job).rejects.toThrow("stop");
    // It does not wait for the time limit of the registry, which is 10 seconds.
    expect(performance.now() - stoppedAt).toBeLessThan(5_000);
    expect(await stored()).toEqual([]);
  });
});

describe("a private repository (R-023)", () => {
  test("a private repository sends 0 requests", async () => {
    setPrivate(true);
    await given(BOTH);
    const sent: string[] = [];
    await enrich({ gateway: world.watched({ asked: (name) => sent.push(name) }) });
    // Not even a question to GitHub, because the answer is stored.
    expect(sent).not.toContain(CHECK);
    expect(asked()).toEqual([]);
    expect(await stored()).toEqual([
      ["npm", "demo-kit", null, "private_not_checked"],
      ["pypi", "Demo_Kit", null, "private_not_checked"],
    ]);
  });

  test("public to private while queued sends 0 and deletes the version", async () => {
    await given(NPM);
    await enrich();
    expect(asked()).toHaveLength(1);
    // The job is queued, and no sync has seen the change yet.
    setPrivate(true);
    await enrich();
    expect(asked()).toEqual([]);
    expect(await stored()).toEqual([["npm", "demo-kit", null, "private_not_checked"]]);
  });

  test("a sync that sees the change deletes the version, and the job after it sends 0", async () => {
    await given(NPM);
    await enrich();
    asked();
    setPrivate(true);
    await syncAgain();
    expect(await stored()).toEqual([["npm", "demo-kit", null, "private_not_checked"]]);
    await enrich();
    expect(asked()).toEqual([]);
  });

  test("a sync that sees the change during the lookup keeps the version out", async () => {
    await given(NPM);
    const gateway = world.interruptedAt(CHECK, async () => {
      setPrivate(true);
      await syncAgain();
    });
    await enrich({ gateway });
    expect(await stored()).toEqual([["npm", "demo-kit", null, "private_not_checked"]]);
  });

  test.each([
    ["hidden", { visibility: "hidden", hiddenAt: new Date(), syncGeneration: 1 }],
    ["hidden and shown again", { syncGeneration: 1 }],
  ] as const)("an app that is %s during a lookup stores nothing", async (_, values) => {
    await given(NPM);
    await enrich({ gateway: world.interruptedAt(CHECK, () => world.setApp(values)) });
    expect(asked()).toHaveLength(1);
    expect(await stored()).toEqual([]);
  });

  test("an app that is purged between its files and its visibility sends 0", async () => {
    await given(NPM);
    const appId = world.appIdOf();
    const { signal } = new AbortController();
    const context = { ...world.context, signal, write: writeWithLock };
    const target = present(await readEnrichTarget(context.database, appId));
    /** The app goes right before it is read, so its files are known and it is not. */
    const database = {
      select: (fields: SelectedFields) => ({
        from: (table: PgTable) => ({
          where: async (condition: SQL) => {
            if (table === apps) await world.owner.delete(apps).where(eq(apps.id, appId));
            return context.database.select(fields).from(table).where(condition);
          },
        }),
      }),
    } as unknown as Database;
    const [ask, checks] = [vi.fn<PackageLookup["ask"]>(), [] as string[]];
    await refreshPackageVersions({
      ...{ database, appId, ask, request: requestOf(target, context) },
      gateway: world.watched({ asked: (name) => checks.push(name) }),
      store: (store) => storeOfApp(context, target, store),
    });
    expect(ask).not.toHaveBeenCalled();
    expect(checks).toEqual([]);
    expect(await stored()).toEqual([]);
  });

  test.each([404, 500])("a failed visibility check sends 0 (%i)", async (status) => {
    await given(NPM);
    const { control } = world;
    const effect = { type: "answer", status } as const;
    const gateway = world.watched({
      asked: (name) => {
        if (name === CHECK) control.addFault({ match: { kind: "repository" }, effect, times: 20 });
      },
    });
    await expect(enrich({ gateway })).rejects.toThrow();
    expect([asked(), await stored()]).toEqual([[], []]);
  });

  test("another repository that has the name now sends 0", async () => {
    await given(NPM);
    const gateway = world.watched({
      answered: (name, answer) => {
        if (name !== CHECK) return answer;
        const { data } = answer as { data: object };
        return { ...(answer as object), data: { ...data, id: 1 } };
      },
    });
    await expect(enrich({ gateway })).rejects.toThrow();
    expect([asked(), await stored()]).toEqual([[], []]);
  });

  test("private to public sends exactly 1", async () => {
    setPrivate(true);
    await given(NPM);
    await enrich();
    setPrivate(false);
    await world.owner.execute("delete from pgboss.job where name = 'app-enrich'");
    await syncAgain();
    // The sync itself asks for the job.
    expect(await world.queued("app-enrich")).toHaveLength(1);
    await enrich();
    expect(asked()).toEqual(["npm /demo-kit/latest"]);
    expect(await stored()).toEqual([["npm", "demo-kit", "1.2.3", "found"]]);
  });
});

describe("what leaves DevBoard", () => {
  test("a registry gets the name of the package and nothing of GitHub", async () => {
    const seen: { url: string | undefined; headers: IncomingHttpHeaders }[] = [];
    const server = createServer(({ url, headers }, response) => {
      seen.push({ url, headers });
      response.setHeader("content-type", "application/json").end('{"version":"3.0.0"}');
    });
    const cleanUps: (() => unknown)[] = [];
    onTestFinished(async () => {
      for (const cleanUp of cleanUps) await cleanUp();
    });
    const port = await listen(server, cleanUps);
    addresses = { ...addresses, npmRegistryUrl: `http://127.0.0.1:${String(port)}` };
    await given(NPM);
    await enrich();
    expect(await stored()).toEqual([["npm", "demo-kit", "3.0.0", "found"]]);
    expect(seen.map(({ url }) => url)).toEqual(["/demo-kit/latest"]);
    const { headers } = seen[0] ?? { headers: {} };
    expect(headers).not.toHaveProperty("authorization");
    expect(headers).not.toHaveProperty("cookie");
    const { ownerLogin, name } = await world.row();
    const sent = JSON.stringify(seen);
    for (const secret of ["ghs_", "Bearer", ownerLogin, `${ownerLogin}/${name}`]) {
      expect(sent).not.toContain(secret);
    }
  });

  test("the lookup costs GitHub 1 request, and the registries are not in its budget", async () => {
    await given(NPM);
    const sent: string[] = [];
    await enrich({
      gateway: world.watched({
        asked: (name, { purpose }) => sent.push(`${purpose} ${name}`),
      }),
    });
    expect(sent.filter((name) => name.endsWith(CHECK))).toEqual([`enrich ${CHECK}`]);
    expect(sent.join()).not.toContain("demo-kit");
  });
});

test("a version that waits for a deletion is not stored", async () => {
  await given(NPM);
  // Every request is answered before the deletion comes, so only the write is left to wait for it.
  const [answered, deletion] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const gateway = world.interruptedAt(CHECK, async () => {
    answered.resolve();
    await deletion.promise;
  });
  const running = enrich({ gateway });
  await answered.promise;
  const late = await deletionFirst(world, () => {
    deletion.resolve();
    return running;
  });
  expect(late.tablesWithRows).toEqual([]);
  expect(late.writer).toEqual({ status: "fulfilled", value: undefined });

  world = await startSyncWorld(postgres);
  await given(NPM);
  await world.makeDue({ lastFullSyncAt: ago(DAY) });
  const early = await writerFirst(world, packages, () => enrich());
  expect(early.tablesWithRows).toEqual([]);
});
