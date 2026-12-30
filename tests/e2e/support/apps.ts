import type { Page } from "@playwright/test";
import { syncPeriodMs } from "@/features/sync/domain/slots";
import { docker } from "@/tests/system/support/stack";
import type { World } from "@/tools/fake-github/app";
import { githubControl } from "./github";
import type { RunningStack } from "./services";

/** Apps of the tests have repository IDs from here on, so that they can be removed again. */
const FIRST_ID = 900_000;
/** Their account at the fake GitHub. */
const OWNER = { id: FIRST_ID, login: "octo-labs" };
/** The longest list of a test. So many repositories are always shared, see `shareRepositories()`. */
const MOST_APPS = 200;

/** The columns that DevBoard and GitHub both have, for `n` from 1 on. */
const REPOSITORY = `
  case n % 7 when 3 then 'a-repository-with-a-very-long-name-' || n else 'app-' || n end as name,
  case when n % 9 <> 4 then left('A small service that keeps the notes of long hikes and the maps '
    || 'offline, and syncs them when a network is there again.', 25 + (n * 37) % 95) end as description,
  case when n % 2 = 0 then 'https://app-' || n || '.example' end as homepage,
  (n * 131) % 1500 as open_issues`;

/**
 * Stores made-up apps in the database of the stack, because the fake GitHub has no account of this size.
 * They have long names, descriptions and tags (R-010); every fourth needs attention, every eleventh fails to
 * sync, every ninth has no description, release or commit, and every thirteenth was
 * never synced.
 *
 * The worker runs beside the tests. It deletes an app that GitHub does not share, so the fake GitHub shares
 * them first. And it syncs what is due, so their time is the latest that counts: a later one would be from a
 * clock that was set back (`isDue()`). "Undo" makes an app due, and then its sync finds the repository.
 */
export async function storeApps(stack: RunningStack, count: number): Promise<void> {
  if (count > MOST_APPS) throw new Error(`A test can have ${MOST_APPS} apps, not ${count}`);
  await shareRepositories(stack);
  await removeApps(stack);
  await runSql(
    stack,
    `insert into apps (github_repo_id, owner_login, name, is_private, is_archived, description,
       homepage_url, open_issues, commits, last_commit_at, config_status, last_synced_at, next_sync_at,
       sync_slot, consecutive_failures, last_error_code)
     select ${FIRST_ID} + n, '${OWNER.login}', name, false, false, description, homepage, open_issues, 40,
       case when n % 9 <> 4 then now() - n * interval '7 hours' end,
       case when n % 6 = 2 then (array['idea', 'building', 'maintained'])[1 + n % 3] end,
       case when n % 13 <> 2 then now() - interval '4 minutes' end,
       now() + interval '${syncPeriodMs(1)} milliseconds' * sync_interval_minutes, 0,
       case when n % 11 = 5 then 3 else 0 end, case when n % 11 = 5 then 'github_error' end
     from generate_series(1, ${count}) n, lateral (select ${REPOSITORY}) repository, instance_state;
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

/**
 * Shares the repositories of all apps that a test can store. They stay shared until the end of the run: the
 * apps of the next test have the same repository IDs, and a comparison that is still at work could take
 * those for gone.
 */
async function shareRepositories(stack: RunningStack): Promise<void> {
  const github = githubControl(stack.controlUrl);
  const { accounts, repositories, installations } =
    await github.send<ReturnType<World["state"]>>("state");
  const isOther = ({ id }: { readonly id: number }) => id < FIRST_ID;
  const loginOf = (ownerId: number) => accounts.find(({ id }) => id === ownerId)?.login;
  const others = repositories.filter(isOther);
  const own = await readRows<{ id: number; name: string }>(
    stack,
    `select ${FIRST_ID} + n as id, ${REPOSITORY.replace("open_issues", '"openIssues"')}
     from generate_series(1, ${MOST_APPS}) n`,
  );
  await github.send("load", {
    accounts: [...accounts.filter(isOther), OWNER],
    repositories: [
      // `load` does not take the earlier names. No test that stores apps has renamed one.
      ...others.map(({ ownerId, ...repository }) => ({
        ...repository,
        formerNames: undefined,
        owner: loginOf(ownerId),
      })),
      ...own.map((repository) => ({ ...repository, owner: OWNER.login })),
    ],
  });
  for (const { id, accountId, repositoryIds } of installations) {
    const granted =
      repositoryIds ?? others.filter(({ ownerId }) => ownerId === accountId).map((each) => each.id);
    await github.send("updateInstallation", {
      id,
      repositoryIds: [...new Set([...granted, ...own.map((each) => each.id)])],
    });
  }
}

/** Closes the pull request of one of these apps, so that it needs no attention any more. */
export async function closePullRequest(stack: RunningStack, number: number): Promise<void> {
  await runSql(
    stack,
    `delete from activity_items using apps
     where app_id = apps.id and github_repo_id = ${FIRST_ID + number}`,
  );
}

/** Sets columns of one of these apps, as in "stars = 12, licence = 'MIT'". */
export async function changeApp(stack: RunningStack, number: number, columns: string) {
  await runSql(stack, `update apps set ${columns} where github_repo_id = ${FIRST_ID + number}`);
}

/** As a sync stores a `.devboard.yml` with a mistake. `place` is where it is, in the form of the product. */
export async function storeConfigMistake(
  stack: RunningStack,
  number: number,
  { code, ...place }: { code: string; line?: number; key?: string },
): Promise<void> {
  await runSql(
    stack,
    `insert into repo_documents (app_id, path, blob_sha, byte_size, source, renderer_version, warning_code)
     select id, '.devboard.yml', 'sha', 1, '${JSON.stringify(place)}', 1, '${code}'
     from apps where github_repo_id = ${FIRST_ID + number}`,
  );
}

/** Without its table of packages, no app can be read. */
export async function movePackages(stack: RunningStack, to: "away" | "back") {
  const [from, name] =
    to === "away" ? ["packages", "packages_away"] : ["packages_away", "packages"];
  await runSql(stack, `alter table ${from} rename to ${name}`);
}

export async function removeApp(stack: RunningStack, number: number): Promise<void> {
  await deleteApps(stack, `github_repo_id = ${FIRST_ID + number}`);
}

/** What a purge leaves: only the ID. A real one counts for the limit of 5 in a minute, which all tests share. */
export async function leavePurged(stack: RunningStack, number: number): Promise<void> {
  await removeApp(stack, number);
  await runSql(stack, `insert into excluded_repositories values (${FIRST_ID + number})`);
}

/** The longest name, description, topics and licence that GitHub allows. The name is this one afterwards. */
export async function makeLong(stack: RunningStack, number: number): Promise<string> {
  const name = "W".repeat(100);
  // At GitHub too, or a comparison with it would bring the old name back.
  await githubControl(stack.controlUrl).send("updateRepository", { id: FIRST_ID + number, name });
  await changeApp(
    stack,
    number,
    `name = '${name}', stars = 1234567, forks = 76543, description = repeat('W', 350),
     licence = 'GNU Affero General Public License v3.0 or later',
     homepage_url = 'https://long.example', last_commit_at = now() - interval '23 hours',
     topics = (select array_agg(repeat('w', 48) || n) from generate_series(10, 29) n)`,
  );
  return name;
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
  await deleteApps(stack, `github_repo_id > ${FIRST_ID}`);
  // What a purge leaves.
  await runSql(stack, `delete from excluded_repositories where github_repo_id > ${FIRST_ID}`);
}

/**
 * Deletes apps with the runs and the events of their syncs. "Undo" starts a sync, and without a connection it
 * fails. DevBoard shows that error until a sync succeeds, also when the app is gone, so it would stay for the
 * next test. What belongs to other apps too, or to none, is kept.
 */
async function deleteApps(stack: RunningStack, which: string): Promise<void> {
  const ids = `select id from apps where ${which}`;
  await runSql(
    stack,
    // The lock comes first. A sync that ends now cannot add an event between the statements.
    `do $$ begin perform id from apps where ${which} order by id for update; end $$;
     delete from usage_events where app_id in (${ids});
     delete from sync_runs where id in (select run_id from sync_run_items where app_id in (${ids}))
       and id not in (select run_id from sync_run_items where app_id not in (${ids}));
     delete from apps where ${which};`,
  );
}

/** Takes back an import that has ended: its apps, runs and events, and what it stored about the instance. */
export async function undoImport(stack: RunningStack): Promise<void> {
  await runSql(
    stack,
    `delete from sync_runs;
     delete from usage_events;
     delete from apps;
     update instance_state set status = 'onboarding', include_forks = false, include_archived = true;`,
  );
}

export interface StoredApp {
  readonly id: string;
  readonly name: string;
  /** The times and the interval of `isDue()`. */
  readonly nextSyncAt: string;
  readonly now: string;
  readonly intervalMinutes: number;
}

/** What `storeApps()` has stored and is still there. */
export const readStoredApps = (stack: RunningStack): Promise<StoredApp[]> =>
  readRows(
    stack,
    `select id, name, next_sync_at as "nextSyncAt", now() as "now",
       sync_interval_minutes as "intervalMinutes"
     from apps, instance_state where github_repo_id > ${FIRST_ID} order by github_repo_id`,
  );

/** How many runs and how many events of a sync are stored, also of apps that are gone. */
export async function readSyncTraces(
  stack: RunningStack,
): Promise<{ readonly runs: number; readonly events: number }> {
  const [counts = { runs: 0, events: 0 }] = await readRows<{ runs: number; events: number }>(
    stack,
    `select (select count(*) from sync_runs) as runs,
       (select count(*) from usage_events where event in ('sync_completed', 'sync_failed')) as events`,
  );
  return counts;
}

/** How many comparisons with GitHub have ended, and how many wait or run. */
export async function readReconciles(
  stack: RunningStack,
): Promise<{ readonly ended: number; readonly open: number }> {
  const [counts = { ended: 0, open: 0 }] = await readRows<{ ended: number; open: number }>(
    stack,
    `select count(*) filter (where state = 'completed') as ended,
       count(*) filter (where state in ('created', 'retry', 'active')) as open
     from pgboss.job where name = 'installation-reconcile'`,
  );
  return counts;
}

/** While `act` runs, DevBoard cannot read the page of an app: a column that only this page needs is missing. */
export async function withoutReadableApps(
  stack: RunningStack,
  act: () => Promise<void>,
): Promise<void> {
  await runSql(stack, "alter table apps rename column licence to licence_away");
  try {
    await act();
  } finally {
    await runSql(stack, "alter table apps rename column licence_away to licence");
  }
}

const readRows = async <Row>(stack: RunningStack, query: string): Promise<Row[]> =>
  JSON.parse(
    await runSql(stack, `select coalesce(json_agg(found), '[]') from (${query}) found`),
  ) as Row[];

/** Runs statements in the database of the stack, in one transaction. */
export async function runSql({ containers }: RunningStack, sql: string): Promise<string> {
  const psql = ["psql", "--username=postgres", "--dbname=devboard", "--set=ON_ERROR_STOP=1"];
  return docker(
    "exec",
    containers.db,
    ...psql,
    "--quiet",
    "--tuples-only",
    "--no-align",
    "--single-transaction",
    `--command=${sql}`,
  );
}
