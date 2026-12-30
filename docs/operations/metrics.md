# Metrics

DevBoard keeps a few numbers about itself, so that you can see whether it works well for you. They stay in the database of your instance and are sent nowhere. There is no page for them. You read them with the queries below, one for each metric.

## How to run the queries

You need `psql`, or another program for PostgreSQL, connected to the database of your instance. Put each query between these two lines. Then PostgreSQL refuses every change, also one by mistake:

```text
begin transaction read only;
rollback;
```

This holds for all of them:

- **They only read.** You can run them at any time, also while DevBoard works.
- **Every day begins at midnight UTC**, whatever the time zone of your computer or your database is. A week begins on Monday.
- **An empty value** (shown as nothing by `psql`) means that there was nothing to measure. It does not mean 0.
- **Shares are in percent** and rounded to two decimals.
- **Old records are deleted.** Most are kept for 13 months, and runs of a refresh for 14 days. "Delete all data" deletes everything here too, so the numbers start again.

## Activation

**Question:** how long did it take from connecting GitHub to the end of your first import? **Target:** under 120 seconds for up to 100 repositories.

**Period:** the first import that DevBoard still has a record of. The time in `connected_at_utc` is in UTC. The time that you took to choose repositories is part of the result.

**Empty result:** no row means that no import has ended yet, or that it was more than 13 months ago.

```sql
with connected as (
  select min(occurred_at) as connected_at
  from usage_events
  where event = 'github_connected'
)
select
  connected_at at time zone 'UTC' as connected_at_utc,
  round(extract(epoch from occurred_at - connected_at), 1) as seconds,
  (fields->>'repo_count')::int as repositories,
  (fields->>'failed_count')::int as failed
from connected
join usage_events on event = 'import_completed' and occurred_at >= connected_at
order by occurred_at
limit 1;
```

## Overview performance

**Question:** how long does the overview take with 50 or more apps? Three of four views were at least as fast as `p75_seconds`. It counts the time on the server and in the browser. **Target:** under 2 seconds.

**Period:** the last 30 times 24 hours, so the time zone does not matter.

**Empty result:** `views` is 0 and `p75_seconds` is empty if nobody opened the overview with 50 or more apps. With fewer apps this metric has no value.

```sql
select
  count(*)::int as views,
  round(
    percentile_cont(0.75) within group (order by (fields->>'render_ms')::int)::numeric / 1000, 2
  ) as p75_seconds
from usage_events
where event = 'overview_viewed'
  and (fields->>'app_count')::int >= 50
  and occurred_at >= now() - interval '720 hours';
```

## Data freshness

**Question:** how often was everything up to date? About once a minute, DevBoard checks whether the apps were synced within the last 15 minutes. **Target:** at least 99% for `main_percent`.

| Column | What it says |
|---|---|
| `checks` | How many checks were made |
| `main_percent` | The main value: the share of checks in which every healthy app was up to date. A healthy app was synced before, and its last sync did not fail. Checks made while more than 10% of the visible apps, and more than one, were failing are not counted |
| `left_out_percent` | The share of all checks that the main value does not count |
| `strict_percent` | The share of all checks in which every visible app was up to date, also the failing ones |
| `raw_percent` | The same as the strict value, but without taking off any pause |
| `…_minutes` | How long each kind of pause lasted |

**The main value can look better than things are:** it skips failing apps, and it skips every check made while many apps fail, so it can show 100% although some of your apps were out of date most of the time. So always read it together with the other three.

**Pauses:** the main and the strict value take off the time in which DevBoard could not sync. `worker_stop` means that the background worker was stopped, `outage` that GitHub did not answer, `outage_partial` that GitHub answered only in part, and `rate_limit` that GitHub asked DevBoard to wait. Two kinds can happen at the same time, so do not add the minutes up. Lateness because DevBoard keeps to its own limit of 50% is not taken off.

**Period:** today and the 29 days before, in UTC. A pause that began earlier or still lasts counts only with its part inside the period.

**Empty result:** `checks` is 0 and the shares are empty if the worker made no check. `main_percent` alone is empty if too many apps were failing in every check. As DevBoard works today, a check without any visible app counts as passed, so an instance without apps shows 100%.

```sql
with period as (
  select
    (now() at time zone 'UTC')::date - 29 as first_day,
    ((now() at time zone 'UTC')::date - 29)::timestamp at time zone 'UTC' as first_moment
), totals as (
  select
    coalesce(sum(value) filter (where metric = 'freshness_checks'), 0)::numeric as checks,
    sum(value) filter (where metric = 'freshness_passed')::numeric as passed,
    sum(value) filter (where metric = 'freshness_passed_raw')::numeric as passed_raw,
    coalesce(sum(value) filter (where metric = 'freshness_checks_in_limit'), 0)::numeric as counted,
    sum(value) filter (where metric = 'freshness_healthy_passed')::numeric as healthy_passed
  from usage_daily_stats, period
  where day >= first_day
), pauses as (
  -- Pauses of the same kind that overlap become one.
  select kind, unnest(range_agg(
    tstzrange(greatest(started_at, first_moment), least(ended_at, now())))) as part
  from sync_pauses, period
  where started_at < now() and coalesce(ended_at, now()) > first_moment
  group by kind
), minutes as (
  select kind, extract(epoch from sum(upper(part) - lower(part))) / 60 as length
  from pauses
  group by kind
)
select
  checks::int as checks,
  round(100 * healthy_passed / nullif(counted, 0), 2) as main_percent,
  round(100 * (checks - counted) / nullif(checks, 0), 2) as left_out_percent,
  round(100 * passed / nullif(checks, 0), 2) as strict_percent,
  round(100 * passed_raw / nullif(checks, 0), 2) as raw_percent,
  coalesce((select round(length) from minutes where kind = 'worker_stop'), 0) as worker_stop_minutes,
  coalesce((select round(length) from minutes where kind = 'outage'), 0) as outage_minutes,
  coalesce((select round(length) from minutes where kind = 'outage_partial'), 0) as outage_partial_minutes,
  coalesce((select round(length) from minutes where kind = 'rate_limit'), 0) as rate_limit_minutes
from totals;
```

## On-demand refresh speed

**Question:** how long does a refresh take that you start yourself? 95 of 100 took at most `p95_seconds`. **Target:** under 30 seconds. Only syncs that worked are counted.

There are two queries, because the record of a sync does not say whether you refreshed one app or all of them.

The first query has the longer period. It counts every sync that you started, also those of "Refresh all", and only the sync itself, without the time that it waited for its turn.

**Period:** the last 30 times 24 hours, so the time zone does not matter.

**Empty result:** `syncs` is 0 and `p95_seconds` is empty if you started no sync that worked.

```sql
select
  count(*)::int as syncs,
  round(
    percentile_cont(0.95) within group (order by (fields->>'duration_ms')::int)::numeric / 1000, 2
  ) as p95_seconds
from usage_events
where event = 'sync_completed'
  and fields->>'trigger' = 'manual'
  and occurred_at >= now() - interval '720 hours';
```

The second query is closer to what you notice. It counts only refreshes of one app, from your click to the end, with the wait.

**Period:** the last 14 times 24 hours, because DevBoard keeps these runs no longer. The time zone does not matter.

**Empty result:** `refreshes` is 0 and `p95_seconds` is empty if you refreshed no single app, or no such refresh worked.

```sql
select
  count(*)::int as refreshes,
  round(
    percentile_cont(0.95) within group (order by extract(epoch from finished_at - started_at))::numeric, 2
  ) as p95_seconds
from sync_runs
where trigger = 'manual'
  and scope = 'app'
  and status = 'completed'
  and succeeded = 1
  and finished_at >= now() - interval '336 hours';
```

## Maintainer responsiveness

**Question:** how long do other people wait for your first answer to an issue or a pull request? Half of them waited at most `median_hours`. **Target:** under 48 hours, and falling: compare it with `median_hours_before`.

It counts the visible apps, and leaves out what you or a bot opened and what you have not answered yet. The wait begins when the issue or pull request was opened, or when a pull request was marked as ready if that was before your answer.

**Period:** answers of the last 30 times 24 hours, and in the columns that end in `_before` the 30 times 24 hours before that. The time of your answer decides, not the day when the issue was opened. The time zone does not matter.

**Empty result:** `answered` is 0 and the median is empty if you answered nothing in that time. A person who still waits is not in this number.

```sql
with answers as (
  select
    first_owner_response_at >= now() - interval '720 hours' as is_recent,
    extract(epoch from first_owner_response_at - case
      when ready_at <= first_owner_response_at then ready_at
      else opened_at
    end) / 3600 as hours
  from activity_items
  join apps on apps.id = activity_items.app_id
  left join github_users on github_users.github_user_id = activity_items.author_id
  where apps.visibility = 'visible'
    and first_owner_response_at >= now() - interval '1440 hours'
    -- The author is empty if the account was deleted. That was another person.
    and not coalesce(
      github_users.is_bot or author_id = (select github_user_id from owner_profile), false)
)
select
  count(*) filter (where is_recent)::int as answered,
  round((percentile_cont(0.5) within group (order by hours)
    filter (where is_recent))::numeric, 1) as median_hours,
  count(*) filter (where not is_recent)::int as answered_before,
  round((percentile_cont(0.5) within group (order by hours)
    filter (where not is_recent))::numeric, 1) as median_hours_before
from answers;
```

## Habit

**Question:** do you use DevBoard every week? **Target:** at least 1 day in each of 4 weeks in a row. A stretch target is 5 days a week.

**What this can't tell exactly:** DevBoard records when you sign in, not each visit, and one sign-in lasts up to 30 days. So `sign_in_days` can be 0 for weeks although you use DevBoard every day. `days_with_any_action` also counts days on which you opened the overview or an item of the inbox. It is closer to real use, but it still misses a day on which you did neither.

**Period:** this week and the 4 weeks before, from Monday to Sunday in UTC. This week isn't over yet.

**Empty result:** there are always 5 rows. A 0 means that nothing was recorded in that week.

```sql
with weeks as (
  select date_trunc('week', now() at time zone 'UTC')::date - 7 * number as week_start
  from generate_series(0, 4) as number
), actions as (
  select event, (occurred_at at time zone 'UTC')::date as day
  from usage_events
  where event in ('session_started', 'overview_viewed', 'inbox_item_opened')
)
select
  week_start,
  count(distinct day) filter (where event = 'session_started')::int as sign_in_days,
  count(distinct day)::int as days_with_any_action
from weeks
left join actions on day between week_start and week_start + 6
group by week_start
order by week_start desc;
```

## Rate-limit health

**Question:** does DevBoard stay within half of what GitHub allows it in an hour? `peak_percent` is the largest share of an hourly limit that was used up at any time, and `secondary_hits` says how often GitHub asked DevBoard to slow down. **Target:** 50% or less, and 0 hits.

DevBoard looks at the limit about once a minute, so a short peak in between can be missing.

**Period:** today and the 29 days before, in UTC.

**Empty result:** `peak_percent` is empty if nothing was measured. A day on which nothing was measured counts as 0 once its totals are made, so 0.00 can also mean that the worker did not run.

```sql
with period as (
  select (now() at time zone 'UTC')::date - 29 as first_day
), shares as (
  -- The totals of finished days. The single samples are deleted after 14 days.
  select value as share
  from usage_daily_stats, period
  where metric = 'budget_share_peak' and day >= first_day
  union all
  select 1 - (fields->>'remaining')::float / nullif((fields->>'limit')::float, 0)
  from usage_events, period
  where event = 'rate_limit_sampled' and (occurred_at at time zone 'UTC')::date >= first_day
)
select
  round(100 * max(share)::numeric, 2) as peak_percent,
  (
    select count(*)::int
    from usage_events, period
    where event = 'rate_limit_hit'
      and fields->>'kind' = 'secondary'
      and (occurred_at at time zone 'UTC')::date >= first_day
  ) as secondary_hits
from shares;
```

## Sync reliability

**Question:** how many syncs fail? **Target:** under 2% in each week. It counts the syncs of every kind: on schedule, by you, after a message from GitHub, and during an import. A sync that DevBoard put off because of a pause is not a failure.

**Period:** this week and the 4 weeks before, from Monday to Sunday in UTC. This week isn't over yet.

**Empty result:** there are always 5 rows. `syncs` is 0 and `failed_percent` is empty for a week without a sync.

```sql
with weeks as (
  select date_trunc('week', now() at time zone 'UTC')::date - 7 * number as week_start
  from generate_series(0, 4) as number
), finished_days as (
  -- These days have totals. Their single records are deleted after 14 days, so only the totals count.
  select day from usage_daily_stats where metric = 'totals_done'
), syncs as (
  select day, value, metric like 'sync_failed_%' as is_failed
  from usage_daily_stats
  where metric like 'sync_%' and day in (select day from finished_days)
  union all
  select (occurred_at at time zone 'UTC')::date, 1, event = 'sync_failed'
  from usage_events
  where event in ('sync_completed', 'sync_failed')
    and (occurred_at at time zone 'UTC')::date not in (select day from finished_days)
)
select
  week_start,
  coalesce(sum(value), 0)::int as syncs,
  coalesce(sum(value) filter (where is_failed), 0)::int as failed,
  round((100 * coalesce(sum(value) filter (where is_failed), 0) / nullif(sum(value), 0))::numeric, 2)
    as failed_percent
from weeks
left join syncs on day between week_start and week_start + 6
group by week_start
order by week_start desc;
```
