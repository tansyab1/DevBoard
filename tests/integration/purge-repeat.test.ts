import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { purgeApp } from "@/features/portfolio/application/purge";
import { deleteWithLock } from "@/platform/db/instance-lock";
import { apps } from "@/platform/db/schema";
import { logger } from "@/platform/logging";
import { backendOf, track, waitBehind } from "@/tests/support/deletion-race";
import { startSyncWorld, type SyncWorld } from "./support/app-sync";
import { setupPostgres } from "./support/postgres";

const postgres = setupPostgres();
let world: SyncWorld;
const purge = () =>
  purgeApp(
    { appId: world.appIdOf(), requestId: "00000000-0000-4000-8000-000000000000" },
    { db: world.app, checkOwner: () => Promise.resolve() },
  );

/** The first request has purged the app, and its answer was lost. A repeat then knows only itself (R-009). */
describe("a repeat that fails before it has seen the app says nothing about the purge before it", () => {
  beforeEach(async () => {
    vi.spyOn(logger, "audit").mockImplementation(() => {});
    world = await startSyncWorld(postgres, 1);
    await world.setApp({ visibility: "hidden", hiddenAt: new Date() });
    await purge();
    expect(await world.owner.select().from(apps)).toEqual([]);
  });

  test("because it waits too long for the lock", async () => {
    const waiting = await deleteWithLock(world.app, async (tx) => {
      const running = track(purge());
      await waitBehind(world.owner, await backendOf(tx), running, "wait for the lock");
      await running.settled;
      return running;
    });
    expect(await waiting.settled).toMatchObject({ reason: { code: "result_unknown" } });
    await expect(purge()).rejects.toMatchObject({ code: "not_found" });
  });

  test("because the database does not answer yet", async () => {
    await world.owner.execute(sql`revoke select on instance_state from devboard_app`);
    await expect(purge()).rejects.toMatchObject({ code: "result_unknown" });
  });
});
