import { asc } from "drizzle-orm";
import { z } from "zod";
import { OWNER, startSyncWorld, type SyncWorld } from "./app-sync";
import { deleteAppData } from "@/features/portfolio/application";
import { writeWithLock, type LockedTransaction } from "@/platform/db/instance-lock";
import {
  apps,
  excludedRepositories,
  githubConnection,
  grantedRepositories,
} from "@/platform/db/schema";
import { GatewayError, type GithubGateway, type RestRequest } from "@/platform/github/gateway";
import { JOBS } from "@/platform/jobs";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import type { WorkerContext } from "@/worker/context";
import { installationReconcile } from "@/worker/handlers/installation-reconcile";
import { LOCK } from "./jobs";
import type { TestPostgres } from "./postgres";
import { present } from "./schema";

/*
 * `installation-reconcile` with the real gateway and the fake GitHub, whose answers a test can change.
 */

export const INSTALLATION = "GET /app/installations/{installation_id}";
export const SEARCH = "GET /app/installations";
export const APP = "GET /app";
export const LIST = "GET /installation/repositories";
export const READ_ONLY = {
  metadata: "read",
  contents: "read",
  issues: "read",
  pull_requests: "read",
};
export const RECONCILE = JOBS.installationReconcile;
/** Of a purge, an import and a reconcile. */
export const WRITE = { ...LOCK, lock: "no key update" } as const;

export let world: SyncWorld;
export let ids: readonly number[];
export let appIds: readonly string[];

/** For a test that starts its own world. */
export function setWorld(started: SyncWorld): void {
  world = started;
}

/** Before each test. The three above are new then. */
export async function setUp(postgres: TestPostgres): Promise<void> {
  world = await startSyncWorld(postgres, 3);
  ids = [0, 1, 2].map(world.repositoryOf);
  appIds = [0, 1, 2].map(world.appIdOf);
  // So that no run imports what was granted later. That is in import.test.ts.
  await world.setInstance({ status: "onboarding" });
}

export const handlerWith = (gateway: GithubGateway) => {
  const config = {
    githubAppId: Number(world.fake.credentials.appId),
    ownerGithubId: OWNER.githubUserId,
  };
  const { appKey } = world;
  return installationReconcile({ ...world.context, gateway, config, appKey } as WorkerContext);
};

/** One run, as the queue starts it. */
export async function reconcile(
  gateway = world.connection.gateway,
  signal = new AbortController().signal,
): Promise<void> {
  const write: typeof writeWithLock = (db, lock, work) => {
    signal.throwIfAborted();
    return writeWithLock(db, lock, work);
  };
  await handlerWith(gateway).run(null, { jobId: "", signal, write });
}

export type Act = (request: RestRequest, count: number) => unknown;
/** The real gateway. `asked` comes before the request with this route and number, `answered` after it. */
export function at(
  route: string,
  { asked, answered }: { asked?: Act; answered?: Act },
): GithubGateway {
  const counts = { asked: 0, answered: 0 };
  const { gateway } = world.connection;
  return {
    ...gateway,
    rest: async (request: RestRequest) => {
      if (request.route === route) await asked?.(request, ++counts.asked);
      const answer = await gateway.rest(request);
      if (request.route !== route) return answer;
      return (await answered?.(request, ++counts.answered)) ?? answer;
    },
  } as GithubGateway;
}
/** Counts how often the list is asked for, also if there is no token and so no request leaves. */
export function withListCount(gateway = world.connection.gateway) {
  const lists = { asked: 0 };
  const rest = (request: RestRequest) => {
    if (request.route === LIST) lists.asked++;
    return gateway.rest(request);
  };
  return { lists, gateway: { ...gateway, rest } as GithubGateway };
}
/** Every request with this route fails, or only one of them. */
export const failing = (route: string, error: Error, only?: number) =>
  at(route, {
    asked: (_request, count) => {
      if (only === undefined || only === count) throw error;
    },
  });
/** What GitHub answers to a request with this route, changed. */
export const altered = (route: string, change: (body: never, count: number) => object) =>
  at(route, {
    answered: async (request, count) => {
      const body = await rawOf(request);
      const data = await request.schema.parseAsync(change(body as never, count)).catch(() => {
        throw new GatewayError("invalid_response");
      });
      return { isChanged: true, data, nextPage: null };
    },
  });
/** The body as GitHub sent it. */
export async function rawOf(request: RestRequest): Promise<unknown> {
  const answer = await world.connection.gateway.rest({ ...request, schema: z.unknown() });
  return present(answer.isChanged ? answer.data : undefined);
}

export const grant = (repositoryIds: readonly number[] | null) =>
  world.control.updateInstallation({
    id: INSTALLATION_ID,
    repositoryIds: repositoryIds && [...repositoryIds],
  });
export const allow = (permissions: Record<string, string>) =>
  world.control.updateInstallation({ id: INSTALLATION_ID, permissions } as never);
export const without = (...left: readonly number[]) => ids.filter((id) => !left.includes(id));
export const rename = (id: number, name: string) => world.control.updateRepository({ id, name });

export const rows = () => world.owner.select().from(apps).orderBy(asc(apps.githubRepoId));
export const stored = async () => (await rows()).map(({ githubRepoId }) => githubRepoId);
export const names = async () => (await rows()).map(({ name }) => name);
export const connection = async () =>
  present((await world.owner.select().from(githubConnection))[0]);
export const grants = async () =>
  (
    await world.owner
      .select()
      .from(grantedRepositories)
      .orderBy(asc(grantedRepositories.githubRepoId))
  ).map(({ githubRepoId }) => githubRepoId);
export const everything = async () => ({
  apps: await rows(),
  grants: await grants(),
  // How GitHub grants is read before the list, so it is stored even if the list fails.
  connection: { ...(await connection()), repositorySelection: undefined },
});
export const asked = (kind: string) => world.control.requests({ kind }).length;
export const setConnection = (values: Partial<typeof githubConnection.$inferInsert>) =>
  world.owner.update(githubConnection).set(values);
export const hide = (index: number) =>
  world.setApp({ visibility: "hidden", hiddenAt: new Date() }, index);
/** What a purge does to a hidden app. */
export async function purge(tx: LockedTransaction<"no key update">, index: number): Promise<void> {
  await tx.insert(excludedRepositories).values({ githubRepoId: present(ids[index]) });
  await deleteAppData(tx, { appId: present(appIds[index]) });
}
