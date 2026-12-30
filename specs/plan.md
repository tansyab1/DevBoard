# Technical Plan — DevBoard

| Field | Value |
|---|---|
| Status | In review. Not approved until the `spec_approved` gate passes |
| Date | 2026-12-24, changed on 2026-12-29 after the user's decision on three change proposals (§8) |
| Inputs | PRD, UX specification, design system, architecture, threat model, ADR-0001 to ADR-0008, gate reports |

## 1. Approach
DevBoard is one Next.js application (`web`), one worker (`worker`) and one PostgreSQL 18 database, delivered as one image (architecture §3). Three things come first because everything else needs them: the foundations (M0), a signed-in shell (M1) and the sync engine (M2). From M3 on, every milestone ends with something the owner can use against the fake GitHub.

Key patterns:
- **Feature modules** with `domain`, `application`, `infrastructure` and `ui` (architecture §5). Rules with thresholds live in `domain` as pure functions and get table tests first.
- **The fake GitHub** (`tools/fake-github/`) is the main test double. It answers with recorded shapes, counts limits, and can fail per endpoint. No task needs a real GitHub account to be finished, except T-136.
- **Contract first.** `specs/api/openapi.yaml` exists before the handlers. Types come from it.
- **Shared files are written once.** T-001 installs every package and creates every script. T-016 completes `messages/en.json`, T-040 creates a stub per queue handler, and T-139 the public index of each feature with stubs. The shell, the overview, the app page, the inbox and the onboarding page have one slot file per later section. A later task replaces its own file. `specs/tasks.md` lists every file, and a script checks that unordered tasks share none.
- **Every part has a task that connects it.** The gateway, the worker, the route wrapper, the layouts and the job handlers are built as entry points that call neutral stubs. Later tasks replace a stub or, like T-153 for the gateway, connect the real parts and test them through the entry point. The section "Wiring" of `specs/tasks.md` lists each part with its test.
- **Events before their consumers.** The writer, the schemas and `POST /v1/usage-events` come in M1 (T-113). R-042 names one producer task for each of the nine events.

Spec Kit is not installed in this repository (there is no `.specify/`). These documents were written from `templates/` in the same order: constitution, requirements, plan, tasks.

## 2. Milestones
| Milestone | Scope (requirement IDs) | Exit criteria |
|---|---|---|
| M0 Foundations (34 tasks, first T-001, last T-140) | A running, tested, empty application with all quality checks. R-001, R-032, R-036, R-041, NR-001, NR-002, NR-003, NR-004, NR-007, NR-009, NR-011, NR-014, NR-015, NR-017, NR-018, NR-019, NR-020, NR-021, NR-023, NR-024, NR-025 | The commands of constitution §2 that apply from this milestone are green. CI jobs pass locally; tokens compile; all 31 primitives built and tested; the image builds; `web` reaches `db` over TLS. From here on every scenario of these has at least one test: NR-017, NR-021, NR-024 |
| M1 Identity and shell (12 tasks, first T-025, last T-035) | The owner can sign in to an empty, navigable application, and nobody else can. R-001, R-002, R-011, R-015, R-036, R-038, R-039, R-041, R-042, R-044, R-045, R-046, NR-001, NR-003, NR-004, NR-005, NR-008, NR-009, NR-010, NR-012, NR-013, NR-016, NR-017, NR-019, NR-021, NR-023, NR-025 | The commands of constitution §2 that apply from this milestone are green. Only the owner can sign in, and it stores `session_started`; the route inventory passes; the shell has no axe finding. From here on every scenario of these has at least one test: R-001, R-041, NR-008, NR-012 |
| M2 Sync engine (42 tasks, first T-041, last T-056) | One worker keeps all apps of the fake GitHub fresh within the budget, and survives stops and outages. R-001, R-002, R-003, R-004, R-005, R-007, R-008, R-010, R-011, R-012, R-018, R-019, R-020, R-021, R-024, R-027, R-030, R-031, R-032, R-033, R-034, R-036, R-037, R-039, R-042, R-044, R-045, R-046, NR-001, NR-003, NR-005, NR-007, NR-009, NR-010, NR-011, NR-013, NR-015, NR-016, NR-017, NR-018, NR-019, NR-020, NR-021, NR-024, NR-025 | The commands of constitution §2 that apply from this milestone are green. All simulations pass, with up to 10% of the repositories failing too; the two-worker test passes; every service uses TLS to `db`. From here on every scenario of these has at least one test: R-002, R-031, R-033, R-037, NR-005, NR-007, NR-010, NR-011 |
| M3 Import and control (11 tasks, first T-064, last T-068) | The owner can connect, import, hide and purge repositories. R-003, R-004, R-005, R-006, R-007, R-008, R-032, R-042, NR-004, NR-005, NR-008, NR-013, NR-023 | The commands of constitution §2 that apply from this milestone are green. 100 repositories import in under 2 minutes; purge leaves only the ID. From here on every scenario of these has at least one test: R-003, R-004, R-006 |
| M4 Overview (10 tasks, first T-069, last T-074) | S2 answers "what needs me" at every width. R-007, R-010, R-011, R-013, R-014, R-015, R-016, R-032, R-036, R-042, NR-001, NR-004, NR-019 | The commands of constitution §2 that apply from this milestone are green. The overview answers under 300 ms with 200 apps; `overview_viewed` is stored. From here on every scenario of these has at least one test: R-007, R-010, R-011, R-013, R-014, R-015, R-016 |
| M5 App detail (14 tasks, first T-078, last T-091) | S3 shows roadmap, journeys, releases, activity and trends of one app. R-007, R-008, R-012, R-017, R-018, R-019, R-020, R-021, R-022, R-023, R-024, R-025, R-026, R-034, R-036, NR-001, NR-010, NR-012 | The commands of constitution §2 that apply from this milestone are green. No script runs with hostile content; every panel of S3 fills its slot. From here on every scenario of these has at least one test: R-012, R-017, R-018, R-019, R-020, R-021, R-022, R-023, R-024, R-025, R-026 |
| M6 Inbox (6 tasks, first T-092, last T-097) | S4 shows what waits for the owner. R-027, R-028, R-029, R-030, R-042, NR-002, NR-004 | The commands of constitution §2 that apply from this milestone are green. CLS of `/inbox` is under 0.1; `inbox_item_opened` is stored. From here on every scenario of these has at least one test: R-027, R-029, R-030 |
| M7 Trust and settings (14 tasks, first T-099, last T-154) | The owner sees how fresh the data is, can refresh it, and controls the instance. R-003, R-005, R-007, R-008, R-009, R-028, R-032, R-034, R-035, R-036, R-037, R-038, R-039, R-041, R-044, R-045, R-046, NR-001, NR-008, NR-009, NR-014, NR-016, NR-023 | The commands of constitution §2 that apply from this milestone are green. Refresh, stale banner, settings and error pages work; unknown results are never guessed. From here on every scenario of these has at least one test: R-005, R-008, R-009, R-028, R-032, R-034, R-035, R-036, R-038, R-044, R-045, R-046, NR-009, NR-016 |
| M8 Data lifecycle (9 tasks, first T-109, last T-121) | Everything can be deleted, and nothing stays behind. R-006, R-008, R-039, R-040, R-042, R-043, NR-004, NR-008, NR-009, NR-013, NR-022, NR-023, NR-024 | The commands of constitution §2 that apply from this milestone are green. Leak test finds nothing; full-size deletion under 30 s; restore works. From here on every scenario of these has at least one test: R-039, R-040, NR-013, NR-022 |
| M9 Hardening and release readiness (21 tasks, first T-119, last T-137) | Every non-functional requirement has evidence. R-001, R-002, R-003, R-004, R-005, R-007, R-008, R-010, R-012, R-013, R-014, R-016, R-017, R-018, R-019, R-021, R-023, R-024, R-025, R-026, R-027, R-028, R-030, R-031, R-032, R-034, R-035, R-036, R-037, R-038, R-039, R-041, R-042, R-043, R-044, R-045, R-046, NR-001, NR-002, NR-003, NR-004, NR-005, NR-006, NR-007, NR-010, NR-012, NR-014, NR-015, NR-018, NR-019, NR-020, NR-021, NR-022, NR-023, NR-025 | The commands of constitution §2 that apply from this milestone are green. Every NR has evidence; the nine events are stored by J1 to J5. T-136 and T-137 are done, or reported as not run. From here on every scenario of these has at least one test: R-042, R-043, NR-001, NR-002, NR-003, NR-004, NR-006, NR-014, NR-015, NR-018, NR-019, NR-020, NR-023, NR-025 |

M0 to M2 are strictly in order. `specs/tasks.md` gives the order of the groups inside a milestone. M4, M5 and M6 can overlap once M3 is done. M9 needs everything else.

## 3. Foundations checklist (M0)
- [ ] Repo scaffold, formatter, linter, typecheck, test runner configured per constitution (T-001, T-002); coverage checks (T-151).
- [ ] CI pipeline from `templates/ci/github-actions-app.yml` with required checks, Node 24, actions pinned to SHAs (T-003, then T-140).
- [ ] `design/tokens.json` → `app/theme.css` with Style Dictionary; checked in CI (T-001, T-004).
- [ ] `pnpm dlx shadcn@latest init` (Tailwind v4, CSS variables) and Inter as `--font-sans` through `@fontsource-variable/inter` (T-005).
- [ ] DS primitives: the 31 shadcn components of `design-system.md` §7, with state tests (T-006 to T-009, T-143 to T-146).
- [ ] Env config validation; `.env.example` (T-010).
- [ ] Error handling, logging, health endpoints (T-012, T-014, T-019).
- [ ] Security headers and `Host` check (T-147, T-011); rate limits (T-015).
- [ ] Secret scan and dependency audit in CI (T-003).
- [ ] Fake GitHub, Compose file, E2E, accessibility, visual and Lighthouse harness (T-020 to T-024).
- [ ] TLS at the proxy and between `web`, `migrate` and PostgreSQL (T-018, T-152). `worker` follows in T-141, `backup` in T-121.
- [ ] Public index and stubs of each feature (T-139).

## 4. Data & migrations
- **Schema:** architecture §6. Drizzle holds the typed schema; the migrations are SQL files in `db/migrations/<n>_<name>/{up,down}.sql`.
- **Order:** T-018 brings the runner and the two roles. T-025 creates the tables of identity, apps and sync; T-026 those of content, trends and usage. T-156 adds two columns to `apps`, T-162 two columns to `releases`, and T-114 one metric name, each in its own small migration with the next free number. Later changes follow expand, migrate, contract.
- **pg-boss** creates its own schema in the `migrate` step with the owner role. Warnings, statistics and dead-letter queues are off (ADR-0004).
- **Privacy at table creation:** `SET STATISTICS 0` on every column and index expression with outside text (ADR-0007). A test compares the list with the catalogue, so a new text column without it fails.
- **Seed data:** `pnpm dev` uses the fake GitHub. Nothing writes test rows directly, except the load fixture of T-027.
- **Rollback:** start the previous image; `pnpm db:rollback` only for a faulty schema. CI proves up, down, up (NR-017).
- **Changes against architecture §6.** No new table.

  | Change | Reason | Task | Status |
  |---|---|---|---|
  | `sync_pauses.kind` also accepts `outage_partial` | A partial outage is stored separately | T-025 | Decided by the user in substance on 2026-12-24; wording to be reviewed |
  | `usage_daily_stats.metric` also accepts `freshness_checks_in_limit` and `freshness_healthy_passed` | G3 with the 10% rule | T-026 | The same |
  | `apps.last_attempt_at`, a new column | Order of the scheduled sync | T-156 | Accepted, RF-1; in architecture §6 now |
  | `apps.last_full_sync_at`, a new column | ADR-0005 asks for a full pass every 24 hours, but no table says when the last one was. It holds the start time of the pass | T-156 | Accepted with RF-1; in architecture §6 now |
  | `usage_daily_stats.metric` also accepts `totals_done` | A finished day | T-114 | Accepted, RF-2; in architecture §6 now |
  | `releases.renderer_version` and `releases.warning_code`, new columns | Release notes are rendered again, and say why they are missing | T-162 | Accepted, E-2; in architecture §6 now |
- **Transport:** every connection to PostgreSQL uses TLS with a checked certificate (NR-024). PostgreSQL accepts no other connection in the Compose stack. The integration tests with Testcontainers are the only exception, and production refuses such an address.

### 4.1 Where each value that a rule reads is stored
A script compared this table with architecture §6 (every column exists or is listed above as new), with the tasks, and with their tests. Three things are deliberately only in memory: the random choice of the test apps, the kind of request that is being tested, and the doubling of the wait after rate-limit answers without a time. After a restart the breaker starts closed and the doubling starts again at 60 seconds. Theme and density are kept in the browser.

| Value | Used by | Stored in | Written by | Read by | Test |
|---|---|---|---|---|---|
| Last attempt | R-032 rules 7, 8 | `apps.last_attempt_at` **(new)** | T-157 | T-047 | T-157: "a counted failure stores the failure count, the code, last_attempt_at and next_sync_at, and leaves last_synced_at alone" |
| Failures in a row, healthy or not | R-032 rules 1, 2, 7; R-043 | `apps.consecutive_failures` | T-157 | T-153, T-047, T-115, T-071 | T-157: "a success sets the count to 0 and stores last_attempt_at and next_sync_at" |
| Next attempt | R-031, R-032 rule 7 | `apps.next_sync_at` | T-157, T-047, T-064 | T-047 | T-157: "failures 1 to 6 give 1, 2, 4 and 8 minutes, then the slot" |
| Last success, displayed age, limit for reading issues and pull requests | R-031, R-036, NR-016 | `apps.last_synced_at` | T-052 | T-047, T-115, T-071, T-099 | T-053: "last_synced_at is the start time" |
| Error code | R-036 | `apps.last_error_code` | T-157 | T-071, T-099 | T-157: "a counted failure stores the failure count, the code, last_attempt_at and next_sync_at, and leaves last_synced_at alone" |
| Last daily full pass | R-031 | `apps.last_full_sync_at` **(new)** | T-157 | T-053 | T-053: "24 hours after last_full_sync_at the next scheduled sync is a full pass" |
| Slot | R-031 | `apps.sync_slot`, `instance_state.next_slot_number` | T-060 | T-047 | T-060: "each imported app gets the next slot number" |
| Interval | R-031, R-045 | `instance_state.sync_interval_minutes` | T-103 | T-047 | T-047: "a changed interval recalculates all due times" |
| Validators | R-031 | `http_validators.etag`, `http_validators.last_modified` | T-052 | T-053 | T-053: "the second sync sends the stored validators" |
| Visible or hidden | R-007, R-032 words | `apps.visibility` | T-064 | T-047, T-153, T-071 | T-064: "a hidden app is not picked by the tick" |
| Generations against late writes | R-007, R-039 | `apps.sync_generation`, `instance_state.data_generation` | T-064, T-109 | T-031, T-052 | T-052: "a purged, hidden or deleted app is not written" |
| Status of the instance | R-033, R-035, R-039 | `instance_state.status` | T-029, T-060, T-109 | T-031, T-102, T-158 | T-029: "the first sign-in sets the status to onboarding" |
| Pauses, breaker open or closed | R-032 rules 4, 5; R-043 | `sync_pauses.kind`, `sync_pauses.started_at`, `sync_pauses.ended_at` | T-153, T-158, T-039 | T-115, T-153 | T-158: "an open outage row of a killed worker ends at the last heartbeat, before the first new one" |
| Reason `github_unavailable` | R-032 rule 6 | `sync_pauses.started_at`, `apps.last_synced_at` (computed, not stored) | T-153, T-052 | T-046, T-071, T-099 | T-046: "after 30 minutes of outage_partial every visible app is in the error state, at 29 minutes none" |
| Budget | R-037 | `rate_limit_state.used`, `rate_limit_state.scheduled_tokens`, `rate_limit_state.star_tokens`, `rate_limit_state.refilled_at` | T-045 | T-045, T-047, T-103 | T-045: "two reservations at the edge: one succeeds" |
| Wait after a rate-limit answer | R-037 | `rate_limit_state.blocked_until` | T-045 | T-045, T-153, T-158 | T-045: "retry-after survives a restart" |
| Heartbeat | R-033 | `worker_state.seen_at` | T-158 | T-158, T-039 | T-039: "a gap of 11 seconds is recorded and one of 10 is not" |
| Freshness totals | R-043 | `usage_daily_stats.metric`, `usage_daily_stats.value` | T-115 | T-116 | T-115: "freshness_passed_raw ignores every pause" |
| Finished days | R-042 | `usage_daily_stats.metric` (`totals_done`) | T-114 | T-114 | T-114: "raw events stay without totals_done" |
| Progress of an import or a refresh | R-005, R-034 | `sync_runs.status`, `sync_run_items.status` | T-054 | T-060, T-100 | T-054: "counts add up" |
| Snapshot of the day | R-026 | `metric_snapshots.day` | T-088 | T-088, T-090 | T-088: "one row per UTC day" |
| Star history progress and check | R-025 | `star_backfills.status`, `star_backfills.next_page`, `star_backfills.compared_at` | T-089 | T-089, T-090 | T-089: "stop and resume over a new week" |
| Package versions | R-022, R-023 | `packages.latest_version`, `packages.lookup_status`, `packages.checked_at` | T-086 | T-071, T-087 | T-086: "a real app-enrich job stores the version" |
| Documents | R-018 to R-020 | `repo_documents.blob_sha`, `repo_documents.renderer_version` | T-051 | T-051, T-081 | T-051: "an unchanged SHA is not fetched" |
| Release notes: version of the pipeline, reason for a missing text | R-021, NR-010 | `releases.renderer_version`, `releases.warning_code` **(new)** | T-052, T-051 | T-051, T-084 | T-051: "a new renderer_version renders stored release notes again without a request" |
| Too much access of the App | R-003 | `github_connection.permissions`, `github_connection.status` | T-058 | T-042, T-047, T-059 | T-058: "a write permission of the installation stops before the listing" |
| `.devboard.yml` | R-012 | `apps.config_status`, `apps.config_links` | T-080 | T-071, T-078 | T-071: "the status of .devboard.yml comes through its port" |
| Waiting time, answer | R-027, R-030 | `activity_items.ready_at`, `activity_items.first_owner_response_at` | T-092 | T-094, T-096 | T-092: "a sync of the fake stores the waiting state through its port" |
| First-timer | R-027 | `activity_items.is_first_time` | T-092, in `app-enrich` | T-094 | T-092: "a real app-enrich job stores who is a first-time contributor" |
| Dismissed items | R-029 | `inbox_dismissals.activity_marker` | T-097 | T-094 | T-097: "new activity brings it back" |
| Grant and exclusions | R-006, R-008 | `granted_repositories.github_repo_id`, `excluded_repositories.github_repo_id` | T-058, T-066 | T-058, T-060 | T-058: "an excluded ID is not imported" |
| Deliveries of webhooks | R-035, R-045 | `webhook_deliveries.delivery_id`, `webhook_deliveries.received_at` | T-102 | T-102, T-103 | T-102: "a repeated ID does nothing" |
| Sessions | R-001, R-038, R-046 | `sessions.token_hash`, `sessions.last_seen_at`, `sessions.absolute_expires_at` | T-029, T-112, T-155 | T-028 | T-155: "two sessions: both old cookies give 401 at their next request" |
| Result of the deletion | R-040 | `instance_state.last_deletion_id` | T-109 | T-110 | T-110: "running for up to 30 s after a failed deletion, then not_completed" |

### 4.2 Which lock each writer takes
"Delete all data" clears every table and all job rows, "Sign out everywhere" clears the sessions, and lost access or a purge clears the rows of an app. A write that runs at the same moment must not bring anything back. So **every writer below comes after T-031**, takes its lock through `platform/db/instance-lock.ts`, and has a test that runs it against a deletion.

| By | Writes | Task | Lock on `instance_state` | Check after the lock | Line of ADR-0007 | Test |
|---|---|---|---|---|---|---|
| web | Sign-in: `sessions`, `owner_profile`, the status | T-029 | `FOR KEY SHARE` | none, by ADR-0007 | Every other insert | "a sign-in that has the lock first leaves nothing after a deletion" |
| web | Any usage event: `usage_events` (own transaction, after the action) | T-113 | `FOR KEY SHARE` | status and generation | Every other insert | "a usage event that waits for a deletion is discarded, and so is one of a deleted app" |
| web | Ended sessions: deletes all `sessions` | T-155 | table lock, then `FOR UPDATE` | none | Delete all data; Sign out everywhere | "a sign-in that has the lock first: its session ends too" |
| web | Return from GitHub: `github_connection`, a job | T-059 | `FOR KEY SHARE` | status and generation | Every other insert | "a connection that waits for a deletion is not stored" |
| web | Import: `sync_runs`, `apps` with their slot, `metric_snapshots`, the first `star_backfills` row, the status, jobs | T-060 | `FOR NO KEY UPDATE` | status and generation; not excluded | Every other insert; stronger, because it changes the row itself (proposal §2) | "an import that waits for a deletion writes nothing" |
| web | Hide and unhide: `apps`, a job | T-064 | `FOR KEY SHARE` | status and generation | Before any app row | "an unhide that waits for a deletion queues nothing" |
| web | Purge: `excluded_repositories`; deletes the app | T-066 | `FOR NO KEY UPDATE` | status and generation | Purge; reconcile | "a purge that waits for a deletion writes no exclusion" |
| web | Lift an exclusion: deletes the row, a job | T-067 | `FOR KEY SHARE` | status and generation | Every other insert | "a re-import that waits for a deletion queues nothing" |
| web | Dismiss: `inbox_dismissals` | T-097 | `FOR KEY SHARE` | status and generation | Every other insert | "a dismissal that waits for a deletion is not stored" |
| web | Refresh: `sync_runs`, `sync_run_items`, jobs | T-100 | `FOR KEY SHARE` | status and generation | Every other insert | "a refresh that waits for a deletion writes nothing" |
| web | Webhook: `webhook_deliveries`, a job | T-102 | `FOR KEY SHARE` | status and generation | Every other insert | "a delivery that waits for a deletion stores nothing" |
| web | Interval: `instance_state`, due times of all `apps` | T-103 | `FOR NO KEY UPDATE` | status and generation | Proposal §2 | "a change that waits for a deletion is refused, and the default interval stays" |
| web | Delete all data: every table | T-109 | table lock, then `FOR UPDATE` | deadline | Delete all data; Sign out everywhere | "one test per kind of running work of plan.md section 4.2, among them a sign-in and a usage event" |
| web | Result of a deletion, reads only | T-110 | `FOR KEY SHARE`, waits 1 second | no check | Deadline | "running after 1 second while a deletion waits, and not_completed after the deadline" |
| worker | Job rows, from every task that queues a job | T-037 | `FOR KEY SHARE` | made by the caller | Every other insert | "a job is queued only in a transaction that holds the lock" |
| worker | Heartbeat: `worker_state`, end of `sync_pauses` | T-158 | `FOR KEY SHARE` | status and generation | Every other insert | "a heartbeat that waits for a deletion writes nothing" |
| worker | Worker stop: `sync_pauses` | T-039 | `FOR KEY SHARE` | status and generation | Every other insert | "a stop that waits for a deletion is not recorded" |
| worker | Budget: `rate_limit_state` | T-045 | `FOR KEY SHARE` | status and generation | Every other insert | "a reservation that waits for a deletion writes no row" |
| worker | Pauses and breaker: `sync_pauses` | T-153 | `FOR KEY SHARE` | status and generation | Every other insert | "a pause that waits for a deletion is not recorded" |
| worker | Tick and new interval: due times of `apps`, jobs, and the first, empty row of `rate_limit_state` if there is none | T-047 | `FOR KEY SHARE` | status and generation | Before any app row | "a tick and a change of the interval at the same time do not deadlock" |
| worker | Sync data with `.devboard.yml` and waiting items | T-052 | `FOR KEY SHARE` | status and generation; then the app row (Late writes) | Every other insert | "a sync that waits for a deletion writes nothing" |
| worker | Documents: `repo_documents`, inside the transaction of T-052 | T-051 | taken by T-052 | made by T-052 | Every other insert | "documents are stored only inside the transaction of the store, and not after a deletion" |
| worker | Result of a sync: `apps` | T-157 | `FOR KEY SHARE` | status and generation; then the app row | Before any app row | "a result that is written during a deletion does not deadlock" |
| worker | Runs and items: `sync_runs`, `sync_run_items` | T-054 | `FOR KEY SHARE` | status and generation | Every other insert | "an item that ends during a deletion writes nothing and does not deadlock" |
| worker | End of a sync: jobs `app-enrich` and, after a full pass, `star-backfill` | T-053 | `FOR KEY SHARE` | status and generation | Every other insert | "a sync that ends after a deletion queues no job" |
| worker | Reconcile: `granted_repositories`, `apps`, `github_connection`, revoked access | T-058 | `FOR NO KEY UPDATE` | status and generation; not excluded | Purge; reconcile | "a reconcile that waits for a deletion writes nothing" |
| worker | Packages: `packages` | T-086 | `FOR KEY SHARE` | status and generation; then the app row | Every other insert | "a version that waits for a deletion is not stored" |
| worker | `app_contributors`, `github_users`, `metric_snapshots` | T-088 | `FOR KEY SHARE` | status and generation; then the app row | Every other insert | "a snapshot that waits for a deletion is not written" |
| worker | First-time check: `activity_items.is_first_time` | T-092 | `FOR KEY SHARE` | status and generation; then the app row | Every other insert | "a check that waits for a deletion is not stored" |
| worker | Stars: progress in `star_backfills`, or the row if it is missing; `star_history_days` | T-089 | `FOR KEY SHARE` | status and generation; then the app row | Every other insert | "a page of stars that waits for a deletion is not stored" |
| worker | Totals and retention: `usage_daily_stats`; deletes old rows in batches, one transaction each | T-114 | `FOR KEY SHARE` | status and generation | Every other insert | "totals that wait for a deletion are not written" |
| worker | Freshness: `usage_daily_stats` | T-115 | `FOR KEY SHARE` | status and generation | Every other insert | "a check that waits for a deletion writes no total" |
| command | Restore: `excluded_repositories`, repeated purges | T-121 | `FOR NO KEY UPDATE` | `web` and `worker` are stopped | Purge; reconcile | "a purge after the backup is repeated" |

"Status and generation" means: the status is not `unconfigured` and `data_generation` is the one the work started with; otherwise the result is discarded.

**Rules for the order, so that the writers of this table do not deadlock with each other:**
1. First the row of `instance_state`, with the strongest mode the transaction needs. The two deletions lock the table before it. This holds for transactions that only update rows, too: "Delete all data" deletes children first, while a sync result changes the app first.
2. Then the app rows, in the order of their ID.
3. Then `sync_runs`, `sync_run_items`, `github_users` in the order of their ID, and all other children.
4. Job rows last. A transaction that queues jobs for several apps does it queue by queue, and in each queue in the order of the app ID, because two inserts with the same key wait for each other. "Refresh all" and a tick would deadlock otherwise. `app-sync-scheduled` is the exception: only the tick fills it, so it keeps the order of R-032.
5. No request to GitHub and no wait for another transaction while a lock is held.

"Delete all data" and "Sign out everywhere" lock the table `instance_state` and then its row with `FOR UPDATE`. So no other writer is active when they start to delete, and new writers queue behind them, also while they wait. T-159 adds the table lock; until then the code has only the lock on the row. Purge and reconcile exclude each other and lock the app row before its children.

**No lock is needed for:** one statement that changes or deletes the row of one session (last use, sign-out), because an ended session has no row left to change; the clean-up of `github_users`, which skips locked rows in its own step (ADR-0007); pg-boss changing the state of its own job rows; and migrations, which run before the app starts. pg-boss may queue the next run of a schedule at any time, also right after a deletion. Such a job has no payload, and its handler does nothing while the status is `unconfigured`.

**Not stored in any table:** failed sign-ins and all security events (log only, T-033), the rate limits of our own endpoints (T-015) and tokens (T-042).

## 5. API contract
- **Location:** `specs/api/openapi.yaml`, OpenAPI 3.1. Base path `/api`.
- **Types:** `pnpm api:types` writes `platform/http/api-types.gen.ts` with `openapi-typescript`. CI fails if it is out of date (T-013).
- **Server:** each handler validates input with Zod. A type test compares each Zod schema with the generated type.
- **Contract tests:** a helper checks each response of the integration tests against the contract. A second test checks that every operation in the contract has a handler, and the reverse.
- **Client:** a small typed `fetch` client for TanStack Query. It keeps `meta.serverTime` for the age of data.
- **Unversioned routes:** `/auth/github/*`, `/github/setup`, `/api/webhooks/github`, `/healthz` and `/readyz` are described in the same file.

## 6. Test strategy
| Layer | Tool | What |
|---|---|---|
| Unit | Vitest | Rules in `domain`, parsers, budget, breaker, configuration, serialiser |
| Component | Vitest, Testing Library, MSW | DS components and compositions with every state; dialogs with lost answers |
| Integration | Vitest, Testcontainers with PostgreSQL 18, fake GitHub | Handlers, repositories, jobs, locks, purge and deletion, two workers |
| Simulation | Vitest with a simulated clock | Pacing, stops, outages. It uses the real slot, retry, breaker and budget code, not a copy |
| E2E | Playwright on Chromium, Firefox, WebKit | Journeys below, against a production build |
| Accessibility | axe, focus test | S0 to S8, every state, both themes |
| Visual | Playwright screenshots | 320, 768, 1024, 1440 px, both themes |
| Performance | Lighthouse CI, size-limit, k6 | NR-002 to NR-005 |
| Whole system | Docker Compose | Clean start, network capture, logs of every container, restore, soak |

**E2E journeys**
| Journey | File | Covers |
|---|---|---|
| J1 | `tests/e2e/j1-onboarding.spec.ts` | R-001 to R-008, R-038 to R-040 |
| J2 | `tests/e2e/j2-overview.spec.ts` | R-010 to R-016, R-041, R-044 |
| J3 | `tests/e2e/j3-app-detail.spec.ts` | R-017 to R-026 |
| J4 | `tests/e2e/j4-inbox.spec.ts` | R-027 to R-030 |
| J5 | `tests/e2e/j5-sync.spec.ts` | R-031, R-034 to R-037, R-045 |

**Fixtures:** typed factories in `tests/factories/`; scenarios of the fake GitHub in `tools/fake-github/scenarios/`: `portfolio-50`, `portfolio-100`, `portfolio-200`, `long-content`, `hostile-content`, `marker`, `empty`, `partial-outage`.

**What automated tests cannot show.** Screen readers, real Safari and Edge, and the real GitHub need a person (T-136, T-137). Uptime of 99.5% can only be measured after deployment.

## 7. Risks & spikes
| Risk / unknown | Spike task | Timebox |
|---|---|---|
| How long the largest sync transaction takes. If it is more than about 4 seconds, "Sign out everywhere" needs a limit above 5 seconds | T-052 (measure) | — |
| Next.js 16 with nonce CSP, console guard and `Host` check in one `proxy.ts` | T-147 | ½ day |
| pg-boss 12 with `defineJob`, no stored errors, and its queue policies | T-148 | ½ day |
| The outage rules (RF-1) were tried in a model, not yet in code | T-150 (harness), T-055 (limits, with stop and report) | 1 day each |
| Validators and the hourly token: the real 304 ratio | T-130 (fake), T-136 (live) | ½ day |
| The star-history endpoint behaves differently from its documentation | T-136 | ½ day |
| Import of 100 repositories in 2 minutes is a calculation | T-065 | ½ day |
| 8 of the 253 ASVS requirements are not covered yet (`specs/security/asvs-l2.md`, "Gaps") | T-112, T-133, T-138; the rest is decided in T-135 | — |
| Full deletion in 30 seconds on the reference host | T-118 | ½ day, with the fallback of ADR-0007 |
| Overview rows that grow inside a virtualised native table | T-149: works with the five rules of `docs/spikes/overview-table.md` | ½ day |

**Decisions that need the user, and what happens without them.** The user accepted RF-1 to RF-4 on 2026-12-29, so no task is blocked any more. `specs/tasks.md` lists the tasks that can start now.

| Item | Default used | Cost of the other choice |
|---|---|---|
| Q-1 to Q-6 of `implementation-findings-m0` | The working assumptions there | Small: a text, a link, or which permissions stop the sync |
| A-SP9 to A-SP11: how "10%", "failing" and the G3 value are read | As in `requirements.md` | Small: only the two new counters of T-115 change |
| Other unconfirmed items (`requirements.md`, "Not confirmed by the user") | As written there | Small, except A-AR4 and A-AR5, which change behaviour |
| RR-1 to RR-7 | Open, not accepted | The deployment gate needs an answer |
| GitHub App, host, domain, backup location | Fake GitHub, local Compose | Needed for T-136 and the deployment stage |

## 8. Proposed changes and settled details
RF-1 to RF-4 change sentences of approved ADRs. **The user accepted them on 2026-12-29** (proposal, §9), and ADR-0004, ADR-0005, ADR-0007 and architecture §6 hold the new texts. The old and new wording, the evidence and the limits are in `openspec/changes/outage-and-lifecycle-rules/proposal.md`.

**Accepted on the same day:** IF-1 to IF-8 (`openspec/changes/implementation-findings-m0/proposal.md` §8), and rows A, B, E and F with DG-1 to DG-6 (`openspec/changes/document-gaps-m0/proposal.md` §8). Their texts are in the approved documents, and T-159 to T-171 build what no open task covered. Later on the same day the user also accepted the six rows "Gaps closed in any case", the details in `openspec/changes/decisions-2026-12-29/proposal.md`, and the 16 points in `openspec/changes/open-questions-2026-12-29/proposal.md` with its three additions, and then the 14-day guard of the clean-up (the same proposal).

**Already decided by the user on 2026-12-24, in substance:** the 15 minutes hold with up to 10% failing apps, a partial outage is left out and stored separately, and "Sign out everywhere". These also change sentences of ADR-0003 and architecture §6 and §7; the proposal lists them in §2 under "Decided part". The user accepted the wording on 2026-12-29, and the documents hold it now.

| Item | In one sentence | Specified in | Tasks |
|---|---|---|---|
| RF-1 | A failed request is tested on 2, then on 3 more healthy apps before sync pauses, quick retries use the shared budget, and the app with the oldest attempt goes first. In the model, healthy apps stay within 15 minutes with up to 10% of the apps failing, also when the same apps fail again and again | R-032 | T-044, T-046, T-047, T-053, T-055, T-150, T-153, T-156, T-157 |
| RF-2 | A day counts as added up only when its row `totals_done` exists | R-042 | T-114 |
| RF-3 | Every worker gap of more than 10 seconds is recorded | R-033 | T-039, T-056. T-158 is done: only the holder of the lock writes the heartbeat, and the next worker ends pause rows of a killed one |
| RF-4 | The deletion deadline is read with `clock_timestamp()` | R-039, R-040 | T-109, T-110 |

RF-1 rests on a model, not on product code. T-055 repeats its cases with the real code and enforces the 15 minutes within the 10%, before any feature depends on sync. If a run passes the limit, the task stops and reports. Cases beyond 10% are printed without a limit.

RF-5 and RF-6 change no ADR.

### RF-5 — Visible absolute dates
**Source:** design gate, finding 2; architecture §8, constraint 2. It changes no ADR and settles an open choice. `FreshnessIndicator` keeps its approved API. The helper `components/devboard/date-time-text.tsx` prints the date beside it on S3, and in the webhook text on S5. The helper is not a new design component: it is a `time` element with existing text styles. **Specified in:** R-036, R-045. **Tasks:** T-017, T-078, T-104.

### RF-6 — Skeleton heights of the inbox
**Source:** design gate, finding 1; constraint 1. It changes no ADR, only the "56 px row / 2-line card" of the design system. The heights are 160 px below 768 px and 96 px from there up, taken from the reviewer's measurements (148 to 186 px, and 96 to 116 px). T-093 measures the built item and corrects both numbers in one constant. **Specified in:** R-028. **Tasks:** T-093, T-128.

## 9. Contradictions and gaps found in the frozen documents
Each point has a rule that applies until the document is updated. C-3 to C-6 and C-12 to C-20 were settled on 2026-12-29 and are in the documents now. The others are unchanged there.

| # | Where | Problem | Rule used |
|---|---|---|---|
| C-1 | `ux-spec.md` S4, `design-system.md` §7 | Inbox item given as 56 px or a 2-line card; measured 96 to 186 px | RF-6 |
| C-2 | PRD FR-8 and `ux-spec.md` S2 | "Tooltip" against popover | Popover, A-UX13, unconfirmed |
| C-3 | ADR-0004 | A takeover is "recorded as a worker stop", but a gap under 30 seconds is not | RF-3, accepted; ADR-0004 is updated |
| C-4 | ADR-0005 | Worst case 13.85 against 14.1; partial outages not modelled; 12.2 minutes with 20 broken repositories, where the current model passes 15 minutes with the ADR's rules (proposal §3) | RF-1, accepted; ADR-0005 is updated |
| C-13 | ADR-0005, architecture §6 | A full pass every 24 hours, but no column for the last one | `apps.last_full_sync_at`, T-156; architecture §6 is updated |
| C-14 | ADR-0004, ADR-0005 | Nothing ends a pause row that a killed worker left open. An open row counts until now, so it would hide old data | The row ends at the last heartbeat (R-033, T-158) |
| C-19 | ADR-0004, "Heartbeat and pauses" | Does not say that a waiting worker must not write `worker_state` | Only the holder of the lock writes it (T-038, T-158) |
| C-20 | ADR-0007, table of locks | An import takes `FOR KEY SHARE`, but it changes the row of `instance_state` itself (next slot, status) | `FOR NO KEY UPDATE`; an import and a purge then wait for each other for a moment (§4.2, T-060) |
| C-15 | ADR-0007, table of locks | "Sign out everywhere" is newer than the table | The table lock, then `FOR UPDATE` on `instance_state` (R-046, T-155, T-159); ADR-0007 is updated (DG-6) |
| C-16 | ADR-0007, table of locks | The table names inserts only. A change of the interval updates the row of `instance_state` itself, and without a check a change that waits for "Delete all data" writes the old interval back | `FOR NO KEY UPDATE` and the check of status and generation (§4.2, T-103) |
| C-17 | ADR-0007, "Every transaction takes this lock before any app row" | It does not order several app rows. Two transactions that change several apps in a different order deadlock | Several app rows are locked in the order of their ID (§4.2, T-047) |
| C-18 | Architecture §6, `instance_state.status` | No document says who changes the status | The first sign-in sets `onboarding` (T-029), the first import `active` (T-060), "Delete all data" `unconfigured` (T-109) |
| C-12 | PRD §6 against architecture §6 | The PRD now leaves out checks with more than 10% failing apps; the architecture counts every visible app in every check | Both are stored: two new counters for the PRD, the old ones unchanged (R-043) |
| C-5 | Architecture §6 | Totals are written for days "without totals", but freshness rows are already there | RF-2, accepted; architecture §6 is updated |
| C-6 | ADR-0007 | Deadline check with the start time of the transaction | RF-4, accepted; ADR-0007 is updated |
| C-7 | `ux-spec.md` S2 | "When the app's last sync failed" | Sync error state, constraint 9 |
| C-8 | `ux-spec.md` S1 | The choice "All / Only selected" looks like a control | It explains and links (R-004) |
| C-9 | `ux-spec.md`, untrusted content | Mentions rendering a README, but no requirement reads README files | No README is read or shown |
| C-10 | `templates/plan.md` | Inter through `next/font` | `@fontsource-variable/inter`, ADR-0001 |
| C-11 | Architecture §6 and ADR-0008 | The data table says "Disk encryption + TLS" for the tables, and NFR-8 asks for TLS 1.2 or higher, but no document says how PostgreSQL gets it | TLS is required: NR-024, with tests in T-018, T-152, T-141 and T-121. This implements the approved table and changes no decision |

**Documentation follow-up.** The user confirmed several wordings on 2026-12-23 (`requirements.md`, "Confirmed by the user"). Frozen files still call them pending or unconfirmed: the change records in `docs/product/prd.md`, `docs/architecture/architecture.md` (§6, §8, and §10 with A-AR6, A-AR8, Q-1 and Q-2), ADR-0005, and the two proposals under `openspec/changes/`. They need an update through a change proposal. The decisions of 2026-12-24 add ADR-0003 and architecture §6 and §7.

## 10. Out of this plan
No task deploys anything, buys anything or uses real credentials by default. The deployment stage chooses the host, the domain and the backup location, and needs the user.
