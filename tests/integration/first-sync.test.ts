import { beforeEach, describe, expect, test } from "vitest";
import { ago, HOUR, SHARED, startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";

const postgres = setupPostgres();
let world: SyncWorld;
beforeEach(async () => {
  world = await startSyncWorld(postgres);
});

const ROADMAP = { "ROADMAP.md": "# Plan" };
/** As GitHub writes a time. */
const at = (ms: number) =>
  ago(ms)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
const push = (files: Record<string, string | null>) =>
  world.control.push({ repository: world.repositoryOf(), files, at: at(0) });

describe("the requests of the first sync", () => {
  test("one query reads the branch and the items, and a roadmap file saves the milestones", async () => {
    world.content({ items: [{ title: "Bug" }], commits: 3, files: ROADMAP });
    await world.run(SHARED);
    expect(world.requests()).toEqual(["repository", "release_list", "FirstSync", "blob"]);
  });

  test("when it is behind the push that the probe saw, the validator of the repository is not kept", async () => {
    world.content({ files: ROADMAP, commits: 1 });
    push({ "ROADMAP.md": "# New" });
    const gateway = world.watched({
      asked: (name) => {
        if (name === "FirstSync") {
          world.control.updateRepository({ id: world.repositoryOf(), pushedAt: at(HOUR) });
        }
      },
    });
    await world.run(SHARED, { gateway });
    expect((await world.validators()).repository).toEqual({ etag: null, lastModified: null });
  });

  test("the milestones come after it, and then the ID of the repository is checked again", async () => {
    world.content({ milestones: [{ title: "Beta" }] });
    await world.run(SHARED);
    expect(world.requests()).toEqual([
      ...["repository", "release_list", "FirstSync", "milestone_list", "Repository"],
    ]);
  });
});

describe("the first sync does not ask for the item that changed last", () => {
  test("so it has no validator for it, and the next sync finds what has changed", async () => {
    world.content({ items: [{ title: "Bug", createdAt: at(HOUR) }], files: ROADMAP });
    await world.run(SHARED);
    const validators = await world.validators();
    expect(validators.issues).toEqual({ etag: null, lastModified: null });
    expect(validators.repository?.etag).toEqual(expect.any(String));
    expect(validators.releases?.etag).toEqual(expect.any(String));

    world.requests();
    world.content({ items: [{ title: "Bug 2", createdAt: at(HOUR), updatedAt: at(0) }] });
    await world.run(SHARED);
    expect(world.requests()).toContain("Issues");
    expect(await world.items()).toMatchObject([{ title: "Bug 2" }]);
    expect((await world.validators()).issues?.etag).toEqual(expect.any(String));
  });
});
