import { docker } from "@/tests/system/support/stack";
import type { Page } from "@playwright/test";
import type { RunningStack } from "./services";

/** Apps of the tests have repository IDs from here on, so that they can be removed again. */
const FIRST_ID = 900_000;

/**
 * Stores made-up apps in the database of the stack, because the fake GitHub has no account of this size.
 * They have long names, descriptions and tags (R-010); every fourth needs attention, every eleventh fails to
 * sync, every ninth has no description, release or commit, and every thirteenth was
 * never synced. No sync touches them.
 */
export async function storeApps(stack: RunningStack, count: number): Promise<void> {
  await removeApps(stack);
  await runSql(
    stack,
    `insert into apps (github_repo_id, owner_login, name, is_private, is_archived, description,
       homepage_url, open_issues, commits, last_commit_at, config_status, last_synced_at, next_sync_at,
       sync_slot, consecutive_failures, last_error_code)
     select ${FIRST_ID} + n, 'octo-labs',
       case n % 7 when 3 then 'a-repository-with-a-very-long-name-' || n else 'app-' || n end,
       false, false,
       case when n % 9 <> 4 then left('A small service that keeps the notes of long hikes and the maps '
         || 'offline, and syncs them when a network is there again.', 25 + (n * 37) % 95) end,
       case when n % 2 = 0 then 'https://app-' || n || '.example' end,
       (n * 131) % 1500, 40,
       case when n % 9 <> 4 then now() - n * interval '7 hours' end,
       case when n % 6 = 2 then (array['idea', 'building', 'maintained'])[1 + n % 3] end,
       case when n % 13 <> 2 then now() - interval '4 minutes' end, now() + interval '1 year', 0,
       case when n % 11 = 5 then 3 else 0 end, case when n % 11 = 5 then 'github_error' end
     from generate_series(1, ${count}) n;
     insert into releases (app_id, github_release_id, tag, published_at, is_prerelease, url)
     select id, github_repo_id,
       case github_repo_id % 5 when 2 then 'release-candidate-2026-12-29-build-000123456'
         else 'v1.' || github_repo_id % 100 || '.0' end,
       now() - interval '3 days', false, 'https://github.com/octo-labs/' || name || '/releases'
     from apps where github_repo_id > ${FIRST_ID} and description is not null;
     insert into packages (app_id, registry, name, lookup_status)
     select id, 'npm', name, 'found' from apps
     where github_repo_id > ${FIRST_ID} and github_repo_id % 3 = 0;
     insert into activity_items (app_id, kind, number, title, state, opened_at, ready_at,
       last_activity_at, url)
     select id, 'pull_request', 42, 'A change', 'open',
       now() - interval '10 days', now() - interval '10 days', now() - interval '10 days',
       'https://github.com/octo-labs/' || name || '/pull/42'
     from apps where github_repo_id > ${FIRST_ID} and github_repo_id % 4 = 1;`,
  );
}

/** Closes the pull request of one of these apps, so that it needs no attention any more. */
export async function closePullRequest(stack: RunningStack, number: number): Promise<void> {
  await runSql(
    stack,
    `delete from activity_items using apps
     where app_id = apps.id and github_repo_id = ${FIRST_ID + number}`,
  );
}

export async function removeApp(stack: RunningStack, number: number): Promise<void> {
  await runSql(stack, `delete from apps where github_repo_id = ${FIRST_ID + number}`);
}

/**
 * DevBoard takes 60 writes a minute from all tests together, and each visit of the overview reports itself with
 * one. A test that is not about the report answers it here, so that hiding an app is not refused with 429.
 */
export async function answerVisits(page: Page): Promise<void> {
  await page.route("**/api/v1/usage-events", (route) => route.fulfill({ status: 204 }));
}

/** Removes what `storeApps()` has stored. The tests of a run share one database. */
export async function removeApps(stack: RunningStack): Promise<void> {
  await runSql(stack, `delete from apps where github_repo_id > ${FIRST_ID}`);
}

async function runSql({ containers }: RunningStack, sql: string): Promise<void> {
  const psql = ["psql", "--username=postgres", "--dbname=devboard", "--set=ON_ERROR_STOP=1"];
  await docker(
    "exec",
    containers.db,
    ...psql,
    "--quiet",
    "--single-transaction",
    `--command=${sql}`,
  );
}
