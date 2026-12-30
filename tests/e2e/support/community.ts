import { changeApp, runSql } from "./apps";
import type { RunningStack } from "./services";

/** The accounts of the tests have IDs from here on. No other test stores any. */
const FIRST_PERSON = 910_000;
/** GitHub allows 256 letters in a title and 39 in a login. */
export const LONG_TITLE = "W".repeat(256);
export const LONG_LOGIN = "W".repeat(39);
/** From right to left, with an override that would turn the rest of the line. */
export const TURNED_TITLE = "\u202E\u05E9\u05DC\u05D5\u05DD maps";
/** Nobody can see it. */
export const EMPTY_TITLE = "\u200B\u2060";

const whichApp = (name: string) => `(select id from apps where name = '${name}')`;

/**
 * Gives `app-{number}` 7 open issues, 3 open pull requests and 23 contributors, with 12 stored items of each
 * kind. The first issue is of a first-time contributor, and the second one of an account that is gone.
 */
export async function storeCommunity(stack: RunningStack, number: number): Promise<void> {
  const app = whichApp(`app-${number}`);
  await changeApp(stack, number, "open_issues = 7, contributors = 23");
  await runSql(
    stack,
    `delete from activity_items where app_id = ${app};
     insert into github_users (github_user_id, login, avatar_url, is_bot)
     select ${FIRST_PERSON} + n, 'hiker-' || n, 'https://avatars.githubusercontent.com/u/' || n || '?v=4', false
     from generate_series(1, 12) n
     on conflict (github_user_id) do update set login = excluded.login;
     insert into app_contributors (app_id, github_user_id, commits, rank)
     select ${app}, ${FIRST_PERSON} + n, 1250 - n * 10, n from generate_series(1, 10) n;
     insert into activity_items (app_id, kind, number, title, author_id, state, opened_at, closed_at,
       last_activity_at, is_first_time, url)
     select ${app}, kind, first + n, 'The map of day ' || n || ' is missing without a network',
       case when n <> 2 then ${FIRST_PERSON} + n end, case when n <= most then 'open' else closed end,
       now() - n * interval '5 hours', case when n > most then now() end,
       now() - n * interval '1 hour', n = 1,
       'https://github.com/octo-labs/app-${number}/' || path || '/' || first + n
     from generate_series(1, 12) n, (values ('issue', 100, 7, 'closed', 'issues'),
       ('pull_request', 200, 3, 'merged', 'pull')) kinds (kind, first, most, closed, path);`,
  );
}

/** Puts the longest and the strangest texts that GitHub allows into what `storeCommunity()` has stored. */
export async function makeCommunityHostile(stack: RunningStack, number: number): Promise<void> {
  const app = whichApp(`app-${number}`);
  const titles = [LONG_TITLE, TURNED_TITLE, EMPTY_TITLE];
  await runSql(
    stack,
    `${titles
      .map(
        (title, index) =>
          `update activity_items set title = '${title}' where app_id = ${app} and number = ${101 + index};`,
      )
      .join("\n")}
     update github_users set login = '${LONG_LOGIN}' where github_user_id = ${FIRST_PERSON + 1};
     update app_contributors set commits = 1234567890 where app_id = ${app} and rank = 1;`,
  );
}

/** Without its table of contributors, only this tab cannot be read. */
export async function moveContributors(stack: RunningStack, to: "away" | "back"): Promise<void> {
  const [from, name] =
    to === "away"
      ? ["app_contributors", "app_contributors_away"]
      : ["app_contributors_away", "app_contributors"];
  await runSql(stack, `alter table ${from} rename to ${name}`);
}

/**
 * Holds back what the tab reads, so that its placeholder stays for a moment. The header of the page does not
 * read this table. Call the answer to let the tab go on.
 */
export async function holdCommunity(stack: RunningStack): Promise<() => Promise<void>> {
  const holding = runSql(
    stack,
    "lock table app_contributors in access exclusive mode; select pg_sleep(60)",
  ).catch(() => "ended");
  const holder = `select pid from pg_locks
    where relation = 'app_contributors'::regclass and mode = 'AccessExclusiveLock' and granted`;
  while (!(await runSql(stack, holder)).trim());
  return async () => {
    await runSql(stack, `select pg_terminate_backend(pid) from (${holder}) holder`);
    await holding;
  };
}
