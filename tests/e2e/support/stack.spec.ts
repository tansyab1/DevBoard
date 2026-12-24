import { readFileSync, statSync } from "node:fs";
import type { Cookie, Page } from "@playwright/test";
import { docker } from "@/tests/system/support/stack";
import { ownerSignIns, ownerState, ownerStateFile, sessionOf } from "./sign-in";
import { expect, test } from "./test";
import { outsideRequestsIn } from "./services";

test.use({ app: "signed-in" });

interface State {
  readonly Status: string;
  readonly ExitCode: number;
  readonly Restarting: boolean;
  readonly Health?: { readonly Status: string };
}
const stateOf = async (container: string): Promise<State> =>
  JSON.parse(await docker("inspect", "--format", "{{json .State}}", container)) as State;

/** "healthy" for a container that runs, and whose health check succeeds if it has one. */
async function healthOf(container: string): Promise<string> {
  const { Status, Restarting, Health } = await stateOf(container);
  return Status === "running" && !Restarting ? (Health?.Status ?? "healthy") : Status;
}
const HEALTHY_MS = 150_000;

/** True until T-038 gives `worker` something to do. Nobody has to change this test then. */
const isWorkerEmpty = () =>
  readFileSync("worker/main.ts", "utf8")
    .replace(/\/\*.*?\*\//gs, "")
    .trim() === "export {};";

const SENT = { event: "overview_viewed", fields: { appCount: 0, renderMs: 1 } };
/** What a route for the owner answers this browser. */
const askOwnerRoute = (page: Page) =>
  page.evaluate(async (body) => {
    const headers = { "Content-Type": "application/json" };
    const init = { method: "POST", headers, body: JSON.stringify(body) };
    return (await fetch("/api/v1/usage-events", init)).status;
  }, SENT);

test("the stack starts web, worker, database and fake GitHub, and loads a scenario", async ({
  page,
  stack,
  github,
}) => {
  test.setTimeout(4 * HEALTHY_MS);
  const answer = await page.goto("/readyz");
  expect(answer?.status()).toBe(200);
  expect(new URL(page.url()).origin).toBe(stack.appUrl);

  for (const service of ["web", "db", "fake-github", "worker"] as const) {
    const expected = service === "worker" && isWorkerEmpty() ? "exited" : "healthy";
    const health = () => healthOf(stack.containers[service]);
    await expect.poll(health, { message: service, timeout: HEALTHY_MS }).toBe(expected);
  }
  expect((await stateOf(stack.containers.worker)).ExitCode).toBe(0);

  await expect(github.loadScenario("portfolio-50")).resolves.toMatchObject({ repositories: 50 });
  const { repositories } = await github.send<{ repositories: unknown[] }>("state");
  expect(repositories).toHaveLength(50);
});

// Counts only the sign-ins behind the stored session. Tests that sign in themselves can run before and after.
test("the owner is signed in through GitHub, once for all tests", async ({
  browser,
  page,
  stack,
}) => {
  await page.goto("/");
  expect(await askOwnerRoute(page)).toBe(204);
  const signIns = ownerSignIns(stack);
  expect(signIns).toHaveLength(1);
  const [{ sent, seenBefore, seenAfter } = { sent: 0, seenBefore: 0, seenAfter: 0 }] = signIns;
  // One request, or one more for each time that the network cut the connection of this sign-in.
  expect(seenAfter - seenBefore).toBeGreaterThanOrEqual(1);
  expect(seenAfter - seenBefore).toBeLessThanOrEqual(sent);

  // This test has the stored session, and so does the next one that asks for it.
  const file = ownerStateFile(stack);
  const stored = sessionOf(JSON.parse(readFileSync(file, "utf8")) as { cookies: Cookie[] });
  const own = sessionOf(await page.context().storageState());
  // Not compared by `expect`, which would write the sessions into the report.
  expect(own !== undefined && own === stored).toBe(true);
  expect(await ownerState(browser, stack)).toBe(file);
  expect(ownerSignIns(stack)).toHaveLength(1);

  expect(file.startsWith(process.cwd())).toBe(false);
  expect(statSync(stack.folder).mode & 0o077).toBe(0);
});

test("a browser of its own has no session", async ({ browser, stack }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(stack.appUrl);
  expect(await askOwnerRoute(page)).toBe(401);
  await context.close();
});

test("web reaches the fake GitHub, and a request to an outside host is refused and reported", async ({
  stack,
}) => {
  const ask = (address: string) =>
    docker(
      "exec",
      stack.containers.web,
      "node",
      "-e",
      `fetch("${address}").then(() => {}, (error) => { console.error(error); process.exit(1) })`,
    );
  await expect(ask("http://localhost:4010/zen")).resolves.toBe("");
  for (const [address, reported] of [
    ["http://outside.test/path?token=marker", "outside.test:80"],
    ["https://192.0.2.1/", "192.0.2.1:443"],
  ] as const) {
    const output = await ask(address).catch((error: unknown) => String(error));
    expect(outsideRequestsIn(output), address).toEqual([reported]);
  }
});
