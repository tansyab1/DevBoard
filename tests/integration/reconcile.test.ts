import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { OWNER, SCHEDULED } from "./support/app-sync";
import { deleteAppData } from "@/features/portfolio/application";
import type * as Portfolio from "@/features/portfolio/application";
import {
  appContributors,
  apps,
  excludedRepositories,
  githubConnection,
  githubUsers,
  grantedRepositories,
  releases,
} from "@/platform/db/schema";
import { GatewayError, type GithubGateway } from "@/platform/github/gateway";
import { TokenError } from "@/platform/github/tokens";
import { INSTALLATION_ID, VISITOR } from "@/tools/fake-github/app";
import { setupPostgres } from "./support/postgres";
import { insertApp, present } from "./support/schema";

import {
  APP,
  INSTALLATION,
  LIST,
  READ_ONLY,
  SEARCH,
  allow,
  altered,
  appIds,
  asked,
  at,
  connection,
  everything,
  failing,
  grant,
  grants,
  hide,
  ids,
  reconcile,
  rows,
  setConnection,
  setUp,
  withListCount,
  stored,
  type Act,
  without,
  world,
} from "./support/reconcile";

vi.mock("@/features/portfolio/application", async (importOriginal) => {
  const original = await importOriginal<typeof Portfolio>();
  return {
    ...original,
    deleteAppData: vi.fn(original.deleteAppData),
    deleteUnusedPeople: vi.fn(original.deleteUnusedPeople),
  };
});

const postgres = setupPostgres();
beforeEach(async () => {
  vi.mocked(deleteAppData).mockClear();
  await setUp(postgres);
});

describe("the installation", () => {
  test("the first accepted installation stores one github_connected", async () => {
    await world.owner.delete(githubConnection);
    for (let run = 0; run < 3; run++) await reconcile();
    expect(await connection()).toMatchObject({
      ...{ installationId: INSTALLATION_ID, accountId: OWNER.githubUserId, status: "connected" },
      ...{ repositorySelection: "all", permissions: READ_ONLY },
    });
    expect(await world.events()).toEqual([{ event: "github_connected", appId: null, fields: {} }]);
    // Installed anew. It is not the first one.
    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    world.control.load({ installations: [{ id: 77, account: OWNER.login }] });
    await reconcile();
    expect(await connection()).toMatchObject({ installationId: 77, status: "connected" });
    expect(await world.events()).toHaveLength(1);
  });

  test("only the installation of the owner's account is accepted", async () => {
    const mine = { id: 78, account: OWNER.login };
    await world.owner.delete(githubConnection);
    world.control.load({ installations: [{ id: 77, account: VISITOR.login }] });
    await reconcile();
    expect(await connection()).toMatchObject({ installationId: null, status: "not_installed" });
    expect(await world.events()).toEqual([]);
    world.control.load({ installations: [{ id: 77, account: VISITOR.login }, mine] });
    await reconcile();
    expect(await connection()).toMatchObject({ installationId: 78, status: "connected" });

    // A stored one of another account is not used, and says nothing about the access of the owner.
    await setConnection({ installationId: 77 });
    world.control.load({ installations: [{ id: 77, account: VISITOR.login }] });
    await reconcile();
    expect(await connection()).toMatchObject({ installationId: null, status: "not_installed" });
    expect(await stored()).toEqual(ids);
  });

  test("the search reads every page, and links without an end fail it", async () => {
    await world.owner.delete(githubConnection);
    const many = Array.from({ length: 100 }, (_, index) => ({
      ...{ id: 100 + index, account: VISITOR.login },
    }));
    world.control.load({ installations: [...many, { id: 77, account: OWNER.login }] });
    await reconcile();
    expect(await connection()).toMatchObject({ installationId: 77 });

    await world.owner.delete(githubConnection);
    const endless = { isChanged: true, data: [], nextPage: { page: "2" } };
    const gateway = at(SEARCH, { answered: () => endless });
    await reconcile(gateway);
    expect(await world.owner.select().from(githubConnection)).toEqual([]);
  });

  test("a write permission of the installation stops before the listing", async () => {
    grant(without(present(ids[0])));
    allow({ ...READ_ONLY, contents: "write" });
    const before = await everything();
    const { gateway, lists } = withListCount();
    await reconcile(gateway);
    const { connection: after, ...rest } = await everything();
    expect(after).toMatchObject({ status: "excess_permissions", installationId: INSTALLATION_ID });
    expect(rest).toEqual({ apps: before.apps, grants: before.grants });
    expect([asked("token"), lists.asked]).toEqual([0, 0]);
  });

  test.each([
    ["one more", { ...READ_ONLY, checks: "read" }],
    ["one less", { metadata: "read", contents: "read", issues: "read" }],
    ["another level", { ...READ_ONLY, issues: "admin" }],
  ])("%s is not the four read permissions", async (_name, permissions) => {
    await reconcile(altered(INSTALLATION, (body: object) => ({ ...body, permissions })));
    expect((await connection()).status).toBe("excess_permissions");
    expect(asked("repository_list")).toBe(0);
  });

  test("correct permissions connect again", async () => {
    await setConnection({ status: "excess_permissions" });
    await reconcile();
    expect((await connection()).status).toBe("connected");
    expect(await grants()).toEqual(ids);
  });

  test("excess_permissions stays until a check has found exactly the four read permissions, and no token is given out during the check", async () => {
    await setConnection({ status: "excess_permissions" });
    const refused: unknown[] = [];
    const seen: string[] = [];
    const look = async () => {
      seen.push((await connection()).status);
      refused.push(await world.connection.tokens.get().catch((error: unknown) => error));
    };
    await reconcile(failing(INSTALLATION, new GatewayError("server_error", { status: 502 })));
    await look();
    allow({ ...READ_ONLY, contents: "write" });
    await reconcile(at(INSTALLATION, { asked: look, answered: look }));
    await look();
    allow(READ_ONLY);
    await reconcile(at(INSTALLATION, { asked: look, answered: look }));
    expect(new Set(seen)).toEqual(new Set(["excess_permissions"]));
    expect(refused).toHaveLength(6);
    for (const error of refused) expect(error).toMatchObject({ code: "excess_permissions" });
    expect((await connection()).status).toBe("connected");
  });

  test("the installation ID is committed before the first token is asked for", async () => {
    await world.owner.delete(githubConnection);
    const seen: unknown[] = [];
    await reconcile(
      at(LIST, {
        asked: async () => seen.push({ ...(await connection()), tokens: asked("token") }),
      }),
    );
    expect(seen).toMatchObject([
      { installationId: INSTALLATION_ID, status: "connected", tokens: 0 },
    ]);
    expect(asked("token")).toBe(1);
  });

  test("a waiting change does not stop the sync", async () => {
    // GitHub shows the permissions of now until the owner accepts the new ones.
    await reconcile(
      altered(INSTALLATION, (body: object) => ({
        ...body,
        events: ["push"],
        single_file_name: "x",
      })),
    );
    expect((await connection()).status).toBe("connected");
    await world.run();
    expect((await world.row()).lastSyncedAt).not.toBeNull();
  });

  test("a suspended installation is shown, keeps all data, and is connected again later", async () => {
    grant(without(present(ids[0])));
    world.control.updateInstallation({ id: INSTALLATION_ID, suspended: true });
    const { gateway, lists } = withListCount();
    await reconcile(gateway);
    expect((await connection()).status).toBe("suspended");
    expect(await stored()).toEqual(ids);
    expect(lists.asked).toBe(0);
    allow({ ...READ_ONLY, contents: "write" });
    await reconcile();
    expect((await connection()).status).toBe("excess_permissions");
    allow(READ_ONLY);
    grant(null);
    world.control.updateInstallation({ id: INSTALLATION_ID, suspended: false });
    await reconcile();
    expect((await connection()).status).toBe("connected");
  });

  test("with an open breaker it still runs, and finds the permissions correct again", async () => {
    // The breaker asks other apps, which have to be healthy.
    for (const index of [0, 1, 2]) await world.setApp({ lastSyncedAt: new Date() }, index);
    await world.open({ kind: "repository" });
    await setConnection({ status: "excess_permissions" });
    await reconcile();
    expect((await connection()).status).toBe("connected");
    expect(await grants()).toEqual(ids);
    world.control.clearFaults();
    await world.lastTest();
  });

  test("an instance without an owner asks for nothing", async () => {
    await world.setInstance({ status: "unconfigured" });
    await reconcile();
    expect(world.requests()).toEqual([]);
    expect(world.logged).toEqual([]);
    expect(await grants()).toEqual([]);
  });

  test("a first connection whose check fails is not connected", async () => {
    await world.owner.delete(githubConnection);
    await reconcile(failing(SEARCH, new GatewayError("server_error")));
    await reconcile(altered(SEARCH, ([one]: [object]) => [{ ...one, permissions: null }]));
    expect(await world.owner.select().from(githubConnection)).toEqual([]);
    await world.owner.insert(githubConnection).values({ status: "checking" });
    await reconcile(failing(SEARCH, new GatewayError("server_error")));
    expect((await connection()).status).toBe("checking");
    await reconcile();
    expect((await connection()).status).toBe("connected");
  });
});

describe("a doubt deletes nothing", () => {
  const error = (code: ConstructorParameters<typeof GatewayError>[0]) => new GatewayError(code);
  const without0 = (body: { repositories: { id: number }[]; total_count: number }) => {
    const repositories = body.repositories.filter(({ id }) => id !== ids[0]);
    return { ...body, repositories, total_count: repositories.length };
  };
  const cases: readonly (readonly [string, () => GithubGateway])[] = [
    ...(
      [
        ...["server_error", "timeout", "network", "forbidden", "unauthorized", "rate_limited"],
        ...["no_budget", "github_unavailable", "not_tested", "invalid_response"],
      ] as const
    ).flatMap((code) => [
      [`the installation: ${code}`, () => failing(INSTALLATION, error(code))] as const,
      [`the list: ${code}`, () => failing(LIST, error(code))] as const,
      [`the second list: ${code}`, () => failing(LIST, error(code), 2)] as const,
    ]),
    ["the list: a 404", () => failing(LIST, error("not_found"))],
    ["the second list: a 404", () => failing(LIST, error("not_found"), 2)],
    ["no token", () => failing(LIST, new TokenError("refused", 403))],
    ["no token for the second list", () => failing(LIST, new TokenError("wrong_permissions"), 2)],
    [
      "another installation in the answer",
      () => altered(INSTALLATION, (body: object) => ({ ...body, id: 5 })),
    ],
    [
      "no readable permissions",
      () => altered(INSTALLATION, (body: object) => ({ ...body, permissions: "read" })),
    ],
    [
      "a level that is no text",
      () => altered(INSTALLATION, (body: object) => ({ ...body, permissions: { issues: 1 } })),
    ],
    ["an empty answer", () => altered(LIST, () => ({}))],
    ["a list without a number", () => altered(LIST, () => ({ repositories: [] }))],
    [
      "a repository without its fork flag",
      () =>
        altered(LIST, (body: { repositories: object[] }) => ({
          ...body,
          repositories: body.repositories.map((one) => ({ ...one, fork: undefined })),
        })),
    ],
  ];
  test.each(cases)("%s", async (_name, gateway) => {
    await reconcile();
    grant(without(present(ids[0])));
    const before = await everything();
    await reconcile(gateway());
    expect(await everything()).toEqual(before);
    expect(deleteAppData).not.toHaveBeenCalled();
    // Without the fault the same access is found to be gone.
    await reconcile();
    expect(await stored()).toEqual(without(present(ids[0])));
  });

  test.each([1, 2])("a listing with isComplete false revokes nothing: number %i", async (wrong) => {
    const gateway = altered(LIST, (body: never, count) => {
      const answer = without0(body);
      return count === wrong ? { ...answer, total_count: ids.length } : answer;
    });
    await reconcile(gateway);
    expect(await stored()).toEqual(ids);
    expect(asked("repository_list")).toBe(wrong * 2);
  });

  test("a repository that only the first list holds stays", async () => {
    await reconcile(
      altered(LIST, (body: never, count) => {
        const answer = without0(body);
        const repositories = answer.repositories.filter(({ id }) => id !== ids[1]);
        return count === 1 ? answer : { ...answer, repositories, total_count: 1 };
      }),
    );
    expect(await stored()).toEqual(without(present(ids[0])));
  });

  test("a repository that only the second list holds stays", async () => {
    await reconcile(altered(LIST, (body: never, count) => (count === 1 ? without0(body) : body)));
    expect(await stored()).toEqual(ids);
    expect(await grants()).toEqual(ids);
  });

  test("a missing page deletes nothing", async () => {
    const last = 130;
    for (let number = 4; number <= last; number++)
      world.control.putRepository({ name: `a${number}` });
    const { repositories } = world.control.state();
    const [first, ...others] = repositories.map(({ id }) => id);
    grant(others);
    const page = failing(LIST, new GatewayError("server_error"), 2);
    await reconcile(page);
    expect(await stored()).toEqual(ids);
    expect(await grants()).toEqual([]);
    await reconcile();
    expect(await stored()).toEqual(without(present(first)));
    expect(await grants()).toHaveLength(last - 1);
  });

  test("one repository is removed and another added while the list is read: the one that slipped between two pages is not deleted", async () => {
    for (let number = 4; number <= 101; number++)
      world.control.putRepository({ name: `a${number}` });
    const added = world.control.putRepository({ name: "added" });
    const all = world.control.state().repositories.map(({ id }) => id);
    // The fake lists them in this order, so the last app is the first one of page 2.
    const slipping = present(all[100]);
    await insertApp(world.database, { githubRepoId: slipping, name: "a101" });
    const granted = all.filter((id) => id !== added.id);
    grant(granted);
    await reconcile(
      at(LIST, {
        answered: (_request, count) => {
          const removed = present(all[50]);
          if (count === 1) grant([...granted.filter((id) => id !== removed), added.id]);
          return undefined;
        },
      }),
    );
    expect(asked("repository_list")).toBe(4);
    expect(await stored()).toContain(slipping);
    expect(await grants()).toContain(slipping);
  });

  test.each([
    ["an error", () => failing(APP, new GatewayError("server_error"))],
    ["a 404 too", () => failing(APP, new GatewayError("not_found"))],
    ["another App", () => altered(APP, (body: object) => ({ ...body, id: 1 }))],
  ])("a 404 of the installation and for GET /app %s", async (_name, gateway) => {
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const before = await everything();
    await reconcile(gateway());
    expect(await everything()).toEqual(before);
  });

  test("another error of the installation is no 404", async () => {
    world.control.addFault({
      match: { kind: "installation" },
      effect: { type: "answer", status: 410 },
    });
    await reconcile();
    expect(await stored()).toEqual(ids);
    expect(world.logged.join()).toContain("installation-reconcile ended early");
  });

  test("a failed check keeps the status", async () => {
    for (const status of ["connected", "suspended", "excess_permissions", "checking"] as const) {
      await setConnection({ status });
      await reconcile(failing(INSTALLATION, new GatewayError("server_error")));
      expect((await connection()).status).toBe(status);
    }
  });

  test("a worker that stops deletes nothing more", async () => {
    grant([]);
    const stop = new AbortController();
    const reason = new Error("The worker stops");
    const answered: Act = (_request, count) => {
      if (count === 2) stop.abort(reason);
      return undefined;
    };
    await expect(reconcile(at(LIST, { answered }), stop.signal)).rejects.toBe(reason);
    expect(await stored()).toEqual(ids);
  });
});

describe("access that is gone", () => {
  /** The only installation. Without IDs it has every repository. */
  const install = (id: number, repositoryIds?: readonly number[]) =>
    world.control.load({
      installations: [
        { id, account: OWNER.login, ...(repositoryIds && { repositoryIds: [...repositoryIds] }) },
      ],
    });

  test("revoked access deletes the app's data", async () => {
    world.content({ items: [{ title: "Bug", author: "demo-contributor" }] });
    world.content({ items: [{ title: "Other", author: OWNER.login }] }, 1);
    await world.run();
    await world.run(SCHEDULED, { index: 1 });
    await reconcile();
    grant(without(present(ids[0])));
    await reconcile();
    expect(await stored()).toEqual(without(present(ids[0])));
    expect(await grants()).toEqual(without(present(ids[0])));
    expect(await world.items()).toMatchObject([{ appId: appIds[1] }]);
    expect(await world.owner.select().from(releases)).toEqual([]);
    expect(await world.owner.select().from(excludedRepositories)).toEqual([]);
    // Nobody refers to the author any more.
    const people = await world.owner.select().from(githubUsers);
    expect(people.map(({ login }) => login)).not.toContain("demo-contributor");

    grant(null);
    await reconcile();
    expect(await grants()).toEqual(ids);
  });

  test("revoked access uses the same deletion as a purge", async () => {
    await hide(2);
    grant([present(ids[1])]);
    await reconcile();
    expect(await stored()).toEqual([ids[1]]);
    const deleted = vi.mocked(deleteAppData).mock.calls.map(([, { appId }]) => appId);
    // In the order of the app IDs.
    expect(deleted).toEqual([appIds[0], appIds[2]].toSorted());
  });

  test("a public repository that was taken out of the installation is deleted, although GitHub still answers for it", async () => {
    grant(without(present(ids[0])));
    expect(await world.sync(0)).toBe("done");
    await reconcile();
    expect(await stored()).toEqual(without(present(ids[0])));
  });

  test("a grant that was never imported is deleted too", async () => {
    const { id } = world.control.putRepository({ name: "extra" });
    await reconcile();
    expect(await grants()).toEqual([...ids, id]);
    grant(ids);
    await reconcile();
    expect(await grants()).toEqual(ids);
    expect(deleteAppData).not.toHaveBeenCalled();
  });

  test("404 of the installation deletes all apps", async () => {
    const { id } = world.control.putRepository({ name: "without-an-app" });
    await reconcile();
    expect(await grants()).toEqual([...ids, id]);
    await hide(1);
    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    expect(await stored()).toEqual([]);
    expect(await grants()).toEqual([]);
    expect(await world.owner.select().from(excludedRepositories)).toEqual([]);
    expect(await connection()).toMatchObject({ installationId: null, status: "not_installed" });
    const deleted = vi.mocked(deleteAppData).mock.calls.map(([, { appId }]) => appId);
    expect(deleted).toEqual(appIds.toSorted());
  });

  test("one 404 of the installation deletes nothing, and the second look comes later", async () => {
    await reconcile();
    const before = await everything();
    const steps: string[] = [];
    vi.spyOn(world.context.clock, "wait").mockImplementation((ms) => {
      steps.push(`wait ${ms}`);
      install(INSTALLATION_ID);
      return Promise.resolve();
    });
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const gateway = at(INSTALLATION, { asked: () => steps.push("ask") });
    await reconcile(gateway);
    expect(steps).toEqual(["ask", "wait 5000", "ask"]);
    expect(await everything()).toEqual(before);
    expect(deleteAppData).not.toHaveBeenCalled();
  });

  test("a reinstalled App deletes nothing by itself, and the two lists decide", async () => {
    await reconcile();
    world.control.removeInstallation({ id: INSTALLATION_ID });
    install(77);
    await reconcile();
    expect(await stored()).toEqual(ids);
    expect(await grants()).toEqual(ids);
    expect(await connection()).toMatchObject({ installationId: 77, status: "connected" });

    world.control.removeInstallation({ id: 77 });
    install(78, without(present(ids[0])));
    await reconcile();
    expect(await stored()).toEqual(without(present(ids[0])));
    expect(await connection()).toMatchObject({ installationId: 78 });
  });

  test("an App that is reinstalled during the wait keeps its apps", async () => {
    await reconcile();
    vi.spyOn(world.context.clock, "wait").mockImplementation(() => {
      install(77);
      return Promise.resolve();
    });
    world.control.removeInstallation({ id: INSTALLATION_ID });
    await reconcile();
    expect(await stored()).toEqual(ids);
    expect(await connection()).toMatchObject({ installationId: 77, status: "connected" });
  });

  test.each([
    ["the last search fails", () => failing(SEARCH, new GatewayError("server_error"), 2)],
    ["the search fails", () => failing(SEARCH, new GatewayError("server_error"))],
    ["the second look fails", () => failing(INSTALLATION, new GatewayError("timeout"), 2)],
    ["GET /app fails after the second look", () => failing(APP, new GatewayError("timeout"), 2)],
  ])("a 404 of the installation, and then %s: nothing is deleted", async (_name, gateway) => {
    await reconcile();
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const before = await everything();
    await reconcile(gateway());
    expect(await everything()).toEqual(before);
    await reconcile();
    expect(await stored()).toEqual([]);
  });

  test.each(["uninstalled", "revoked"])(
    "a run that dies in the middle: each app is whole or gone, and the next run finishes, %s",
    async (how) => {
      for (const index of [0, 1, 2]) {
        world.content({ items: [{ title: `Bug ${index}` }] }, index);
        await world.run(SCHEDULED, { index });
      }
      await reconcile();
      if (how === "revoked") grant([]);
      else world.control.removeInstallation({ id: INSTALLATION_ID });
      const lost = new Error("The connection is lost");
      const { deleteAppData: real } = await vi.importActual<typeof Portfolio>(
        "@/features/portfolio/application",
      );
      const [gone, half, last] = appIds.toSorted();
      // The second one ends after its deletion and before the COMMIT.
      vi.mocked(deleteAppData)
        .mockImplementationOnce(real)
        .mockImplementationOnce(async (tx, input) => {
          await real(tx, input);
          throw lost;
        });
      await expect(reconcile()).rejects.toBe(lost);
      const left = new Set((await rows()).map(({ id }) => id));
      expect(left).toEqual(new Set([half, last]));
      expect(left).not.toContain(gone);
      expect(new Set((await world.items()).map(({ appId }) => appId))).toEqual(left);
      expect(await connection()).toMatchObject({ installationId: INSTALLATION_ID });
      await reconcile();
      expect(await stored()).toEqual([]);
      expect(await world.items()).toEqual([]);
    },
  );

  test("an app that an import adds while all are deleted is deleted too", async () => {
    world.control.removeInstallation({ id: INSTALLATION_ID });
    const { deleteAppData: real } = await vi.importActual<typeof Portfolio>(
      "@/features/portfolio/application",
    );
    const last = present(appIds.toSorted().at(-1));
    vi.mocked(deleteAppData).mockImplementation(async (tx, input) => {
      const isDeleted = await real(tx, input);
      // In the same transaction, so after all of the first round were chosen.
      if (input.appId === last) {
        await tx.insert(apps).values({
          ...{ githubRepoId: 9, ownerLogin: OWNER.login, name: "late", syncSlot: 0 },
          ...{ isPrivate: false, isArchived: false },
        });
      }
      return isDeleted;
    });
    await reconcile();
    vi.mocked(deleteAppData).mockImplementation(real);
    expect(await stored()).toEqual([]);
  });

  test("the clean-up of unused people runs before the first request, and its failure stops nothing", async () => {
    // Two people whom a purge has left behind, and one of them is still needed.
    const people = [8, 9].map((githubUserId) => ({
      githubUserId,
      login: `person-${githubUserId}`,
      isBot: false,
    }));
    await world.owner.insert(githubUsers).values(people);
    await world.owner
      .insert(appContributors)
      .values({ appId: present(appIds[0]), githubUserId: 8, commits: 1, rank: 1 });
    const left = () => world.owner.select({ id: githubUsers.githubUserId }).from(githubUsers);
    const gateway = at(INSTALLATION, {
      asked: async () => {
        expect(await left()).toEqual([{ id: 8 }]);
        throw new GatewayError("github_unavailable");
      },
    });
    await reconcile(gateway);
    expect(await left()).toEqual([{ id: 8 }]);
    const { deleteUnusedPeople } = await import("@/features/portfolio/application");
    vi.mocked(deleteUnusedPeople).mockRejectedValueOnce(
      Object.assign(new Error("not for the log"), { code: "23503" }),
    );
    await reconcile();
    expect(await grants()).toEqual(ids);
    const line = world.logged.find((text) => text.includes("unused people were not deleted"));
    expect(line).toContain("23503");
    expect(line).not.toContain("not for the log");
  });
});

describe("what is granted", () => {
  test("a new grant is stored for the import, and creates no app", async () => {
    const { id } = world.control.putRepository({ name: "Extra", fork: true, private: true });
    await reconcile();
    const list = await world.owner.select().from(grantedRepositories);
    expect(list.find(({ githubRepoId }) => githubRepoId === id)).toEqual({
      ...{ githubRepoId: id, fullName: `${OWNER.login}/Extra` },
      ...{ isFork: true, isPrivate: true, isArchived: false },
    });
    expect(await stored()).toEqual(ids);

    world.control.updateRepository({
      id,
      name: "Renamed",
      fork: false,
      private: false,
      archived: true,
    });
    await reconcile();
    const [after] = await world.owner
      .select()
      .from(grantedRepositories)
      .where(eq(grantedRepositories.githubRepoId, id));
    expect(after).toEqual({
      ...{ githubRepoId: id, fullName: `${OWNER.login}/Renamed` },
      ...{ isFork: false, isPrivate: false, isArchived: true },
    });
  });

  test("more grants than one statement of PostgreSQL can have", async () => {
    const size = 14_000;
    const many = altered(LIST, ({ repositories: [one] }: { repositories: object[] }) => ({
      total_count: size,
      repositories: Array.from({ length: size }, (_, index) => ({
        ...{ ...one, id: 500_000 + index, name: `many-${index}` },
      })),
    }));
    await world.owner.delete(apps);
    await reconcile(many);
    expect(await grants()).toHaveLength(size);
  });

  test("an excluded ID is not imported", async () => {
    const { id } = world.control.putRepository({ name: "purged" });
    await world.owner.insert(excludedRepositories).values({ githubRepoId: id });
    await reconcile();
    expect(await grants()).toEqual(ids);
  });

  test("an organisation repository is ignored", async () => {
    const { id } = world.control.putRepository({ name: "theirs", owner: VISITOR.login });
    grant([...ids, id]);
    await reconcile();
    expect(await grants()).toEqual(ids);
    grant([id]);
    await reconcile();
    expect(await grants()).toEqual([]);
  });
});
