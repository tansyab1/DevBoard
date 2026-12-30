import { isDue } from "@/features/sync/domain/slots";
import { readStoredApps, readReconciles, readSyncTraces, removeApps, storeApps } from "./apps";
import { expect, test } from "./test";

test.use({ app: "signed-in" });
test.afterEach(({ stack }) => removeApps(stack));

test("the apps that the tests store stay when DevBoard asks GitHub what it may read", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 12);
  const before = (await readStoredApps(stack)).map(({ id, name }) => [id, name]);
  expect(before).toHaveLength(12);
  const { ended } = await readReconciles(stack);
  await page.goto("/");

  const status = await page.evaluate(async () => {
    const answer = await fetch("/api/v1/github-connection/checks", { method: "POST" });
    return answer.status;
  });

  expect(status).toBe(202);
  await expect.poll(async () => (await readReconciles(stack)).ended).toBeGreaterThan(ended);
  await expect.poll(async () => (await readReconciles(stack)).open).toBe(0);
  expect((await readStoredApps(stack)).map(({ id, name }) => [id, name])).toEqual(before);
});

test("no app that the tests store is due for a sync", async ({ stack }) => {
  await storeApps(stack, 12);

  const due = (await readStoredApps(stack)).filter(({ nextSyncAt, now, intervalMinutes }) =>
    isDue({ nextSyncAt: new Date(nextSyncAt), now: new Date(now), intervalMinutes }),
  );

  expect(due).toEqual([]);
});

test("a sync of the apps that the tests store leaves nothing when they are removed", async ({
  page,
  stack,
}) => {
  await storeApps(stack, 1);
  const before = await readSyncTraces(stack);
  const [app] = await readStoredApps(stack);
  await page.goto("/");
  // As "Undo" does it. An app that is unhidden is synced at once.
  const answers = await page.evaluate(async (address) => {
    const statuses: number[] = [];
    for (const visibility of ["hidden", "visible"]) {
      const headers = { "Content-Type": "application/json" };
      const body = JSON.stringify({ visibility });
      statuses.push((await fetch(address, { method: "PATCH", headers, body })).status);
    }
    return statuses;
  }, `/api/v1/apps/${app?.id}`);
  expect(answers).toEqual([200, 200]);
  await expect
    .poll(async () => (await readSyncTraces(stack)).events, { timeout: 60_000 })
    .toBe(before.events + 1);

  await removeApps(stack);

  expect(await readSyncTraces(stack)).toEqual(before);
});
