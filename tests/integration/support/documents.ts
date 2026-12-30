import { onTestFinished, vi } from "vitest";
import {
  prepareDocuments,
  storeDocuments,
} from "@/features/repo-content/application/ports/store-documents";
import type { Database } from "@/platform/db";
import { writeWithLock } from "@/platform/db/instance-lock";
import { instanceState, repoDocuments } from "@/platform/db/schema";
import { createGateway } from "@/platform/github/gateway";
import { readDefaultBranch } from "@/platform/github/graphql/repository";
import { createPauseRecorder, createProbe } from "@/platform/github/probe";
import { createOutboundFetch } from "@/platform/http/outbound";
import { createLogger } from "@/platform/logging";
import { RENDERER_VERSION, renderMarkdown } from "@/platform/markdown";
import { startFakeGithub } from "@/tools/fake-github/server";
import { setupPostgres } from "./postgres";
import { insertApp, present } from "./schema";

const GENERATION = 3;
export const LOCK = { lock: "key share", generation: GENERATION } as const;
export const LOGIN = "demo-owner";
export const ROADMAP = "ROADMAP.md";
export const OLD_VERSION = RENDERER_VERSION - 1;
const postgres = setupPostgres();

async function connect() {
  const fake = await startFakeGithub({ webUrl: "https://github.com" });
  onTestFinished(() => fake.close());
  const { api, web } = fake.urls;
  const token = fake.installationToken();
  const lines: string[] = [];
  const settle = () => Promise.resolve();
  const gateway = createGateway(
    {
      config: { githubApiUrl: api },
      fetch: createOutboundFetch({ environment: "test", githubApiUrl: api, githubWebUrl: web }),
      tokens: { get: () => Promise.resolve(token), drop: () => Promise.resolve([]) },
      database: {} as Database,
      clock: { now: () => Date.now(), wait: settle },
      random: () => 0.5,
      log: createLogger((line) => lines.push(line)),
      onResume: () => {},
    },
    {
      createPauseRecorder,
      createProbe,
      createBudget: () => ({ reserve: () => Promise.resolve({ isGranted: true, settle }) }),
      createBreaker: () => ({ admit: () => true, test: () => Promise.resolve("closed") }),
    },
  );
  return { fake, gateway, lines };
}

/** An app with its repository at the fake GitHub, and the two steps of a sync that concern its files. */
type Files = Record<string, string>;
export async function setUp(files: Files = {}, links: Files = {}) {
  const [{ fake, gateway, lines }, database] = await Promise.all([
    connect(),
    postgres.createDatabase(),
  ]);
  const { app, owner } = database;
  await owner.update(instanceState).set({ status: "active", dataGeneration: GENERATION });
  const { id: repositoryId, name } = present(fake.control.state().repositories[0]);
  const appId = await insertApp(database, { githubRepoId: repositoryId, ownerLogin: LOGIN, name });
  const repository = { owner: LOGIN, name };
  const target = { repository, repositoryId, purpose: "scheduled" } as const;

  const push = (now: Files, linked: Files = {}) =>
    fake.control.putContent({
      repository: repositoryId,
      commits: 1,
      files: now,
      links: linked,
    });
  const readBranch = () => readDefaultBranch(gateway, target);
  type Branch = Awaited<ReturnType<typeof readBranch>> | null;
  const prepare = (branch: Branch, more: Partial<Parameters<typeof prepareDocuments>[2]> = {}) =>
    prepareDocuments(app, gateway, { ...target, appId, branch, ...more });
  const store = (prepared: Awaited<ReturnType<typeof prepare>>) =>
    writeWithLock(app, LOCK, (transaction) => storeDocuments(transaction, prepared));
  /** Gives the number of files that changed. `null` stands for a sync without a push. */
  const sync = async (branch?: Branch) => {
    const written = await store(await prepare(branch === undefined ? await readBranch() : branch));
    if (written.outcome !== "written") throw new Error("Nothing was stored");
    return written.value;
  };
  const rows = async () =>
    // The order of the database depends on its language.
    (await owner.select().from(repoDocuments)).toSorted((a, b) => (a.path < b.path ? -1 : 1));
  const row = async (path = ROADMAP) => (await rows()).find((found) => found.path === path);
  const requests = () => fake.control.requests({}).map(({ path }) => path);
  const downloads = () => requests().filter((path) => path.includes("/git/blobs/")).length;
  /** As a process with an older pipeline left it. */
  const makeOld = () =>
    owner.update(repoDocuments).set({ rendererVersion: OLD_VERSION, html: "<p>old</p>" });

  push(files, links);
  const steps = { push, readBranch, prepare, store, sync, rows, row, requests, downloads, makeOld };
  return { fake, lines, database, app, owner, appId, repositoryId, name, ...steps };
}
/** Forgets what was sent and rendered up to now. */
export function forget(fake: Awaited<ReturnType<typeof setUp>>["fake"]) {
  fake.control.clearRequests();
  vi.mocked(renderMarkdown).mockClear();
}
