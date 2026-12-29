# Architecture — DevBoard

| Field | Value |
|---|---|
| Owner (architect) | Architecture stage, BMAD architect role (autopilot). The DevBoard maintainer owns it after approval |
| Status | In review |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user with the answer "ok": M, R, S, T, U and V (`openspec/changes/open-questions-2026-12-29`). Then accepted with the answer "yes": the added protections of the parse process (§10) (`openspec/changes/open-questions-2026-12-29`). Then accepted with the answer "yes, keep it": the guard of the clean-up (§6) (the same proposal) |
| Inputs | `docs/product/prd.md`, `docs/design/ux-spec.md`, `docs/design/design-system.md`, `docs/design/accessibility.md`, `design/tokens.json` |
| ADRs | `docs/architecture/adr/` (0001 to 0008) |
| Related | `docs/architecture/threat-model.md` |

## 1. Context & drivers
DevBoard shows one maker every app they have on GitHub. A background worker copies GitHub data into PostgreSQL, and the web app reads only from PostgreSQL. No page waits for GitHub.

- **Key requirements:**
  - FR-1, FR-2 (owner only, read-only GitHub access)
  - FR-4, FR-28 (hide, purge, delete everything)
  - FR-8 (attention score)
  - FR-12 to FR-15 (repository content)
  - FR-23 to FR-27 (sync, webhooks, budget)
  - NFR-2, NFR-3, NFR-5 to NFR-9
- **Constraints:** one maintainer; MIT licence; self-hosted with one command; no paid service for development; GitHub rate limits; the approved design system; hosting chosen by the user at the deployment gate.
- **Quality attributes ranked:** 1. security and privacy, 2. data trust (freshness and integrity), 3. performance, 4. availability on cached data, 5. operability for one person, 6. accessibility, 7. maintainability.

The ranking is this stage's reading of the PRD. Accessibility is a fixed requirement (WCAG 2.2 AA), so its rank does not make it optional.

### Ranked attributes to decisions

| Rank | Attribute | Decision | Where |
|---|---|---|---|
| 1 | Security and privacy | Private GitHub App with read permissions. App key only in the worker. No GitHub token in the database. Sanitised content behind a nonce CSP. Hard deletes | ADR-0002, 0003, 0006, 0007 |
| 2 | Data trust | Change probes, a daily full pass, one transaction per app, visible freshness | ADR-0005, 0007 |
| 3 | Performance | Server Components read PostgreSQL. Markdown is rendered at sync time. Long lists are virtualised | ADR-0001, 0006, §8 |
| 4 | Availability | `web` runs without `worker` and without GitHub | ADR-0004, 0008 |
| 5 | Operability | One image, one datastore, one Compose file, configuration by environment | ADR-0001, 0008 |
| 6 | Accessibility | Radix-based components, focus-safe virtualisation, axe in CI | §8 |
| 7 | Maintainability | Feature folders with enforced layers, contract-first API, 80% diff coverage | §5, §7 |

### NFRs to decisions

| NFR | Decision | Verified by |
|---|---|---|
| NFR-1 Web vitals, bundles | Server Components, route code-splitting, Recharts loaded only on charts, only Inter preloaded, `size-limit` in CI | Lighthouse CI, size-limit |
| NFR-2 Data and API speed | One aggregate query for the overview, partial indexes, page limits, virtualised lists above 100 rows. "Delete all data" is one transaction (ADR-0007) | k6 with 200 apps, query-count tests, a delete-all that fails halfway |
| NFR-3 Sync speed and budget | Probes, GraphQL batches, blob cache by object ID, fixed sync slots, request gateway with an even release and a guaranteed share for scheduled sync (ADR-0005). 15 minutes hold in normal running. After a worker stop or a pause forced by GitHub, the age minus the stop stays within 15 minutes | Import, soak, stop and no-`304` pacing tests with a fake GitHub |
| NFR-4 Accessibility | Design-system components, focus rules in §8, table alternative for charts | axe in Playwright, manual QA |
| NFR-5 ASVS Level 2 | Threat model with SR-1 to SR-21, mapped to ASVS 5.0.0 chapters | `threat-model.md` §4 |
| NFR-6 Credentials and sessions | Sealed App key in the worker, tokens in memory only, hashed opaque sessions, Fetch Metadata CSRF check, rate limits (ADR-0002, 0003) | SR-1 to SR-8, SR-19 |
| NFR-7 Untrusted content | Sanitise last, strict schemas, 1 MB limit, CSP, fixed outbound hosts (ADR-0006) | SR-9 to SR-13 |
| NFR-8 Privacy | No issue bodies, no stargazer identities requested or stored, no telemetry, purge and revoke by cascade (ADR-0007), no path or query in any log (§8) | SR-8, SR-15, network capture |
| NFR-9 Availability | Separate processes, cached reads, stale banner, per-app failure state (ADR-0004, 0008) | Outage test with GitHub blocked: cached pages work, and the banner appears once data is over 30 minutes old |
| NFR-10 Integrity | Upserts by GitHub ID, delivery-ID deduplication, `sync_generation` guard, up and down migrations (ADR-0007) | Repeat-sync and restart tests |
| NFR-11 Localization | next-intl with one `en` catalogue, UTF-8 throughout, dates in British English (`en-GB`), in the browser's time zone | Unit tests with Vietnamese text |
| NFR-12 Compatibility | Playwright on Chromium, Firefox and WebKit, 320 to 1440 px | E2E matrix |
| NFR-13 Operability | Compose file, validated environment, health endpoints, JSON logs, worker metrics (ADR-0008) | Clean-machine start test over local HTTPS (§9) |
| NFR-14 Maintainability | Rules in §5, pinned Actions, dependency audit | CI |

### Every FR has a home

| FR | Feature module | Main data | Entry point |
|---|---|---|---|
| FR-1 | `auth` | `owner_profile`, `sessions` | `/auth/github/start`, `/auth/github/callback` |
| FR-2 | `onboarding` | `github_connection` | `/v1/github-connection` |
| FR-3 | `onboarding`, `sync` | `granted_repositories`, `sync_runs` | `/v1/import-preview`, `/v1/imports` |
| FR-4 | `portfolio` | `apps`, `excluded_repositories` | `/v1/apps/{appId}`, `/purge`, `/v1/excluded-repositories` |
| FR-5 | `portfolio` | `apps`, `releases`, `activity_items` | Page `/`, `/v1/apps` |
| FR-6 | `portfolio/domain/derive-status` | `apps`, `releases`, `repo_documents` | Same as FR-5 |
| FR-7 | `repo-content` | `repo_documents`, `apps.config_status`, `apps.config_links` | `app-sync` |
| FR-8, FR-9 | `portfolio/domain/attention-score` | `activity_items`, `apps` | `/v1/apps`, `/v1/apps/{appId}/attention` |
| FR-10 | `portfolio/ui` | The loaded app list | In the browser |
| FR-11 | `app-detail` | `apps`, `packages` | Page `/apps/{owner}/{repo}` |
| FR-12 | `repo-content` | `repo_documents`, `milestones` | Overview tab |
| FR-13, FR-14 | `repo-content` | `repo_documents` | Overview tab |
| FR-15 | `app-detail` | `releases` | Releases tab |
| FR-16 | `packages` | `packages` | `app-enrich` |
| FR-17 | `app-detail` | `activity_items`, `app_contributors`, `github_users` | Community tab |
| FR-18 | `trends` | `star_history_days`, `star_backfills`, `metric_snapshots`. Source: GitHub's star-history endpoint, chosen by the user on 2026-12-23 (Q-1 in §10). The PRD text now says the same; the user's review of its exact wording is pending | Trends tab |
| FR-19, FR-20 | `inbox` | `activity_items` | `/inbox`, `/v1/inbox-items` |
| FR-21 | `inbox` | `inbox_dismissals` | `/v1/inbox-items/{itemId}/dismissal` |
| FR-22 | `inbox/domain/response-time` | `activity_items` | Inbox page, Community tab |
| FR-23 | `sync` | `apps.next_sync_at`, `apps.sync_slot`, `http_validators` | `schedule-tick`, `app-sync-scheduled` |
| FR-24 | `sync` | `sync_runs`, `sync_run_items` | `/v1/sync-runs` |
| FR-25 | `sync` | `webhook_deliveries` | `/api/webhooks/github` |
| FR-26 | `sync/domain/freshness` | `apps` | `/v1/sync-status` |
| FR-27 | `sync`, `platform/github` | `rate_limit_state` | `/v1/rate-limits` |
| FR-28 | `auth`, `settings` | All tables | `/v1/session`, `/v1/sessions`, `/v1/instance/deletion` |
| FR-29 | `settings/ui` | Browser cookie | Server-rendered theme class |
| FR-30 | `usage` | `usage_events`, `usage_daily_stats` | Server events, `/v1/usage-events` |

## 2. System context (C4 level 1)
```mermaid
flowchart LR
  owner([Owner: Maya]) -->|HTTPS| app[DevBoard]
  app -->|read-only REST and GraphQL| gh[[GitHub API]]
  gh -->|signed webhooks, optional| app
  owner -->|OAuth consent| ghweb[[github.com]]
  app -->|OAuth code exchange| ghweb
  app -->|package versions| reg[[npm registry, PyPI]]
  owner -.->|browser loads avatars| av[[avatars.githubusercontent.com]]
```

## 3. Containers (C4 level 2)
```mermaid
flowchart LR
  B([Browser]) --> P[proxy: TLS]
  GH[[GitHub webhooks]] --> P
  P --> W[web: Next.js]
  W --> D[(PostgreSQL 18)]
  K[worker: jobs] --> D
  K --> GA[[GitHub API]]
  K --> R[[npm, PyPI]]
  W -->|sign-in only| GA
  W -->|sign-in only| GO[[github.com OAuth]]
  M[migrate: one-shot] --> D
```

| Container | Technology | Responsibility | Data owned |
|---|---|---|---|
| `proxy` | Caddy, replaceable | TLS, request size limit. Access log off | Certificates |
| `web` | Next.js 16, React 19, Node 24 | Pages, REST API, sign-in, webhook intake. Queues jobs | — |
| `worker` | Node 24, pg-boss 12 | All GitHub App and registry calls, parsing, sanitising, scheduling, retention | GitHub tokens, in memory only |
| `migrate` | drizzle-kit, pg-boss CLI | Schema changes with the owner role | — |
| `db` | PostgreSQL 18 | Application data and the job queue | All stored data |

**How a page is served:** `proxy.ts` adds the nonce and headers. The page calls `requireOwner()`, then a use case, then a repository. Nothing leaves the host.

**How data arrives:** a tick queues `app-sync-scheduled`; a webhook or button queues `app-sync`. The worker probes GitHub, fetches what changed, parses and sanitises it, and stores it in one transaction.

## 4. Tech stack decisions
| Concern | Choice | Alternatives considered | ADR |
|---|---|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript 6.0, Tailwind 4, shadcn/ui, Inter | React Router 7, Vite SPA with Fastify | ADR-0001 |
| Backend | Next.js route handlers and a Node worker in one repository | Separate API service | ADR-0001, 0004 |
| Data | PostgreSQL 18, Drizzle ORM | SQLite, PostgreSQL 19, Prisma | ADR-0001 |
| Jobs | pg-boss 12 | BullMQ with Redis, Graphile Worker, in-process timers | ADR-0004 |
| Auth | GitHub sign-in through the App, `oauth4webapi`, opaque sessions | Better Auth, Auth.js, `arctic`, stateless cookies | ADR-0003 |
| GitHub access | Private GitHub App, installation tokens | OAuth App, personal access token | ADR-0002 |
| Sync | REST probes, GraphQL batches, webhooks as an accelerator | REST only, GraphQL only, webhooks only | ADR-0005 |
| Content safety | unified, rehype-sanitize, nonce CSP | Browser rendering, GitHub `body_html` | ADR-0006 |
| Hosting/CI | Docker Compose reference, GitHub Actions. Hosting target open | Serverless, Kubernetes | ADR-0008 |
| Design tokens pipeline | `design/tokens.json` to `app/theme.css` with Style Dictionary 5 | Hand-written CSS variables | ADR-0001, §8 |

## 5. Code structure
Paths follow the approved design, which places `theme.css` in `app/` and custom components in `components/devboard/`.

```text
app/                          routes only: pages, layouts, route handlers
  (public)/sign-in, access-denied
  (owner)/                    overview, apps/[owner]/[repo]/…, inbox, settings, onboarding
  auth/github/…               start, callback
  api/v1/…                    REST handlers
  api/webhooks/github/
  theme.css                   generated by `pnpm tokens:build`, git-ignored
components/ui/                shadcn/ui, adapted to the design system
components/devboard/          the 17 compositions from design-system.md §7
features/<feature>/
  domain/                     pure functions and types; the current time is a parameter
  application/                use cases and ports
  infrastructure/             Drizzle repositories, adapters
  ui/                         feature components
platform/                     config, db, github, http, jobs, logging, markdown, seal
worker/                       entry point, queue registration
db/migrations/                <n>_<name>/up.sql and down.sql
messages/en.json              all UI strings
proxy.ts                      nonce and headers
tools/fake-github/            local and CI stand-in for GitHub
```

Features: `auth`, `onboarding`, `portfolio`, `app-detail`, `repo-content`, `packages`, `trends`, `inbox`, `sync`, `settings`, `usage`.

Rules, enforced by `eslint-plugin-boundaries`:

- `ui → application → domain`. `infrastructure` implements ports from `application`. `domain` imports nothing from React, Next.js, Drizzle or `platform`.
- A feature uses another feature only through its `application/index.ts`.
- `app/` and `worker/` connect adapters to use cases.
- Only `platform/config` reads `process.env`. Only `platform/http` and `platform/github` call `fetch` on the server.
- Server modules import `server-only`, so a client import fails the build.

## 6. Data model
```mermaid
erDiagram
  apps ||--o{ releases : has
  apps ||--o{ milestones : has
  apps ||--o{ repo_documents : has
  apps ||--o{ packages : has
  apps ||--o{ activity_items : has
  apps ||--o{ app_contributors : has
  apps ||--o{ metric_snapshots : has
  apps ||--o{ star_history_days : has
  apps ||--o| star_backfills : has
  apps ||--o{ http_validators : has
  apps ||--o{ sync_run_items : has
  apps |o--o{ usage_events : "set null"
  sync_runs ||--o{ sync_run_items : contains
  activity_items ||--o| inbox_dismissals : has
  github_users ||--o{ activity_items : authored
  github_users ||--o{ app_contributors : is
```

Every child of `apps` uses `ON DELETE CASCADE`, except `usage_events`, which is set to null.

| Entity | Key fields | Indexes and notes |
|---|---|---|
| `instance_state` | `status` (unconfigured, onboarding, active), `data_generation`, `last_deletion_id` (UUIDv7, ADR-0007), `next_slot_number`, `sync_interval_minutes`, `include_forks`, `include_archived` | One row. Also the lock that orders deletes and inserts (ADR-0007). The first sign-in sets the status `onboarding`, the first import `active`, and "Delete all data" `unconfigured` |
| `owner_profile` | `github_user_id`, `login`, `display_name`, `avatar_url` | One row |
| `sessions` | `token_hash`, `created_at`, `last_seen_at`, `absolute_expires_at` | Unique `token_hash` |
| `github_connection` | `installation_id`, `account_id`, `repository_selection`, `permissions`, `status` | One row. No token |
| `granted_repositories` | `github_repo_id`, `full_name`, `is_private`, `is_fork`, `is_archived` | For the import preview. Never holds a purged repository |
| `excluded_repositories` | `github_repo_id` | One column only (FR-4, A-UX10) |
| `apps` | `id` (UUID), `github_repo_id`, `owner_login`, `name`, `is_private`, `is_archived`, description, `homepage_url`, topics, licence, counts (stars, forks, open issues, `contributors`, `commits`; empty until they are read), last commit, `config_status`, `config_links`, `visibility`, `hidden_at`, `sync_generation`, `last_synced_at` (start time of the stored sync; also the limit for reading issues and pull requests, ADR-0005), `last_attempt_at` (start of the last attempt, successful or not; a sync that found no room in the budget is no attempt; the order of the tick), `last_full_sync_at` (start time of the last daily full pass), `next_sync_at`, `sync_slot`, `consecutive_failures`, `last_error_code` | Unique `github_repo_id`. Unique `(owner_login, name)`, case-insensitive. `(visibility, next_sync_at)` |
| `repo_documents` | `app_id`, `path`, `blob_sha`, `byte_size`, `source`, `html`, `parsed`, `renderer_version`, `warning_code` | Unique `(app_id, path)` |
| `milestones` | `app_id`, `number`, `title`, `progress`, `due_on`, `url` | Open milestones only |
| `releases` | `app_id`, `github_release_id`, `tag`, `published_at`, `is_prerelease`, `notes_source`, `notes_html`, `renderer_version`, `warning_code`, `url` | `(app_id, published_at DESC)`. Newest 10 kept. `renderer_version` and `warning_code` may be empty and have the types and the check of `repo_documents`. Codes: `too_large`, `too_slow`, `failed` |
| `packages` | `app_id`, `registry`, `name`, `latest_version`, `lookup_status`, `checked_at` | Unique `(app_id, registry, name)` |
| `github_users` | `github_user_id`, `login`, `display_name`, `avatar_url`, `is_bot` | Rows without references are deleted |
| `app_contributors` | `app_id`, `github_user_id`, `commits`, `rank` | Top 10. `(github_user_id)` |
| `activity_items` | `app_id`, `kind`, `number`, `title`, `author_id`, `state`, `is_draft`, `opened_at`, `ready_at`, `closed_at`, `merged_at`, `first_owner_response_at`, `last_activity_at`, `is_first_time`, `url` | Unique `(app_id, kind, number)`. `(author_id)`, for the clean-up of `github_users`. Partial index on waiting items. `(app_id, kind, last_activity_at DESC)`. No body is stored |
| `inbox_dismissals` | `item_id`, `dismissed_at`, `activity_marker` | Hidden while `last_activity_at <= activity_marker` |
| `metric_snapshots` | `app_id`, `day`, stars, forks, open issues, contributors | Primary key `(app_id, day)`, UTC days. The first row is written at import |
| `star_history_days` | `app_id`, `day`, `new_stars` | Primary key `(app_id, day)`. Only days with stars, and only days before the first snapshot. `day` is GitHub's calendar day, which may not be UTC. No user data |
| `star_backfills` | `app_id`, `status` (pending, running, complete, failed), `next_page`, `total_at_start`, `history_total`, `compared_total`, `compared_at`, `error_code` | Resumable by page. The chart shows "Partial history" until `status` is complete |
| `http_validators` | `app_id`, `resource`, `etag`, `last_modified` | Primary key `(app_id, resource)`. `resource` is a fixed name such as `issues`, not a URL. It accepts only short names of small letters, and the code that writes them keeps the list |
| `sync_runs`, `sync_run_items` | Trigger (`scheduled`, `manual`, `webhook`, `import`), scope (`all`, `app`), status, counts; per app: status, `error_code`, duration | `(status, started_at)`; on items `(app_id)` and `(run_id)`. `sync_run_items.app_id` is never empty, because an import creates its apps when it starts, and the items are deleted with their app |
| `rate_limit_state` | `resource` (rest, graphql), `limit`, `used`, `reset_at`, `blocked_until`, `scheduled_tokens`, `star_tokens`, `refilled_at` | Two rows. The token columns release the budget evenly (ADR-0005) |
| `worker_state` | `started_at`, `seen_at` | One row, written every 10 seconds while the status is not unconfigured (ADR-0004) |
| `sync_pauses` | `kind` (worker_stop, outage, outage_partial, rate_limit), `started_at`, `ended_at` | `(started_at)`. `ended_at` is empty while the pause lasts. `outage_partial`: a test failed while `GET /rate_limit` answered. A row can change from `outage` to `outage_partial`, never back. Both are left out of the 15 minutes |
| `webhook_deliveries` | `delivery_id`, `event`, `received_at`, `outcome` | Primary key `delivery_id`. No payload. `outcome` accepts only short names of small letters, and the code that writes them keeps the list |
| `usage_events` | `event`, `occurred_at`, `app_id`, `fields` | `(event, occurred_at)`, `(app_id)` |
| `usage_daily_stats` | `day`, `metric`, `value` | Primary key `(day, metric)`. Daily totals of the high-volume events. No app ID |

### Definitions the specification must reuse
- **Community item:** an issue or PR whose author is neither the owner nor a bot.
- **Waiting item:** an open community item, not a draft, with no `first_owner_response_at`. It waits since `opened_at`, or since `ready_at` for a PR that left draft.
- **Owner response:** the first issue comment, review comment or review by the owner after the item was opened.
- **Published release:** any release that is not a draft, including pre-releases (assumption A-AR3).
- **Links to GitHub:** the `url` of a release, a milestone, an issue or a pull request always leads to `https://github.com`. If GitHub gives a link that does not, DevBoard builds the address itself: `/{owner}/{name}/` and then `releases/tag/{tag}`, `milestone/{number}`, `issues/{number}` or `pull/{number}`, with the tag encoded.
- **Sync error state** (FR-8, FR-26): 3 consecutive failures, or at once for an access error, or a partial outage of GitHub (`outage_partial`) that has lasted 30 minutes. An access error is only a `404` for the repository itself. Every other answer, also a `403` or another repository that now has the name of the app, needs 3 failures in a row. In the case of the partial outage every visible app shows "Sync failed" with the reason that GitHub isn't responding, and gets the 4 points for a sync error in its attention score; the pause and the tests of ADR-0005 go on. An app that was never synced is in this state only while the pause lasts. In a partial outage the test requests fail while `GET /rate_limit` answers. A failed manual refresh also reports its own result immediately.
- **Active run:** the API shows only runs that the owner started: `import` is `import`, `manual` with `all` is `refresh_all`, `manual` with `app` is `refresh_app`. Runs with the trigger `scheduled` or `webhook` are never the active run.
- **Response time** (FR-22): the median over items whose first owner response falls inside the window.
- **Star series** (FR-18): the running sum of `star_history_days` up to the day before the first snapshot, then the daily snapshots. The numbers are never scaled to fit. If GitHub's history adds up to a different total than GitHub's current star count, read at the same moment, the chart says so (ADR-0005, "Total check").
- Status, attention score and freshness depend on the current time, so they are computed on read by `domain` functions and never stored.

### Classification, encryption and retention

| Data | Classification (public/internal/personal/sensitive) | Storage | Encryption | Retention |
|---|---|---|---|---|
| App private key | sensitive | Sealed file, worker only | AES-256-GCM, key held separately | Until rotated |
| Installation and user tokens | sensitive | Memory only | TLS in transit | 1 hour at most; user token for seconds |
| Client secret, webhook secret, `APP_ENCRYPTION_KEY` | sensitive | Environment or secret files | Host secret store or disk encryption | Until rotated |
| Sessions | sensitive | `sessions`, SHA-256 hash only | Disk encryption + TLS | 7 days idle, 30 days absolute |
| Owner profile | personal | `owner_profile` | Disk encryption + TLS | Until "Delete all data" |
| Contributor login, name, avatar URL, issue titles | personal | `github_users`, `activity_items` | Disk encryption + TLS | While an open item, a top-10 place or the 90-day window needs it |
| Granted but not imported repositories: name, private, fork and archive flags | sensitive if private, otherwise public | `granted_repositories` | Disk encryption + TLS | Until access is revoked, the repository is purged, or delete all. Refreshed at every reconcile |
| Private repository metadata and files | sensitive | `apps`, `repo_documents`, `releases` | Disk encryption + TLS | Until purge, revoke or delete all |
| Public repository metadata and files | public | Same tables | Disk encryption + TLS | Same |
| Closed issues and PRs | personal | `activity_items` | Disk encryption + TLS | 100 days after last activity, unless among the app's 10 most recent |
| Metric and star history | internal | `metric_snapshots`, `star_history_days` | Disk encryption + TLS | Life of the app |
| Usage events, low volume, including manual refreshes | internal | `usage_events` | Disk encryption + TLS | 13 months |
| Usage events, high volume: `sync_completed` and `sync_failed` not started by hand, `rate_limit_sampled` | internal | `usage_events`, then daily totals in `usage_daily_stats` | Disk encryption + TLS | Raw 14 days, totals 13 months |
| Sync runs and their items | internal | Their tables | Disk encryption + TLS | 14 days |
| Jobs: internal IDs and error codes only | internal | `pgboss.job` and its partitions; the other `pgboss` tables hold settings and counters | Disk encryption + TLS | 1 day after they finish, or 1 day waiting, by a clean-up of pg-boss that runs every hour while the worker runs, so about 25 hours at most. Deleted by "Delete all data" |
| Sync pauses and worker heartbeat | internal | `sync_pauses`, `worker_state` | Disk encryption + TLS | Pauses 13 months; the heartbeat is one row |
| Webhook deliveries | internal | Their table | Disk encryption + TLS | 30 days |
| Logs of every container | internal. No repository name, login, path, query or search text (§8) | Container logs | Host disk encryption | 14 days at most. Compose rotates by size; the host sets the age limit (SR-16) |
| Backups | sensitive | Off-host location chosen by the operator | `age`, plus TLS in transit | 14 days |

**Where a name could persist.** A purge must remove the repository's name everywhere except backups. This table lists every place that keeps data, and SR-15 tests it.

| Place | What could hold a name | Rule |
|---|---|---|
| Application tables | Rows of the app | `ON DELETE CASCADE`. `usage_events.app_id` becomes null. Unused `github_users` go in a separate step (ADR-0007) |
| `granted_repositories`, `excluded_repositories` | Full name; repository ID | Row deleted in the purge transaction; only the ID is kept |
| `sync_runs`, `sync_run_items`, `star_backfills`, `apps.last_error_code`, `packages.lookup_status` | Error texts | A code from a fixed list, enforced by a check constraint. No message column exists |
| `usage_events.fields` | Reason, item or app details | Strict schema per event: numbers, fixed codes, internal IDs |
| `webhook_deliveries` | Payload with names | Delivery ID, event name, time, outcome code. The payload is never stored |
| `http_validators`, `rate_limit_state`, `usage_daily_stats`, `sync_pauses`, `worker_state` | URLs, names | Fixed names, times and numbers only |
| `pgboss.job`: `data`, `singleton_key`, `output`, `source_output` | Payload, thrown errors, return values | `defineJob()` (ADR-0004): internal IDs and codes. No dead-letter queue |
| Other `pgboss` tables | Warnings, statistics, instance data, schedule data | Warnings, statistics and instance records are off. Schedules have no data. `queue.singletons_active` holds internal IDs |
| `pg_statistic` | Sample values of any column | `SET STATISTICS 0` on every column and index expression with text or an ID from GitHub or the owner, set when the table is created (ADR-0007) |
| Freed pages and write-ahead log of PostgreSQL | Old row versions | Not reachable with SQL. Reused by vacuum and checkpoints; no WAL archive. Encrypted disk |
| Logs of `web` and `worker` | Paths, errors, console output of libraries | Route templates, safe serialiser, console guard (§8) |
| Logs of `proxy`, `db`, `migrate`, `backup` | Paths, failed statements, error texts | No access log; no failed queries; exit codes only (ADR-0008) |
| Metric labels, `/healthz`, `/readyz` | Repository or route values | Labels only from fixed lists: status class, queue, trigger, resource. Health answers hold no names |
| Caches | Pages, API answers, GitHub answers | `no-store` on signed-in responses. No Next.js data, page or image cache is used. Worker memory is dropped with the app |
| Temporary files, core dumps | Files being parsed | Memory only (`tmpfs`); no core dumps (ADR-0008) |
| Backups | All of the tables | Encrypted, 14 days, re-purge after a restore (RR-1) |
| The owner's browser and GitHub itself | History, open tabs | Outside DevBoard |

**FR-30 metrics stay answerable.** Each night `maintenance` adds up every finished day that has no `totals_done` row, per trigger: completed and failed, and the peak budget share. Queries read raw events for the last 14 days and the totals before that. The p95 of manual refreshes uses the raw events, which are kept for 13 months.

**Guard of the clean-up.** If no usage event and no daily total exists for the 14 UTC days before today, `maintenance` adds up and deletes nothing, except expired sign-ins, which it still removes. This guards against a wrong clock, for one night only: if the clock is far ahead, the job stops on the first night but can delete old data on the second. The totals of each night count as records, so an idle instance whose worker runs goes on cleaning up. If the worker did not run for more than 14 days and nothing else was recorded, old data stays until DevBoard records something again.

**Freshness metric with its exclusions (G3).** Each tick makes one check and adds it to `usage_daily_stats` at once: `freshness_checks`, and `freshness_passed` if every visible app passes. An app passes if its age, minus the time covered by `sync_pauses` since its `last_synced_at`, is at most 15 minutes. That is the rule of FR-23. Overlapping pauses count once (`range_agg`), and an open one counts until now. `freshness_passed_raw` counts the same without the exclusion, so the effect of pauses stays visible. These three stay as the strict and the raw value. Two more are counted: `freshness_checks_in_limit` (checks with at most 10% of the apps failing or recovering, at least 1) and `freshness_healthy_passed` (those in which every healthy app passes). G3 is the second divided by the first. No check is made while the worker is stopped. A worker stop starts at the last heartbeat, so up to 10 seconds too much can be left out. The query was tried on PostgreSQL 18 with overlapping and open pauses. Delays caused only by DevBoard's own 50% budget are **not** left out, which is the stricter reading of "rate-limit exhaustion" in G3. The user confirmed this reading on 2026-12-23 (`openspec/changes/v1-scope-decisions` §2).

PostgreSQL has no built-in encryption of its data files, so encryption at rest comes from the host's encrypted disk or the provider's. The deployment stage must check it (SR-16).

## 7. API surface
- **Contract:** `specs/api/openapi.yaml` (OpenAPI 3.1), written in the specification stage before code. TypeScript types are generated from it, and contract tests check responses against it.
- **Base path:** `/api`. Paths below start with `/v1`.
- **Auth scheme:** the session cookie, plus the CSRF check for changes.
- **Format:** `{ "data": …, "meta": … }`. Errors are RFC 9457 `application/problem+json`. IDs are opaque strings, times are ISO 8601 UTC, fields are camelCase. `meta.serverTime` holds the database time of the answer.

| Method and path | Purpose | FR |
|---|---|---|
| `GET /v1/apps` | Visible or hidden apps: `visibility`, `limit` (default and max 200), `cursor` | FR-4, FR-5, FR-8 to FR-10 |
| `PATCH /v1/apps/{appId}` | Hide or unhide | FR-4 |
| `GET /v1/apps/{appId}/attention` | Score breakdown | FR-8 |
| `POST /v1/apps/{appId}/purge` | Purge a hidden app. `204` once the purge has committed, also if the later clean-up of unused people fails. `409` if it is visible, `404` if it is gone, `503` with `rolled_back` or `result_unknown` | FR-4 |
| `GET /v1/excluded-repositories` | Purged repository IDs: `cursor`, `limit` (default 50, max 100) | FR-4 |
| `DELETE /v1/excluded-repositories/{githubRepoId}` | Allow again and re-import. `202` | FR-4 |
| `GET /v1/inbox-items` | `app`, `type`, `first`, `dismissed`, `cursor`, `limit` (default 50, max 100) | FR-19, FR-20 |
| `PUT`, `DELETE /v1/inbox-items/{itemId}/dismissal` | Dismiss, restore | FR-21 |
| `GET /v1/sync-status` | Global freshness and active run, plus a page of per-app freshness: `cursor`, `limit` (default and max 200) | FR-26 |
| `POST /v1/sync-runs` | `{"scope":"all"}` or `{"scope":"app","appId":"…"}`. `202` with `Location` | FR-24 |
| `GET /v1/sync-runs/{runId}` | Progress and result | FR-3, FR-24 |
| `POST /v1/sync-runs/{runId}/retry` | Retry failed apps or resume an import | FR-3, FR-24 |
| `GET /v1/github-connection` | Installation state and permissions, and the connection error of the last sync, if there is one | FR-2 |
| `POST /v1/github-connection/checks` | Look for the installation again. `202` | FR-2 |
| `GET /v1/import-preview` | Counts for `includeForks`, `includeArchived` | FR-3 |
| `POST /v1/imports` | Start an import. `202` with `Location` | FR-3 |
| `GET`, `PATCH /v1/settings` | Sync interval: 5, 10 or 15 minutes | FR-23 |
| `GET /v1/rate-limits` | Both limits and the tighter one | FR-27 |
| `POST /v1/usage-events` | `overview_viewed`, `inbox_item_opened` only | FR-30 |
| `DELETE /v1/session` | Sign out | FR-28 |
| `DELETE /v1/sessions` | Sign out everywhere | FR-28 |
| `POST /v1/instance/deletion` | Delete all data; needs `confirmLogin` and a `deletionId` (UUIDv7) made by the browser. `204`, `422` if the ID is too old, or `503` as for a purge | FR-28 |
| `GET /v1/instance/deletion/{deletionId}` | `completed`, `running` or `not_completed`, which is given only when the deletion can no longer happen. **No session needed**, holds no other data | FR-28 |

Outside the versioned API:

| Path | Purpose |
|---|---|
| `GET /auth/github/start`, `GET /auth/github/callback` | Sign-in |
| `GET /github/setup` | Return from the App installation; goes to `/onboarding?step=connect` and ignores its parameters. Needs a session. Without one: `303` to `/sign-in` |
| `POST /api/webhooks/github` | Webhook intake |
| `GET /healthz`, `GET /readyz` | Liveness; readiness (database reachable, migrations current). GitHub is not part of readiness |

Behaviour that matters:

- **Overview list.** 200 apps fit in one page, so the browser holds the whole list and filters it within 100 ms (FR-10). Above 200 apps the client loads further pages with the cursor.
- **Repeated starts.** `POST /v1/sync-runs`, `POST /v1/imports` and `POST /v1/sync-runs/{runId}/retry` return the matching active run instead of starting a second one. A repeat has no extra effect, so no `Idempotency-Key` is needed.
- **Progress.** The client polls `GET /v1/sync-runs/{runId}` every 2 seconds while a run is active, and `/v1/sync-status` every 60 seconds otherwise.
- **Webhook intake.** Read at most 5 MB, verify `X-Hub-Signature-256` over the raw bytes in constant time, store the delivery ID and queue the job in one transaction, answer `202`. A bad signature gets `401`; a repeated ID gets `202` and does nothing; an event for a hidden or unknown app is ignored. Without a configured secret the route answers `404`. GitHub allows 10 seconds.
- **Lost answers.** After a timeout, a lost connection or `result_unknown`, the UI repeats a purge, and for "Delete all data" reads the deletion result (ADR-0007). It never reports success or failure without an answer.
- **True age (FR-23, FR-26).** An age is `meta.serverTime` minus `lastSyncedAt`, plus the time since the answer arrived. The browser's own clock is not used, because it may be wrong. The age keeps growing while the worker is stopped, and `/v1/sync-status` corrects it every 60 seconds and when the tab becomes visible.
- **Page data.** Server Components call use cases directly. The API exists for changes, polling and lists that update in place.

## 8. Cross-cutting concerns
- **AuthN/AuthZ:** GitHub sign-in, one role (owner), deny by default. `requireOwner()` in every page and handler is the enforcement point (ADR-0003). Because there is one owner, a valid session may read every record; IDs are still validated and unknown ones return `404`.
- **Error handling & logging:**
  - Use cases return typed domain errors. One mapper turns them into problem details and message keys. Users see an error reference, never a stack trace.
  - pino writes JSON to standard output with `requestId`, `jobId`, `appId` and GitHub's `x-github-request-id`. `X-Request-Id` is accepted only if it is a UUID, otherwise created, so it cannot carry text into the logs.
  - Logs use internal IDs, not repository names or logins. A redaction list covers `authorization`, `cookie`, `token`, `secret`, `key` and any value starting with `ghs_`, `ghu_` or `ghr_`.
  - **Request logs** hold only the method, the route template (such as `/apps/[owner]/[repo]`), status, duration and `requestId`. The path, query and referrer are never logged, because they contain repository names, search text and the OAuth `code` and `state`. This holds for `web`, `proxy` and any proxy the operator uses instead.
  - **Errors** can carry the same data: an Octokit error has the request URL, a Drizzle error the query parameters, and any message may quote a value. One serialiser therefore handles **every** error. It logs the class, a code from a fixed list or the SQLSTATE and constraint name, the HTTP status, the stack frames, and the digest of Next.js if it is a number of up to 10 digits. The digest is the reference on an error page. It never logs the message, the cause's message or other properties.
  - **Console guard.** Next.js prints uncaught page and route errors itself, message included. `instrumentation.ts` in `web`, and the entry point of `worker`, replace the `console` methods at start: errors go through the serialiser, and plain text is replaced by a fixed notice. Handlers for `uncaughtException` and `unhandledRejection` do the same. Tested with a production build of Next.js 16.5.3: a failing page, a failing route and a late rejection printed the marker name in 9 log lines without the guard and in none with it.
  - `proxy` has no access log, and its error log drops the request fields. PostgreSQL logs no failed queries (settings in ADR-0008).
  - **Log test** (SR-8, SR-15): search the logs of every container for marker names after a failed GitHub request, a failed query, an uncaught page error, a purge and "Delete all data".
  - Security events (SR-18): sign-in success and refusal, sign-out, bad webhook signature, CSRF refusal, rate-limit hit, purge, delete all.
- **Observability:**
  - *Metrics* on the worker (`/metrics`, port 9464, internal): `sync_duration_seconds`, `sync_failures_total`, `github_requests_total{status}`, `github_not_modified_ratio`, `github_budget_used_ratio`, `sync_age_seconds_max`, `job_queue_depth`. `/healthz` on the same port fails when no tick has finished for 3 minutes, and answers `standby` in a second worker (ADR-0004). `web` writes request duration and status to its logs. Successful health checks are logged at `debug`.
  - *Traces:* no tracing system in the MVP. Request, job and GitHub IDs in the logs link the steps.
  - *Dashboards:* the Sync center (S6) for the owner. `ops/` holds an example Prometheus alert file.
  - *A stopped worker* also stops its own metrics, so an alert on `sync_age_seconds_max` alone would stay silent. The operator sees it through an alert on the missing target (`up == 0`) and the container's health in `docker compose ps`. The UI needs no signal of its own: it shows the true age, and the neutral stale banner after 30 minutes, which is what FR-26 and NFR-9 ask. `/readyz` of `web` stays green, because cached pages still work.
  - *Alerts:* worker metrics missing for 5 minutes; oldest sync over 30 minutes for 10 minutes; failure rate over 10% in 1 hour; budget over 50%; `/readyz` failing for 5 minutes; a spike of `401`, `403` or `5xx`; no successful backup for 26 hours. Delivery of alerts depends on the host and is set up at deployment.
- **Configuration & secrets:** `platform/config` checks the environment with Zod at start and stops with the names of missing or invalid variables, never their values. `.env.example` lists every name, with safe example values for settings such as `APP_URL` and with no value for a secret. The setup scripts need `APP_URL` as well. This departs from `standards/security.md` §1, which asks for names only. The departure is **pending**: it needs the user's confirmation of clarification D, and then an entry in `specs/constitution.md` (Q-5). Every secret also accepts a `_FILE` form.

  | Variable | `web` | `worker` | Secret |
  |---|---|---|---|
  | `DEVBOARD_ENV` (`production`, `test`, `development`) | Yes | Yes | No |
  | `APP_URL`, `LOG_LEVEL` | Yes | Yes | No |
  | `DATABASE_URL` (runtime role) | Yes | Yes | Yes |
  | `DATABASE_MIGRATION_URL` (owner role) | `migrate` only | `migrate` only | Yes |
  | `OWNER_GITHUB_ID` | Yes | Yes | No |
  | `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID` | Yes | Yes | No |
  | `GITHUB_CLIENT_SECRET` | Yes | No | Yes |
  | `GITHUB_WEBHOOK_SECRET` (optional) | Yes | No | Yes |
  | `GITHUB_APP_KEY_SEALED_FILE` | No | Yes | Yes |
  | `APP_ENCRYPTION_KEY` | No | Yes | Yes |
  | `TRUSTED_PROXY_HOPS` | Yes | No | No |
  | `GITHUB_API_URL`, `GITHUB_WEB_URL`, `NPM_REGISTRY_URL`, `PYPI_URL` | Refused when `DEVBOARD_ENV` is `production` | Same | No |

- **What "production" means.** In all architecture documents it means `DEVBOARD_ENV=production`. That is also the value when the variable is missing, so a forgotten setting gives the strict rules. `NODE_ENV` only selects the kind of Next.js and React build and decides no security rule, except that a development build needs `'unsafe-eval'` (ADR-0006).

  | `DEVBOARD_ENV` | Used by | `APP_URL` | App key | Host overrides |
  |---|---|---|---|---|
  | `production` | The owner's instance, staging, clean-machine test | `https` only | Sealed only | Refused |
  | `test` | E2E and Lighthouse on a production build (`next build`) with the fake GitHub | `http` or `https`, loopback or `*.test` host only | Sealed or plain | Loopback and `*.test` hosts only |
  | `development` | `pnpm dev` | Same as `test` | Sealed or plain | Same as `test` |

  `test` and `development` refuse to start with any other `APP_URL` or override host, and `web` then listens on the loopback address only. In every environment `web` answers `421` to a request that reaches `proxy.ts` and whose `Host` is not the host of `APP_URL`; only `/healthz` and `/readyz` are exempt. Next.js answers some requests earlier, without data: paths with a double slash and full URLs (`308` to the same host), `TRACE` (an error), and `/_next/data/<build id>/…` without `.json` (`404`). The reference proxy refuses them for a foreign `Host`. A signed delivery to `/api/webhooks/github` does not pass `proxy.ts`, because Next.js would hold its body in memory. The route kit gives it the same `Host` check and the same headers. The `Host` check catches mistakes, not attackers, who can send any `Host`; the loopback address is what keeps a test server private.

- **i18n/l10n:** all strings in `messages/en.json`, `lang="en"`. The server sends ISO times. The browser formats them in British English (`en-GB`), in the browser's time zone, after hydration, and the first render shows a relative time from the server, so the layout does not move. Text is UTF-8 and is never cut by code units.
- **Theme (FR-29):** a cookie stores light, dark or system. The server sets the class for light and dark. For system, a small nonced script sets it before first paint. The names and values of the display cookies are in `ux-spec.md` ("Display settings").
- **Design tokens:** `pnpm tokens:build` runs Style Dictionary 5 with `design/tools/style-dictionary.config.mjs` and writes `app/theme.css`, which `app/globals.css` imports. It runs before `dev`, `build` and `test`. The config already prints DTCG object values as CSS, so no other transform is added. CI also runs `check_tokens.py` and `contrast.py`.
- **Rate limits on our endpoints**, per client IP address and held in memory (one `web` process):

  | Endpoint group | Limit |
  |---|---|
  | `/auth/*` | 10 per minute |
  | `POST /v1/sync-runs`, `/retry`, `/v1/imports`, `/checks` | 10 per minute |
  | `/purge`, `/v1/instance/deletion` | 5 per minute |
  | `GET /v1/instance/deletion/{deletionId}` | 20 per minute, and at most 2 waiting at once in total |
  | Other changes | 60 per minute |
  | Reads, also `/github/setup` | 300 per minute |
  | Pages, also when the browser loads one in advance | 300 per minute, with a counter of their own. Above it the visitor sees a general error page |
  | `/healthz`, `/readyz` | 300 per minute, with a counter of their own |
  | `/api/webhooks/github` | 600 per minute |

  - Clients without a trusted address share one counter. An IPv6 network of the size `/64` counts as one client. At most 5,000 clients are remembered in each group; when it is full, all new clients share one counter.
  - IPv4 and IPv6 have separate memories, so a flood over one cannot block clients of the other.
  - A `429` carries `Retry-After`.

  Request bodies are limited to 64 KB, except webhooks at 5 MB. Next.js holds at most 128 KB of any other body before the checks run. The body of a webhook must arrive within 10 seconds, and at most 8 are read at a time.

### Performance budgets
Expected load: 1 owner, up to 10 requests at once and 20 per second, 200 apps, 500 open items in a typical large repository and 20,000 activity rows in total. Sync events and sync run items add about 340,000 rows each at the default interval, and about 1 million each at 5 minutes, both over 14 days (200 apps, one sync at 80% of the interval).

| Budget | Target | Main means |
|---|---|---|
| LCP / FCP | < 2.5 s / < 1.5 s | Server-rendered first screen, no GitHub call |
| INP / TBT | < 200 ms / < 200 ms | Small client islands, virtualised lists |
| CLS | < 0.1 | Skeletons with final sizes, fixed avatar sizes |
| Lighthouse performance / accessibility | ≥ 90 / ≥ 95 | Lighthouse CI on `/`, app detail and `/inbox` |
| App screen JS / CSS, gzipped | < 300 KB / < 50 KB | Recharts and the command palette load on demand |
| Sign-in screen JS / CSS, gzipped | < 150 KB / < 30 KB | No data libraries |
| Overview, p75 | < 2 s with 50 apps | One aggregate query |
| Reads / writes, p95 | < 300 ms / < 500 ms with 200 apps | Indexes, no N+1, short retention of sync rows so that purge fits (ADR-0007). "Delete all data" is exempt, as the user decided on 2026-12-23 (A-AR8; wording review pending) |
| Search filter | < 100 ms with 200 apps | In-memory filter |
| Import of 100 repositories / refresh of one | < 2 min / < 30 s | ADR-0005 |
| Database pool | 10 connections `web`, 10 `worker`; one extra connection for the worker lock. pg-boss in `worker` has 4 more connections, with limits of 60 seconds. Its clean-up takes no lock on `instance_state` | — |
| Database time limits | 5 s for a statement in `web` and `worker`, lifted only for "Delete all data" (ADR-0007). 5 s to open a connection, 10 s for a transaction, and a loan from the pool ends after 35 s. `/readyz` gives up after 2 s. For the connections of pg-boss, PostgreSQL looks every 5 s during a statement whether the client is still there (`client_connection_check_interval`), so a statement of a dead worker ends before the next worker works. This does not cover a silent break of the network; there the limit of 60 seconds applies | A write of `worker` that waits longer for a deletion fails without a change. This does not count as a failure of the app |

### Virtualised lists and sticky headers
- TanStack Virtual renders only visible rows above 100 rows. Its `rangeExtractor` option adds the focused row and 5 rows on each side, so Tab always finds the next row.
- Rows are measured with `measureElement`, because Overview rows grow. Spacer rows keep native `table` layout instead of absolute positioning. `aria-rowcount` and `aria-rowindex` give the full size.
- shadcn's `Table` wraps the table in a `div` with `overflow-x-auto`, which stops a sticky header. `components/ui/table.tsx` gets a `container` prop, and S2 sets it to false.
- The CI focus test from `accessibility.md` §7 runs with more than 100 rows, so virtualisation is covered.

### Constraints handed to the specification stage
1. **Inbox skeleton size** (design gate finding 1). `InboxItem` is 56 px at least and grows: the reviewer measured 96 to 116 px at 1024 and 148 to 186 px at 320. The specification must give skeleton heights per layout, or CLS on `/inbox` can miss NFR-1.
2. **Absolute dates** (design gate finding 2). `FreshnessIndicator` has no absolute form, and the webhook "last delivery" text in S5 has no visible absolute date. The API returns ISO times for both (`lastSyncedAt`, `lastDeliveryAt`), so either fix is possible. The specification must choose one.
3. **FR-8 breakdown** is a popover opened by click, tap or Enter (A-UX13).
4. **Budget meter.** REST and GraphQL have separate limits. S5 and S6 show the one with the higher share, and the real limit, which is often above 5,000.
5. **Scope step.** GitHub controls which repositories are granted. The "All / Only selected" choice in S1 can only explain and link; it cannot change the grant.
6. **Private package text** (A-AR6). No lookup is made, so "Version unavailable — registry lookup failed" must not be used. `ux-spec.md` S3 now has its own text for private repositories: "Version not checked for private repositories", with no version or link.
7. **Personal account only** (A-AR1). Onboarding (S1) and the README must say that DevBoard reads repositories owned by the maker's personal account, not by an organisation.
8. **Star chart texts** (FR-18). "Partial history" now means that the backfill is still running or has failed. The chart also needs a short note for a history total that differs from the current star total (ADR-0005, "Total check"), and must say that days follow GitHub's calendar.
9. **S2 sync error.** "When the app's last sync failed" in S2 must use the sync error state of §6.
10. **Unknown result of a purge or "Delete all data"** (ADR-0007). `ux-spec.md` S5 has texts for success and for a rollback, but none for a lost answer. The specification must add them. Proposed: while checking, "Checking whether it finished…", with the dialog locked. For a deletion this can take 30 seconds or a little more. If it still cannot be confirmed, "We couldn't confirm whether the purge finished. Check your connection. [Check again]", and the same with "the deletion". The rollback texts may be used only for `rolled_back` or `not_completed`. A `404` for a repeated purge, and `completed`, show the normal success.
11. **"Access denied" page.** Its automated test uses the fake GitHub, because GitHub may refuse other accounts first (ADR-0003).

## 9. Environments & deployment
| Env | Purpose | URL | Deploy trigger | Data |
|---|---|---|---|---|
| local | Development | `http://localhost:3000` | `pnpm dev` | Seed data and `tools/fake-github`. No account or paid service needed |
| CI | Tests on each pull request, `DEVBOARD_ENV=test` | Internal | Pull request | Fixtures, throwaway PostgreSQL, `tools/fake-github` |
| staging | Check before release | Chosen at the deployment stage | Merge to `main` | Synthetic data and a separate test GitHub App |
| production | The owner's instance | Chosen by the user at the deployment gate | Manual approval | Real |

- **Local sign-in** goes through the fake GitHub, so the code has no login bypass. The override variables that make this work are refused in production.
- **Clean-machine start (NFR-13).** `.env.example` turns on the `proxy` profile and sets `APP_URL=https://localhost`. Caddy serves `localhost` with a certificate from its own local authority, so the strict `https` rule holds without a domain. The browser warns until the operator trusts Caddy's root certificate; the README explains how. The CI test runs `docker compose up` on a clean runner with `DEVBOARD_ENV=production` and throwaway credentials, trusts that root, and checks `/readyz` and the sign-in page. It does not sign in, because production has no fake GitHub. HSTS is not sent for `localhost` (ADR-0006).
- **Pipeline:** format, lint, typecheck, unit and integration tests, token checks, build, size-limit, E2E with axe, visual regression screenshots at 320, 768, 1024 and 1440 px in both themes (`design-system.md` §9), migration up/down/up, secret scan (gitleaks), dependency audit, image build and image scan. Actions are pinned to commit SHAs with read-only permissions by default.
- **Release:** one image tagged with the version and referenced by digest. `migrate` runs first, then `web` and `worker`.
- **Rollback:** start the previous image. The expand, migrate, contract rule keeps it working with the newer schema. `pnpm db:rollback` is used only if the schema itself is at fault.
- **Backup:** nightly, encrypted, kept 14 days. Target: lose at most 24 hours of local data, restore within 1 hour. A new sync rebuilds all GitHub data; only settings, dismissals, snapshots, exclusions and usage events depend on the backup. A restore must repeat later purges before the worker starts (ADR-0007).
- **Hosting options** are in ADR-0008. None is chosen here.

## 10. Risks & technical debt
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Validators stop matching when the hourly token changes, so `304` savings are smaller than hoped | M | L | The budget holds with no `304` at all (ADR-0005). The soak test measures it |
| A review does not raise an item's `updated_at`, so the probe misses it | L | M | Daily full pass, manual refresh, `pull_request_review` webhook |
| The 2-minute import is a calculation, not a measurement | M | M | Load test with the fake GitHub before the first release; raise the pace limit if needed |
| GitHub changes an API or a limit | M | M | Pinned API version, schema checks at the boundary, contract tests |
| The star-history endpoint is new, behaves differently from its documentation, or is restricted later like the stargazer list | M | L | `StarHistorySource` port, contract test, no zero history from an empty answer, and the daily snapshots work without it |
| Session code is our own | L | H | Certified protocol library, small module, tests for SR-1 to SR-4, security review in QA |
| The operator skips disk encryption, backups or updates | M | H | Compose defaults, README checklist, checks at the deployment gate (SR-16) |
| Drizzle 0.x breaks on upgrade | M | L | Pinned version, repository layer, integration tests |
| Next.js needs an urgent security update | M | H | Automated update PRs, weekly audit, authorisation outside `proxy.ts` |
| A pathological Markdown file uses too much CPU | L | M | 1 MB limit. Each parse runs in a process of its own, with a heap limit of 512 MB and no environment variables. The worker ends it with `SIGKILL` after 5 s, and the sync goes on (ADR-0006). The built process runs with Node's permission model and may read only the files that it loads (`dist/worker/*`, `node_modules/*`, `package.json`). It can use at most 20 s of processor time (`ulimit`). The worker runs with `--disable-sigusr1`. Node does not call its permission model a protection against malicious code. Hostile code in the process could still use the network and send signals to the worker. Outside a container a parse can outlive a killed worker by up to 20 s of processor time. |
| Rate limits are in memory and reset on restart | L | L | One `web` process. Move them to PostgreSQL before adding a second |
| `style-src` allows inline styles | L | L | Source styles are stripped and `img-src` is narrow. Listed for the maintainer in `threat-model.md` §5 |

**Assumptions made in autopilot.** The user has decided A-AR1, A-AR6 and the exemption in A-AR8; the others are unconfirmed. The maintainer can change any of them.

| ID | Assumption | Effect if wrong |
|---|---|---|
| A-AR1 | All repositories belong to the owner's personal account. Organisation repositories are not supported in the MVP. **Confirmed by the user on 2026-12-23.** Onboarding and the README state the limit | Needs a public App or several installations |
| A-AR2 | Sessions last 7 days idle and 30 days at most | One configuration change |
| A-AR3 | A pre-release counts as a published release for status and "latest release" | Changes FR-6 results for some apps |
| A-AR4 | Repositories granted later are imported automatically with the saved fork and archive choices | The maker would have to start an import by hand |
| A-AR5 | An item leaves the inbox after the first owner response, as FR-19 says, and does not return when new commits arrive | Needs a new rule for repeat reviews |
| A-AR6 | Package versions are not looked up for private repositories, so a private name is never sent to npm or PyPI. The UI says that the version was not checked. **Decided by the user on 2026-12-23.** FR-16 was edited under `openspec/changes/architecture-stage-exceptions/proposal.md`; the user's review of the exact wording is pending | FR-16 would then apply to private repositories too |
| A-AR7 | Retention periods in §6 | One configuration change each |
| A-AR8 | "Delete all data" may take up to 30 seconds and is exempt from the 500 ms write budget. **The exemption was decided by the user on 2026-12-23;** the 30-second limit is a design value that was not put to them. NFR-2 was edited under `openspec/changes/architecture-stage-exceptions/proposal.md`; the user's review of the exact wording is pending. The exception must be recorded in `specs/constitution.md` | It would need a background job and a status page without a session |

**Questions for the product owner:**

| ID | Question | Answer or recommendation |
|---|---|---|
| Q-1 | FR-18 used to read the stargazer list. GitHub announced that this list will be limited to admins and collaborators from July 2026 (effective date not confirmed), so a read-only App cannot rely on it. What replaces it? | **The user chose the star-history endpoint on 2026-12-23** (ADR-0005). The PRD text was edited in place under `openspec/changes/fr-18-star-history-endpoint/proposal.md`. The user's review of the exact wording is pending |
| Q-2 | NFR-7 listed only GitHub API, npm and PyPI as outbound hosts. Sign-in also needs `github.com` for the OAuth code exchange | NFR-7 now also lists `github.com`, only for the sign-in token exchange, and the network capture in FR-30 now names the allowed server and browser hosts. **Unconfirmed clarifications** (E and F): they were not put to the user and await their review (`openspec/changes/architecture-stage-exceptions/proposal.md`) |
| Q-3 | NFR-9 shows failures after 3 in a row. FR-26 asks for a "sync error state" without defining it, and `ux-spec.md` S2 shows "Sync failed" when the last sync failed | Use the "Sync error state" definition in §6 for all three |
| Q-4 | FR-18 compared the history with "the star total recorded at the first sync". A star that arrives before the backfill ends would then look like a difference | Compare with the current star total, read at the same moment (ADR-0005). FR-18, the text in `ux-spec.md` and the FR-18 change proposal now say so. The user's review of the exact wording is pending |
| Q-5 | NFR-6 said that `.env.example` "lists names only", but it needs example values such as `APP_URL=https://localhost` for the one-command start | NFR-6 now says "lists every name and contains no secret value". **Unconfirmed clarification:** it was not put to the user and awaits their review (`openspec/changes/architecture-stage-exceptions/proposal.md`) |
| Q-6 | NFR-3 and FR-23 gave 15 minutes without an exception. A worker stop or a pause forced by GitHub of about 2 minutes or more breaks it. The age minus the stop stays within 15 minutes (ADR-0005) | **Decided by the user on 2026-12-23:** such stops are excluded and the true age is always shown. NFR-3 and FR-23 were edited under `openspec/changes/architecture-stage-exceptions/proposal.md`; the user's review of the exact wording is pending |

**Technical debt taken on purpose:** in-memory rate limits, polling instead of push for progress, no distributed tracing, one active worker, enforced by a database lock (ADR-0004).
