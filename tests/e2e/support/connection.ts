import type { Page } from "@playwright/test";
import { INSTALLATION_ID } from "@/tools/fake-github/app";
import type { GithubControl } from "./github";
import { expect } from "./test";

/** GitHub looks twice for a stored installation that is gone, 5 seconds apart. */
const CHECK_MS = 60_000;

/** Installs the App on the account of the owner, as it is when the fake GitHub starts. */
export async function installApp(github: GithubControl): Promise<void> {
  const { accounts } = await github.send<{ accounts: { login: string }[] }>("state");
  const account = accounts[0]?.login;
  await github.send("load", { installations: [{ id: INSTALLATION_ID, account }] });
}

export const changeInstallation = (github: GithubControl, fields: object) =>
  github.send("updateInstallation", { id: INSTALLATION_ID, ...fields });

/**
 * Comes back from GitHub, which starts a check, and waits until the worker has stored `wanted`. With a connection
 * the page then goes on to Scope by itself, which would end the next `goto()` of the test.
 */
export async function checkUntil(page: Page, wanted: string): Promise<void> {
  await page.goto("/github/setup");
  const readStatus = async () => {
    const answer = await page.request.get("/api/v1/github-connection");
    return ((await answer.json()) as { data: { status: string } }).data.status;
  };
  await expect.poll(readStatus, { timeout: CHECK_MS }).toBe(wanted);
  if (wanted === "connected") await expect(page).toHaveURL(/\?step=scope$/);
}

/** GitHub and DevBoard without an installation. The tests of a run share both. */
export async function startWithoutApp(page: Page, github: GithubControl): Promise<void> {
  await github.send("clearFaults");
  await github.send("load", { installations: [] });
  await checkUntil(page, "not_installed");
}
