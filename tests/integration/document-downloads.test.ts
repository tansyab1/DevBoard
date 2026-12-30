import { beforeEach, describe, expect, test, vi } from "vitest";
import { apps, repoDocuments } from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import { JobFailure } from "@/platform/jobs";
import * as markdown from "@/platform/markdown";
import { SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";

/* The files of an app are read at the same time (R-005). What must not come from that. */

const { MAX_SOURCE_BYTES } = markdown;
/** How many texts are rendered at once, and at most. Each is a process of its own. */
const rendering = vi.hoisted(() => ({ now: 0, most: 0 }));
vi.mock("@/platform/markdown", async (importOriginal) => {
  const original = await importOriginal<typeof markdown>();
  const renderMarkdown: typeof original.renderMarkdown = async (source) => {
    rendering.now++;
    rendering.most = Math.max(rendering.most, rendering.now);
    await new Promise((resolve) => setImmediate(resolve));
    rendering.now--;
    return { ok: true, html: `<p>${source.length}</p>` } as Awaited<
      ReturnType<typeof original.renderMarkdown>
    >;
  };
  return { ...original, renderMarkdown };
});

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
  Object.assign(rendering, { now: 0, most: 0 });
});

const PATHS = [
  "ROADMAP.md",
  "docs/roadmap.md",
  "docs/product/roadmap.md",
  "docs/product/prd.md",
  "docs/ux/user-journeys.md",
  "docs/design/ux-spec.md",
];
/** Files with different texts, so each has a blob of its own. */
const files = (text = (index: number) => `# File ${index}`) =>
  Object.fromEntries(PATHS.map((path, index) => [path, text(index)]));
const stored = () => world.owner.select().from(repoDocuments);
const BLOB = "GET /repos/{owner}/{repo}/git/blobs/{file_sha}";

/** The real gateway, which counts its downloads. `before` runs before each one is sent, with its number. */
function counting(before: (index: number) => unknown = () => {}, endMs = 0) {
  const downloads = { started: 0, running: 0, most: 0 };
  const signals: (AbortSignal | undefined)[] = [];
  const { gateway } = world.connection;
  const rest = async (request: Parameters<GithubGateway["rest"]>[0]) => {
    if (request.route !== BLOB) return gateway.rest(request);
    const index = downloads.started++;
    signals.push(request.signal);
    downloads.running++;
    downloads.most = Math.max(downloads.most, downloads.running);
    try {
      await before(index);
      return await gateway.rest(request);
    } finally {
      // A request can take a while to end.
      if (endMs > 0) await new Promise((resolve) => setTimeout(resolve, endMs));
      downloads.running--;
    }
  };
  const counted = { rest, graphql: gateway.graphql.bind(gateway) } as GithubGateway;
  /** How many were told to end. */
  const stopped = () => signals.filter((signal) => signal?.aborted).length;
  return { downloads, stopped, gateway: counted };
}
const isBlob = { kind: "blob" } as const;

test("all files of an app are read at the same time, and rendered one after the other", async () => {
  world.content({ files: files(), commits: 1 });
  const { downloads, gateway } = counting();
  await world.run(SHARED, { gateway });
  expect(downloads).toEqual({ started: PATHS.length, running: 0, most: PATHS.length });
  expect(rendering.most).toBe(1);
  const rows = await stored();
  expect(rows.map(({ path }) => path).toSorted()).toEqual(PATHS.toSorted());
  for (const { path, source } of rows) expect(source).toBe(files()[path]);
});

test("the limit of 1 MB holds for each of them", async () => {
  // The last one is too large, and all others have as many bytes as they may.
  const last = PATHS.length - 1;
  const text = (index: number) =>
    String(index).padEnd(MAX_SOURCE_BYTES + (index === last ? 1 : 0), "x");
  world.content({ files: files(text), commits: 1 });
  const { downloads, gateway } = counting();
  await world.run(SHARED, { gateway });
  expect(downloads.started).toBe(last);
  const rows = await stored();
  for (const { path, source, warningCode } of rows) {
    const isLast = path === PATHS[last];
    expect(warningCode).toBe(isLast ? "too_large" : null);
    expect(source?.length).toBe(isLast ? undefined : MAX_SOURCE_BYTES);
  }
  expect(rows).toHaveLength(PATHS.length);
});

test("a bad file does not end the others", async () => {
  world.content({ files: files(), commits: 1 });
  world.control.addFault({ match: isBlob, effect: { type: "answer", status: 422 }, times: 1 });
  await world.run(SHARED);
  const warnings = (await stored()).map(({ warningCode }) => warningCode);
  expect(warnings.filter((code) => code === "failed")).toHaveLength(1);
  expect(warnings.filter((code) => code === null)).toHaveLength(PATHS.length - 1);
});

describe("no request goes on after the job", () => {
  beforeEach(() => {
    world.content({ files: files(), commits: 1 });
    // No answer comes to any that is sent.
    world.control.addFault({ match: isBlob, effect: { type: "hang" }, times: 99 });
  });

  test("the first failure ends the others, and stays the reason", async () => {
    const { downloads, stopped, gateway } = counting(async (index) => {
      if (index !== 2) return;
      const sent = () => world.control.requests({ kind: "blob" }).length;
      await vi.waitFor(() => expect(sent()).toBe(PATHS.length - 1));
      throw new GatewayError("forbidden", { status: 403 });
    }, 300);
    await world.run(SHARED, { gateway });
    expect(stopped()).toBe(PATHS.length);
    expect(downloads).toMatchObject({ started: PATHS.length, running: 0 });
    expect(await world.row()).toMatchObject({ lastSyncedAt: null, lastErrorCode: "github_error" });
    expect(await stored()).toEqual([]);
  });

  test("the others are ended, and do not fail with the error of the first", async () => {
    world.control.clearFaults();
    // The first answer is late, so all are sent. A new connection each, so GitHub cannot lose two.
    world.control.addFault({ match: isBlob, effect: { type: "answer", status: 500 }, times: 1 });
    world.control.addFault({ match: isBlob, effect: { type: "hang" }, times: 99 });
    const failures: unknown[] = [];
    const { gateway } = counting();
    const rest = gateway.rest.bind(gateway);
    const watched = {
      ...gateway,
      rest: (request: Parameters<typeof rest>[0]) =>
        rest(request).catch((error: unknown) => {
          failures.push(error);
          throw error;
        }),
    } as typeof gateway;
    await world.run(SHARED, { gateway: watched });
    const own = failures.filter((error) => error instanceof GatewayError);
    expect(own).toHaveLength(1);
    expect(failures).toHaveLength(PATHS.length);
    expect(await world.row()).toMatchObject({ lastErrorCode: "github_error" });
  });

  test("a file that fails after the first failure does not change the reason", async () => {
    const { stopped, gateway } = counting(async (index) => {
      if (index === 2) throw new GatewayError("forbidden", { status: 403 });
      if (index !== 0) return;
      await vi.waitFor(() => expect(stopped()).toBe(PATHS.length));
      throw new GatewayError("timeout");
    });
    await world.run(SHARED, { gateway });
    expect(await world.row()).toMatchObject({ lastErrorCode: "github_error" });
  });

  test("the end of the job ends them all", async () => {
    const job = new AbortController();
    const { downloads, stopped, gateway } = counting();
    const ended = world.run(SHARED, { gateway, signal: job.signal });
    await vi.waitFor(() => expect(downloads.running).toBe(PATHS.length));
    job.abort(new Error("the worker stops"));
    expect(stopped()).toBe(PATHS.length);
    await expect(ended).rejects.toThrow("the worker stops");
    expect(downloads.running).toBe(0);
    expect(await stored()).toEqual([]);
  });
});

test("the deadline ends one that GitHub does not answer, and the sync fails with timeout", async () => {
  world.content({ files: files(), commits: 1 });
  const job = new AbortController();
  const { promise: isHeld, resolve: held } = Promise.withResolvers<void>();
  let isFirst = true;
  const gateway = world.watched({
    asked: (name, { signal }) => {
      if (name !== BLOB || !isFirst) return undefined;
      isFirst = false;
      held();
      // Only its own signal ends it.
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason as Error));
      });
    },
  });
  const ended = world.run(SHARED, { gateway, signal: job.signal });
  await isHeld;
  job.abort(new JobFailure("timeout"));

  await expect(ended).rejects.toThrow("timeout");
  expect(await world.row()).toMatchObject({ lastSyncedAt: null, lastErrorCode: "timeout" });
  expect(await stored()).toEqual([]);
});

test.each<[string, () => unknown]>([
  ["hidden", () => world.setApp({ visibility: "hidden", hiddenAt: new Date() })],
  ["purged", () => world.owner.delete(apps)],
])("an app that is %s while its files are read stores none of them", async (_, change) => {
  world.content({ files: files(), commits: 1 });
  const { downloads, gateway } = counting(async (index) => {
    if (index === PATHS.length - 1) await change();
  });
  await world.run(SHARED, { gateway });
  expect(downloads).toMatchObject({ started: PATHS.length, running: 0 });
  expect(await stored()).toEqual([]);
  expect((await world.owner.select().from(apps)).map((app) => app.lastSyncedAt)).not.toContainEqual(
    expect.any(Date),
  );
});
