import { docker } from "@/tests/system/support/stack";
import { removeApps, storeApps } from "./apps";
import type { RunningStack } from "./services";

/** The people of the tests have IDs from here on, so that they can be removed again. */
const FIRST_PERSON = 910_000;
const APPS = 6;
/** GitHub allows 256 characters in a title. A word without an end, markup, and marks that turn the text round. */
export const ODD_TITLES = {
  2: "word".repeat(64),
  3: `<img src=x onerror="document.title='broken'"> & <b>bold</b>`,
  4: "Fix \u202Eevil\u202C and \u2066hidden\u2069 \u200Bmarks",
  5: "إصلاح الخطأ في صفحة الإعدادات عند تغيير اللغة",
} as const;
export const LONGEST_LOGIN = "Wilhelmina-Montgomery-Hammersmith-Woods";

/**
 * Stores six apps and `count` items that wait: number 1 the longest, each for one hour less than the one before.
 * As on GitHub, their times have whole seconds. Every third is a pull request, every fourth of a first-time contributor, and the author of every ninth is gone.
 */
export async function storeInbox(stack: RunningStack, count: number): Promise<void> {
  await storeApps(stack, APPS);
  await runSql(
    stack,
    `delete from activity_items using apps where app_id = apps.id and github_repo_id > 900000;
     update apps set last_synced_at = now() - interval '4 minutes' where github_repo_id > 900000;
     insert into github_users (github_user_id, login, avatar_url, is_bot)
     select ${FIRST_PERSON} + n,
       case n when 1 then '${LONGEST_LOGIN}' else 'person-' || n end,
       'https://avatars.githubusercontent.com/u/' || n, false
     from generate_series(1, 8) n on conflict do nothing;
     insert into activity_items (app_id, kind, number, title, state, opened_at, last_activity_at, url,
       author_id, is_first_time)
     select apps.id, case when n % 3 = 0 then 'pull_request' else 'issue' end, n,
       case n ${Object.entries(ODD_TITLES)
         .map(([n, title]) => `when ${n} then '${title.replaceAll("'", "''")}'`)
         .join(" ")} else 'Item ' || n || ' that waits for an answer' end,
       'open', date_trunc('second', now()) - (${count} + 1 - n) * interval '1 hour', now(),
       'https://github.com/' || owner_login || '/' || name || '/issues/' || n,
       case when n % 9 <> 0 then ${FIRST_PERSON} + 1 + n % 8 end, n % 4 = 0
     from generate_series(1, ${count}) n
     join apps on github_repo_id = 900001 + n % ${APPS};`,
  );
}

/** Takes items away, as a sync does after the owner has answered. */
export const answerItems = (stack: RunningStack, numbers: readonly number[]) =>
  runSql(
    stack,
    `update activity_items set first_owner_response_at = now()
     where number in (${numbers.join(", ")})`,
  );

/** Adds an issue, as a sync does. One that waits long goes above the others. */
export const addItem = (stack: RunningStack, number: number, waitsHours: number) =>
  runSql(
    stack,
    `insert into activity_items (app_id, kind, number, title, state, opened_at, last_activity_at, url)
     select id, 'issue', ${number}, 'Item ${number} that has come', 'open',
       date_trunc('second', now()) - ${waitsHours} * interval '1 hour', now(),
       'https://github.com/' || owner_login || '/' || name || '/issues/${number}'
     from apps where github_repo_id = 900001`,
  );

/** Hides `app-1`, as the owner does in another tab. It has the items 6, 12, 18 and so on. */
export const hideFirstApp = (stack: RunningStack) =>
  runSql(
    stack,
    "update apps set visibility = 'hidden', hidden_at = now() where github_repo_id = 900001",
  );

/** Stores a new comment, as a sync does. */
export const commentOn = (stack: RunningStack, number: number) =>
  runSql(stack, `update activity_items set last_activity_at = now() where number = ${number}`);

export async function forgetSync(stack: RunningStack): Promise<void> {
  await runSql(stack, "update apps set last_synced_at = null where github_repo_id = 900001");
}

export async function removeInbox(stack: RunningStack): Promise<void> {
  await removeApps(stack);
  await runSql(stack, `delete from github_users where github_user_id > ${FIRST_PERSON}`);
}

const runSql = async ({ containers }: RunningStack, sql: string): Promise<void> => {
  const psql = ["psql", "--username=postgres", "--dbname=devboard", "--set=ON_ERROR_STOP=1"];
  await docker(
    "exec",
    containers.db,
    ...psql,
    "--quiet",
    "--single-transaction",
    `--command=${sql}`,
  );
};
