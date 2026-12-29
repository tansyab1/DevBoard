import type { Page } from "@playwright/test";
import { INSTALLATION_ID, OWNER } from "@/tools/fake-github/app";
import { undoImport } from "./support/apps";
import { changeInstallation, checkUntil, startWithoutApp } from "./support/connection";
import type { GithubControl } from "./support/github";
import { expect, test } from "./support/test";

/* The numbers come the real way: GitHub grants, the worker stores the grants, and the page counts them. */
test.use({ app: "signed-in" });
test.beforeEach(({ page, github }) => startWithoutApp(page, github));
test.afterEach(async ({ page, github, stack }) => {
  await startWithoutApp(page, github);
  await undoImport(stack);
  await grant(
    github,
    ["first-app", "second-app", "third-app"].map((name) => ({ name })),
  );
});

/** 45 repositories: 3 forks and 2 archived ones (R-004). */
const FORTY_FIVE = Array.from({ length: 45 }, (_, index) => ({
  ...{ name: `repo-${index}`, fork: index < 3, archived: index === 3 || index === 4 },
}));

async function grant(github: GithubControl, repositories: readonly object[]) {
  const installations = [{ id: INSTALLATION_ID, account: OWNER.login }];
  await github.send("load", { repositories, installations });
}

const result = (page: Page) => page.locator("[data-slot=scope-result]");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });
const button = (page: Page, name: string) => page.getByRole("button", { name });
const forks = (page: Page) => page.getByRole("switch", { name: "Include forks" });
const archived = (page: Page) =>
  page.getByRole("switch", { name: "Include archived repositories" });

test("counts, keeps the choices on Back, and starts one import by keyboard", async ({
  page,
  github,
}) => {
  const starts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/imports")) {
      starts.push(request.postData() ?? "");
    }
  });
  await grant(github, FORTY_FIVE);
  await checkUntil(page, "connected");
  await page.goto("/onboarding?step=scope");

  await expect(result(page)).toHaveText("42 repositories will be imported (3 forks excluded)");
  await forks(page).focus();
  await page.keyboard.press("Space");
  await expect(result(page)).toHaveText("45 repositories will be imported");
  await archived(page).focus();
  await page.keyboard.press("Space");
  await expect(result(page)).toHaveText(
    "43 repositories will be imported (2 archived repositories excluded)",
  );

  await button(page, "Back").focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Connect GitHub")).toBeFocused();
  await button(page, "Continue").click();
  await expect(heading(page, "Choose repositories")).toBeFocused();
  await expect(forks(page)).toBeChecked();
  await expect(archived(page)).not.toBeChecked();
  await expect(result(page)).toContainText("43 repositories");

  const answer = page.waitForResponse((response) => response.url().endsWith("/imports"));
  await button(page, "Start import").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/onboarding\?step=import$/);
  await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toBeFocused();
  const saved = (await (await page.request.get("/api/v1/settings")).json()) as { data: object };
  expect(saved.data).toMatchObject({ includeForks: true, includeArchived: false });

  await expect(async () => {
    const run = await page.request.get((await answer).headers().location ?? "");
    expect(((await run.json()) as { data: { status: string } }).data.status).not.toBe("running");
  }, "a sync that still runs would fail in the next test").toPass({ timeout: 90_000 });

  await page.goBack();
  await expect(heading(page, "Connect GitHub")).toBeVisible();
  expect(starts.map((body) => JSON.parse(body) as unknown)).toEqual([
    { includeForks: true, includeArchived: false },
  ]);
});

test("GitHub controls the grant, and nothing granted is found again after a change there", async ({
  page,
  github,
}) => {
  await grant(github, FORTY_FIVE);
  await changeInstallation(github, { repositoryIds: [] });
  await checkUntil(page, "connected");
  await page.goto("/onboarding?step=scope");

  const settings = page.getByRole("link", { name: "Open GitHub App settings (opens GitHub)" });
  await expect(
    page.getByRole("heading", { level: 3, name: "No repositories were shared with DevBoard" }),
  ).toBeVisible();
  await expect(settings).toHaveAttribute("href", /\/settings\/installations\/\d+$/);
  await expect(button(page, "Start import")).toHaveCount(0);

  const { repositories } = await github.send<{ repositories: { id: number }[] }>("state");
  await changeInstallation(github, { repositoryIds: repositories.slice(4, 6).map(({ id }) => id) });
  await button(page, "Check again").click();
  await expect(result(page)).toHaveText("2 repositories will be imported", { timeout: 30_000 });
  await expect(heading(page, "Choose repositories")).toBeFocused();

  await expect(page.getByRole("radio", { name: /^Only selected/ })).toBeChecked();
  await page.getByRole("radio", { name: "All repositories" }).click();
  await expect(page.getByText(/^GitHub controls which repositories/)).toBeVisible();
  await expect(settings).toBeVisible();
  await expect(result(page)).toHaveText("2 repositories will be imported");
});

const ENDINGS = [
  ["a suspension", { suspended: true }, "The GitHub App is suspended on GitHub"],
  ["a removal of the App", null, "The GitHub App isn't installed, so DevBoard can't sync."],
] as const;
for (const [name, change, text] of ENDINGS) {
  test(`${name} while the page is open leads back to Connect, which says why`, async ({
    page,
    context,
    github,
  }) => {
    await grant(github, FORTY_FIVE);
    await checkUntil(page, "connected");
    await page.goto("/onboarding?step=scope");
    await expect(result(page)).toContainText("42 repositories");

    if (change) await changeInstallation(github, change);
    else await github.send("load", { installations: [] });
    const other = await context.newPage();
    await other.goto("/github/setup");

    await expect(heading(page, "Connect GitHub")).toBeFocused({ timeout: 40_000 });
    await expect(page.getByRole("main").getByRole("status")).toContainText(text);
    await other.close();
  });
}
