import { isDue } from "@/features/sync/domain/slots";
import { readStoredApps, readReconciles, removeApps, storeApps } from "./apps";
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
