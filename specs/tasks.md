# Tasks — DevBoard

Ordered by dependency. Each task meets the Definition of Ready (`standards/definition-of-done.md`). `[P]` = can run in parallel (no shared files with other `[P]` tasks in the same group). The column names the group: `M2.3` is the third group of milestone M2. All tasks of a group can start when the earlier groups of the milestone are done; a task may start sooner if its own dependencies are done. A script checked that no task depends on another one of its group, and that two tasks without an order between them declare no common file.

IDs are stable names. T-139 to T-158 were added after the gate reviews, T-159 to T-171 after the user's decision of 2026-12-29, and T-172 on the same day, because no task owned a read that ADR-0005 requires. T-173 builds in the logo that the user chose on that day. So numbers do not show the order; the table does.

Status legend: `todo` · `in-progress` · `review` · `done` · `blocked`

Sizes: **S** is up to half a day, **M** up to one day. They are estimates for one developer, not measurements. No task is larger.

**Decisions of 2026-12-29.** The user accepted RF-1 to RF-4 (with A-SP2), IF-1 to IF-8, rows A, B, E and F, and DG-1 to DG-6. The record is in the decision tables of `openspec/changes/outage-and-lifecycle-rules/proposal.md` §9, `implementation-findings-m0/proposal.md` §8 and `document-gaps-m0/proposal.md` §8. So the 14 tasks that were `blocked` are `todo`, and T-159 to T-168 are new. T-169 to T-171 followed from what the build showed. No task is blocked. Later on the same day the user also accepted the six rows "Gaps closed in any case", the wording of the "Decided part" (`outage-and-lifecycle-rules` §9) and the points in `openspec/changes/decisions-2026-12-29/proposal.md` §8. The last answer of the day accepted 16 more points, H to P and R to X, in `openspec/changes/open-questions-2026-12-29/proposal.md` §8. A-SP9 to A-SP12 were not asked and are still open.

The full run on 698ddac was green, so T-058, T-059, T-061, T-066, T-076 to T-078, T-088, T-099, T-102 and T-106 became `done` on 2026-12-30. Four tasks are merged but not `done`: T-060 (100 repositories take longer than the 2 minutes of R-005; a faster import is on a branch), T-067 (a fork or an archived repository that is taken back, question 24 of the implementation report), T-068 (no independent review is known) and T-104 (the "Setup guide" of R-045, question 10). Every other open task that can start with finished tasks alone has a branch already: T-075, T-079, T-080, T-086, T-092 and T-108. So have T-062 and T-065, which need T-060. T-150 stopped at its limit (questions 14 to 16).

**Needs a person or a real account:** T-136 (test GitHub App and account) and T-137 (assistive technology, devices). Every other task runs with fixtures, the fake GitHub, throwaway keys and local containers. No task deploys, costs money or uses real credentials.

**Rules for every task**
- The listed tests are written first and must fail for the right reason (RED) before code is written.
- "Files / area" is complete. New files of an area named with a trailing `/` stay inside that area; a test file beside its source belongs to it. A task that turns out to need another file stops and asks the coordinator, because another task may own it.
- Files that many tasks would touch are written once: `package.json`, the lockfile and all scripts by T-001; `messages/en.json` by T-016, then by T-171 and T-167; the database schema and its migrations by T-018, T-025 and T-026 (T-114, T-156 and T-162 each add one small migration, with the next free number at the merge); queue registration by T-040; feature index files and the metrics registry by T-139. Pages and the shell have one slot file per later task. The section "Wiring" lists every stub and slot, and who connects what.
- "Acceptance" names the exact scenarios of `specs/requirements.md`. If several tasks name the same scenario, each proves its own layer, and the last one proves the whole.
- *Contract test* means the helper of T-013. *Axe* in a component test means the helper `tests/helpers/axe.ts` of T-001; on a page it means the harness of T-023.

| ID | Task | Req | Depends on | Files / area | Size | Parallel | Status |
|---|---|---|---|---|---|---|---|
| T-001 | Scaffold: Next.js, TypeScript strict, Vitest projects, every pinned package, every script of the constitution | NR-021 | — | `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `vitest.config.ts`, `next.config.ts`, `app/layout.tsx`, `.nvmrc`, `.prettierrc`, `pnpm-workspace.yaml`, `eslint.config.mjs`, `playwright.config.ts`, `app/(owner)/page.tsx`, `app/theme.css`, `worker/main.ts`, `tests/unit/`, `tests/helpers/axe.ts` | M | M0.1 | done |
| T-002 | Lint rules: module boundaries, no raw visual values, no literal UI text, no raw SQL, limited `process.env` and `fetch` | NR-018, NR-021, NR-024, NR-025 | T-001 | `eslint.config.mjs`, `tools/eslint-rules/` | M | [P] M0.2 | done |
| T-003 | CI pipeline part 1 from the template: quality and security jobs | NR-021 | T-002 | `.github/workflows/{ci,weekly-audit}.yml`, `tools/requirements-ci.txt`, `.github/dependabot.yml`, `tests/unit/ci-workflow.test.ts` | M | [P] M0.3 | done |
| T-004 | Token build: tests, dark and light roles, base styles | NR-025, R-041 | T-001 | `app/theme.css`, `app/globals.css`, `tools/tokens/` | S | [P] M0.2 | done |
| T-005 | shadcn init, Inter and JetBrains Mono, base typography | NR-025 | T-004 | `components.json`, `app/fonts.css`, `lib/utils.ts`, `app/layout.tsx`, `tests/component/typography.test.tsx` | S | [P] M0.3 | done |
| T-006 | DS primitives 1: Button, Badge, Input, Label | NR-001, NR-025 | T-005 | `components/ui/{button,badge,input,label}.tsx` | M | [P] M0.4 | done |
| T-007 | DS primitives 3: Select, RadioGroup, Switch, ToggleGroup | NR-001, NR-025 | T-006 | `components/ui/{select,radio-group,switch,toggle,toggle-group}.tsx` | M | [P] M0.5 | done |
| T-008 | DS primitives 5: Dialog, AlertDialog, Sheet, Popover | NR-001, NR-025 | T-006 | `components/ui/{dialog,alert-dialog,sheet,popover}.tsx` | M | [P] M0.5 | done |
| T-009 | DS primitives 7: Table with `container` prop, Card, Alert, Breadcrumb | NR-001, NR-025 | T-005 | `components/ui/{table,card,alert,breadcrumb}.tsx` | M | [P] M0.4 | done |
| T-010 | Environment validation and `.env.example` | NR-020, NR-007 | T-001 | `platform/config/`, `.env.example` | M | [P] M0.2 | done |
| T-012 | Logging: pino, safe error serialiser, console guard, request IDs | NR-014, NR-023 | T-010 | `platform/logging/`, `instrumentation.ts`, `tests/integration/console-guard.test.ts` | M | [P] M0.3 | done |
| T-013 | API types from the contract and a contract test helper | NR-021 | T-001 | `platform/http/api-types.gen.ts`, `tests/helpers/contract.ts`, `redocly.yaml`, `tests/unit/contract.test.ts` | S | [P] M0.2 | done |
| T-014 | HTTP kit and `defineRoute()`: envelope, problem details, body limits, input validation, request log, typed client | NR-009, NR-023 | T-012, T-013 | `platform/http/{respond,problem,body,validate,client}.ts`, `app/api/_route/`, `tests/fixtures/http/`, `platform/http/{respond,problem,body,validate,client}.test.ts` | M | [P] M0.4 | done |
| T-016 | Complete English message catalogue | NR-018 | T-001, T-005 | `messages/en.json`, `i18n/`, `app/layout.tsx`, `next.config.ts` | M | [P] M0.4 | done |
| T-017 | Dates and numbers: relative and absolute, `DateTimeText`, serverTime clock | R-036, NR-018 | T-014, T-016 | `lib/datetime/`, `components/devboard/date-time-text.tsx` | S | [P] M0.5 | done |
| T-018 | Database access, migration runner, two roles, up/down/up check | NR-017, NR-024 | T-010 | `platform/db/`, `db/migrate.ts`, `drizzle.config.ts`, `db/migrations/0001_roles/`, `tests/integration/support/`, `tests/integration/migrations.test.ts` | M | [P] M0.3 | done |
| T-019 | `/healthz` and `/readyz` of `web` | NR-015, NR-020 | T-014, T-018 | `app/healthz/route.ts`, `app/readyz/route.ts`, `tests/integration/health.test.ts` | S | [P] M0.5 | done |
| T-020 | Fake GitHub 1: OAuth, App, installation tokens, repositories, limits | R-001, NR-021 | T-010 | `tools/fake-github/{server,auth,app,limits}.ts`, `tools/fake-github/*.test.ts` | M | [P] M0.3 | done |
| T-021 | Fake GitHub 2: issues, PRs, releases, milestones, blobs, GraphQL, star history, registries, failure controls | NR-021, R-032 | T-020 | `tools/fake-github/{repos,graphql,stars,registries,failures}.ts`, `tools/fake-github/scenarios/`, `tools/fake-github/server.ts`, `tools/fake-github/failures.test.ts` | M | [P] M0.4 | done |
| T-022 | Compose file, Dockerfile, Caddyfile | NR-020, NR-024, NR-014 | T-010, T-018, T-019, T-020 | `compose.yaml`, `Dockerfile`, `ops/caddy/Caddyfile`, `ops/postgres/`, `compose.test.yaml`, `tests/system/compose.test.ts` | M | [P] M0.6 | done |
| T-033 | Security events: the recorder and the eight event types | NR-023 | T-012 | `platform/logging/security-events.ts`, `platform/logging/security-events.test.ts` | S | [P] M0.4 | done |
| T-015 | Rate limits per endpoint group and trusted client address | NR-009, NR-023 | T-014, T-033 | `platform/http/rate-limit.ts`, `platform/http/client-ip.ts`, `app/api/_route/guards/rate-limit.ts`, `platform/http/rate-limit.test.ts` | S | [P] M0.5 | done |
| T-143 | DS primitives 2: Kbd, Separator, Skeleton, Avatar | NR-001, NR-025 | T-005 | `components/ui/{kbd,separator,skeleton,avatar}.tsx` | S | [P] M0.4 | done |
| T-144 | DS primitives 4: Form, Tabs, Collapsible, Progress | NR-001, NR-025 | T-006 | `components/ui/{form,tabs,collapsible,progress}.tsx` | M | [P] M0.5 | done |
| T-145 | DS primitives 6: DropdownMenu, Tooltip, Command, Sonner | NR-001, NR-025 | T-008 | `components/ui/{dropdown-menu,tooltip,command,sonner}.tsx` | M | [P] M0.6 | done |
| T-146 | DS primitives 8: Sidebar, ScrollArea, Chart | NR-001, NR-025 | T-143, T-145 | `components/ui/{sidebar,scroll-area,chart}.tsx`, `hooks/use-mobile.ts` | M | [P] M0.7 | done |
| T-147 | Spike: nonce CSP, console guard and `Host` check in one `proxy.ts` of Next.js 16 | NR-011 | T-010 | `docs/spikes/csp-proxy.md` | S | [P] M0.3 | done |
| T-011 | Security headers, nonce CSP and `Host` check in `proxy.ts` | NR-011, NR-009 | T-010, T-147, T-014, T-016 | `proxy.ts`, `platform/http/security-headers.ts`, `platform/http/security-headers.test.ts`, `tests/integration/host-check.test.ts`, `next.config.ts`, `app/api/_route/define-route.ts`, `app/api/_route/define-route.test.ts` | M | [P] M0.5 | done |
| T-152 | TLS of the proxy and of PostgreSQL | NR-011, NR-024 | T-022 | `compose.yaml`, `ops/caddy/Caddyfile`, `ops/postgres/`, `tests/system/tls.test.ts` | M | [P] M0.7 | done |
| T-023 | E2E, accessibility and visual test harness | NR-001, NR-019, NR-025 | T-021, T-143, T-144, T-007, T-146, T-152, T-009 | `playwright.config.ts`, `tests/e2e/support/`, `tests/a11y/support/`, `tests/visual/support/` | M | M0.8 | done |
| T-024 | Lighthouse CI, size-limit and k6 harness | NR-002, NR-003, NR-004 | T-023 | `lighthouserc.json`, `.size-limit.json`, `tests/load/support/`, `tests/unit/budgets.test.ts` | S | M0.9 | done |
| T-139 | Feature boundaries: one public index per feature, stubs for calls between features, the metrics registry and the stub check | NR-021 | T-002, T-013 | `features/{auth,onboarding,portfolio,app-detail,repo-content,packages,trends,inbox,sync,settings,usage}/application/index.ts`, `features/{packages,trends,inbox,sync,usage,repo-content,portfolio}/application/ports/`, `platform/metrics/`, `tools/stubs/`, `tests/unit/feature-index.test.ts` | M | [P] M0.3 | done |
| T-151 | Coverage checks: branches of changed lines, and 100% for critical code | NR-021 | T-003 | `tools/coverage/` | S | [P] M0.4 | done |
| T-140 | CI pipeline part 2: contract, db, e2e, accessibility, visual, system and size jobs | NR-021, NR-017 | T-003, T-018, T-152, T-024, T-151 | `.github/workflows/ci.yml`, `tests/unit/ci-workflow.test.ts` | S | M0.10 | done |
| T-025 | Schema A: instance, owner, sessions, connection, apps, sync, limits, jobs schema | NR-016, NR-017, NR-013 | T-018, T-139 | `db/migrations/0002_core/`, `platform/db/schema/core.ts`, `platform/db/schema/index.ts`, `tests/integration/schema-core.test.ts` | M | [P] M1.1 | done |
| T-026 | Schema B: documents, releases, milestones, packages, activity, contributors, snapshots, stars, usage | NR-016, NR-017, NR-013 | T-025 | `db/migrations/0003_content/`, `platform/db/schema/content.ts`, `platform/db/schema/index.ts`, `tests/integration/schema-content.test.ts` | M | [P] M1.2 | done |
| T-027 | Test factories and the load fixture (200 apps, 20,000 activity rows) | NR-004, NR-021 | T-026 | `tests/factories/`, `tests/load/fixture.ts` | S | [P] M1.3 | done |
| T-028 | Sessions, `requireOwner()`, CSRF check, route inventory | NR-008, R-038, NR-023, NR-009 | T-015, T-025, T-020, T-033 | `features/auth/{domain,infrastructure}/`, `features/auth/application/require-owner.ts`, `platform/http/csrf.ts`, `tests/unit/route-inventory.test.ts`, `app/api/_route/guards/{owner,csrf}.ts`, `tests/integration/sessions.test.ts`, `tests/integration/csrf.test.ts` | M | [P] M1.2 | done |
| T-031 | `instance_state` lock and data generation | NR-016, R-039 | T-025 | `platform/db/instance-lock.ts`, `tests/support/deletion-race.ts`, `tests/unit/lock-inventory.test.ts`, `tests/integration/instance-lock.test.ts` | M | [P] M1.2 | done |
| T-032 | Outbound fetch with host allow-list and timeouts | NR-012, NR-005 | T-010, T-012 | `platform/http/outbound.ts`, `platform/http/outbound.test.ts` | S | [P] M1.1 | done |
| T-036 | Shared compositions: EmptyState, FreshnessIndicator, StatusBadge, NeedsAttentionBadge, FirstTimeBadge, Prose | R-036, R-011, R-015, NR-010, NR-025 | T-008, T-009, T-017, T-143, T-006 | `components/devboard/{empty-state,freshness-indicator,status-badge,needs-attention-badge,first-time-badge,prose}.tsx` | M | [P] M1.1 | done |
| T-113 | Usage events: nine schemas, writer, and `POST /v1/usage-events` | R-042, R-039 | T-026, T-028, T-139, T-031 | `app/api/v1/usage-events/`, `features/usage/domain/events.ts`, `features/usage/infrastructure/events.ts`, `features/usage/application/ports/record-event.ts`, `features/usage/domain/events.test.ts`, `tests/integration/usage-events.test.ts` | S | [P] M1.3 | done |
| T-029 | GitHub sign-in: start, callback, owner check, token revocation | R-001, R-002, NR-012, R-042, NR-023, R-039, NR-008 | T-020, T-028, T-032, T-113, T-033, T-031 | `features/auth/application/sign-in.ts`, `app/auth/github/`, `features/auth/infrastructure/github-oauth.ts`, `tests/integration/sign-in.test.ts` | M | M1.4 | done |
| T-030 | Screens S0 and S0b | R-001, R-002, NR-003, R-046 | T-008, T-016, T-029, T-006, T-143 | `app/(public)/`, `features/auth/ui/{sign-in,access-denied}/`, `features/auth/ui/**/*.test.tsx` | S | M1.5 | done |
| T-034 | App shell: sidebar, rail, bottom tab bar, top bar, skip link, route progress | R-044, NR-001, NR-019 | T-009, T-016, T-028, T-146, T-007, T-030, T-005 | `app/(owner)/layout.tsx`, `components/devboard/{app-shell,bottom-tab-bar,route-progress}.tsx`, `app/(owner)/_slots/`, `app/(owner)/providers.tsx`, `components/devboard/app-shell.test.tsx`, `tests/integration/owner-pages.test.ts` | M | M1.6 | done |
| T-035 | Theme and density preferences | R-041, R-045 | T-034, T-023 | `features/settings/ui/preferences/`, `lib/preferences.ts`, `app/layout.tsx`, `tests/e2e/theme.spec.ts`, `app/(owner)/_slots/theme-toggle.tsx`, `lib/preferences.test.ts` | S | M1.7 | done |
| T-041 | Sealing of the App key and `pnpm github:seal-key` | NR-007 | T-010 | `platform/seal/`, `tools/github-app/seal-key.ts` | S | [P] M2.1 | done |
| T-159 | A waiting deletion makes new writers queue behind it (DG-6) | R-046, R-039, NR-016 | T-031, T-155 | `platform/db/instance-lock.ts`, `tests/integration/instance-lock.test.ts` | S | [P] M2.1 | done |
| T-160 | Reference proxy: foreign hosts, `TRACE`, slow and large bodies (IF-5) | NR-009, NR-011 | T-152 | `ops/caddy/Caddyfile`, `tests/system/tls.test.ts`, `tests/system/compose.test.ts`, `tests/system/support/proxy-probe.mjs` | S | [P] M2.1 | done |
| T-161 | Separate memories for IPv4 and IPv6 in the rate limiter (DG-4) | NR-009 | T-015 | `platform/http/rate-limit.ts`, `platform/http/rate-limit.test.ts` | S | [P] M2.1 | done |
| T-163 | Each Markdown parse in a process of its own, and the code for HTML that is too large (F-23, F-25) | NR-010, R-018 | T-050 | `platform/markdown/{thread,thread.test,render.worker,render.worker.test,pipeline,pipeline.test}.ts`, `tests/system/markdown-process.test.ts` | M | [P] M2.1 | done |
| T-165 | Own connections for pg-boss, and 30 seconds for the stop of `worker` (F-7, F-6) | NR-016, NR-020 | T-038, T-040, T-141 | `worker/run.ts`, `platform/db/index.ts`, `platform/db/index.test.ts`, `compose.yaml`, `tests/integration/boss-pool.test.ts`, `tests/system/compose.test.ts` | S | [P] M2.1 | done |
| T-168 | The eight handler and page stubs in the table of this file (IF-4) | NR-021 | T-139, T-040 | `specs/tasks.md`, `tools/stubs/check.test.ts` | S | [P] M2.1 | done |
| T-170 | Two unstable browser checks: contrast of the inbox item, and pages that lose files when the network changes | NR-001, NR-019 | T-023, T-093 | `tests/a11y/inbox-item-height.spec.ts`, `tests/a11y/support/axe.ts`, `tests/e2e/support/{navigation,theme,test}.ts`, `tests/e2e/support/harness.spec.ts` | S | [P] M2.1 | done |
| T-171 | Refusal page: GitHub shows its account picker, and the unused link text goes | R-002, NR-003 | T-030, T-029, T-016 | `features/auth/ui/sign-in/{github-link,sign-in-button}.tsx`, `features/auth/ui/access-denied/{access-denied,access-denied.test}.tsx`, `app/auth/github/start/route.ts`, `features/auth/infrastructure/github-oauth.ts`, `tests/integration/sign-in.test.ts`, `messages/en.json`, `i18n/messages.gen.ts`, `specs/api/openapi.yaml`, `platform/http/api-types.gen.ts`, `tests/integration/sign-in-start.test.ts`, `tests/support/route-inventory.ts`, `tests/unit/route-inventory.test.ts` | S | [P] M2.1 | done |
| T-173 | Logo: sign-in, refusal page, sidebar and browser tab | NR-025, R-001, R-044, NR-001, NR-003 | T-030, T-034, T-171 | `components/devboard/{logo,logo.test}.tsx`, `components/devboard/{app-shell,app-shell.test}.tsx`, `components/ui/{sidebar,sidebar.test}.tsx`, `features/auth/ui/sign-in/{wordmark,sign-in.test}.tsx`, `app/icon.svg`, `app/favicon.ico`, `tests/support/route-inventory.ts`, `app/(owner)/layout.tsx` | S | [P] M2.1 | done |
| T-042 | Installation tokens and permission check | R-003, NR-007 | T-032, T-041, T-021, T-025 | `platform/github/{app-jwt,tokens}.ts`, `platform/github/tokens.test.ts`, `tests/integration/no-token-at-rest.test.ts` | M | [P] M2.2 | done |
| T-043 | GitHub gateway: Octokit, validators, retries, answer schemas | R-031, NR-005, NR-016 | T-042, T-139 | `platform/github/{gateway,validators,schemas}.ts`, `platform/github/{breaker,budget}/index.ts`, `platform/github/probe.ts`, `platform/github/gateway.test.ts` | M | [P] M2.3 | done |
| T-164 | Wide tables of repository files scroll in a box of their own (DG-5) | NR-019, NR-025, NR-010 | T-163, T-036 | `platform/markdown/`, `components/devboard/prose.tsx`, `components/devboard/prose.test.tsx`, `tests/a11y/prose-table.spec.ts` | S | [P] M2.2 | done |
| T-044 | Circuit breaker: test on 2, then 3 more healthy apps, full and partial pauses (RF-1) | R-032 | T-043, T-025 | `platform/github/breaker/` | M | [P] M2.4 | done |
| T-045 | Budget, shares, backoff | R-037, NR-005, R-042, R-032 | T-043, T-025, T-113, T-159 | `platform/github/budget/`, `tests/integration/budget.test.ts`, `platform/github/gateway.test.ts`, `platform/github/gateway.ts` | M | [P] M2.4 | done |
| T-046 | Next attempt after a failure, sync error state (RF-1) | R-032, R-036 | T-044, T-139 | `features/sync/domain/{retry,error-state}.ts`, `features/sync/domain/retry.test.ts` | S | [P] M2.5 | done |
| T-048 | REST reads: repository, issues, releases, milestones, contents | R-010, R-018, R-021, R-024, R-027 | T-043 | `platform/github/reads/` | M | [P] M2.4 | done |
| T-049 | GraphQL read for owner responses and first-time contributors | R-027, R-030, NR-016 | T-048 | `platform/github/graphql/` | M | [P] M2.5 | done |
| T-050 | Markdown pipeline with sanitiser, limits and parse thread | NR-010, NR-018 | T-026, T-010 | `platform/markdown/` | M | [P] M2.1 | done |
| T-051 | Repository documents: find, fetch by blob SHA, store source and HTML | R-018, R-019, R-020, NR-010, R-021 | T-048, T-050, T-139, T-031, T-162, T-172 | `features/repo-content/infrastructure/documents.ts`, `features/repo-content/application/ports/store-documents.ts`, `tests/integration/documents.test.ts` | S | [P] M2.7 | done |
| T-052 | Store transaction with generations | NR-016, R-007, R-008, R-021 | T-026, T-031, T-048, T-159, T-162 | `features/sync/infrastructure/store.ts`, `tests/integration/{store,store-updates}.test.ts` | M | [P] M2.5 | done |
| T-172 | GraphQL read of the default branch: last commit, number of commits, open issues, IDs of the known files | R-010, R-011, R-018 | T-048, T-049 | `platform/github/graphql/{repository,repository.test}.ts` | S | [P] M2.6 | done |
| T-148 | Spike: pg-boss 12 with typed jobs, no stored error text, and the queue policies | NR-013 | T-025, T-012 | `docs/spikes/pg-boss.md` | S | [P] M2.1 | done |
| T-037 | pg-boss and `defineJob()` | NR-013, NR-016 | T-025, T-012, T-148, T-031 | `platform/jobs/`, `tests/integration/jobs.test.ts` | M | [P] M2.2 | done |
| T-038 | Worker process: lock, standby, shutdown, `/healthz` | R-033, NR-020, NR-016 | T-037, T-012 | `worker/main.ts`, `worker/lock.ts`, `worker/health.ts`, `worker/tick-clock.ts`, `worker/{heartbeat,register,metrics}.ts`, `tests/integration/worker-start.test.ts`, `tests/integration/worker-lock.test.ts` | M | [P] M2.3 | done |
| T-040 | Queue registration with one stub handler per queue | R-033, NR-016 | T-038, T-139 | `worker/register.ts`, `worker/handlers/`, `worker/register.test.ts`, `tests/integration/worker-queues.test.ts` | S | [P] M2.4 | done |
| T-141 | TLS between every running service and PostgreSQL | NR-024 | T-152, T-038 | `tests/system/tls-services.test.ts`, `compose.yaml` | S | [P] M2.4 | done |
| T-153 | Connect the gateway: budget, breaker, test requests, pause records, token requests | R-032, R-037, NR-005 | T-043, T-044, T-045, T-165, T-151 | `platform/github/{gateway,probe,tokens}.ts`, `tests/integration/gateway.test.ts`, `worker/context.ts`, `worker/run.ts`, `platform/github/gateway.test.ts`, `tools/coverage/critical-paths.json`, `platform/github/breaker/`, `tests/integration/github-stop.test.ts` | M | [P] M2.5 | done |
| T-156 | Schema: `last_attempt_at` and `last_full_sync_at` of an app (RF-1) | R-032, R-031, NR-017 | T-026 | `db/migrations/*_sync_attempts/`, `platform/db/schema/core.ts`, `tests/integration/schema-sync-attempts.test.ts` | S | [P] M2.1 | done |
| T-162 | Schema: `renderer_version` and `warning_code` of a release (E-2) | R-021, NR-010, NR-017 | T-026, T-156, T-027 | `db/migrations/*_release_notes/`, `platform/db/schema/content.ts`, `tests/integration/schema-release-notes.test.ts`, `platform/db/migration-names.ts`, `tests/factories/index.ts` | S | [P] M2.2 | done |
| T-167 | Catalogue: empty states in two parts, a neutral source text, texts for files that cannot be processed (E-3, E-4, F-25) | NR-018, R-004, R-018, R-019, R-021, R-024, R-034 | T-016, T-036, T-164, T-171 | `messages/en.json`, `i18n/`, `specs/requirements.md`, `components/devboard/prose.tsx`, `components/devboard/prose.test.tsx` | S | [P] M2.3 | done |
| T-047 | Slots, tick, order of the apps, attempts between slots, interval change (RF-1) | R-031, R-032, R-045, R-042, R-003 | T-045, T-046, T-040, T-113, T-153, T-156 | `features/sync/domain/slots.ts`, `worker/handlers/tick.ts`, `features/sync/application/{waiting-items.ts,ports/change-interval.ts}`, `features/sync/domain/slots.test.ts`, `tests/integration/tick.test.ts`, `worker/register.ts`, `worker/register.test.ts`, `tests/integration/tick-review.test.ts`, `worker/github.ts` | M | [P] M2.6 | done |
| T-169 | The worker gives its token back after "Delete all data" | R-039, NR-005 | T-042, T-047, T-153, T-159 | `worker/handlers/tick.ts`, `worker/forget-token.ts`, `platform/github/{tokens,tokens.test,gateway}.ts`, `tests/integration/forget-token.test.ts` | S | [P] M2.7 | done |
| T-054 | Sync runs and items: progress, results, retry | R-005, R-034, R-042 | T-052, T-139, T-047, T-113 | `features/sync/{application/runs.ts,infrastructure/runs.ts}`, `features/sync/application/ports/start-run.ts`, `features/sync/application/waiting-items.ts`, `tests/integration/{sync-runs,sync-runs-left}.test.ts`, `worker/run.ts` | S | [P] M2.7 | done |
| T-150 | Simulation harness; pacing and stop cases | R-031, R-033, R-037, NR-005, R-032 | T-047 | `tests/simulation/{support/,pacing.sim.ts,stop.sim.ts}` | M | [P] M2.7 | todo |
| T-055 | Outage and failing-app simulations: the limit within 10% (RF-1) | R-031, R-032 | T-150, T-046, T-140 | `tests/simulation/{outage,broken}.sim.ts`, `.github/workflows/ci.yml` | M | [P] M2.8 | todo |
| T-157 | Write the result of a sync: success, counted failure, ended by a pause (RF-1) | R-032, R-031, NR-016, R-003 | T-046, T-052, T-156, T-047 | `features/sync/application/record-result.ts`, `tests/integration/record-result.test.ts`, `features/sync/infrastructure/store.ts`, `tests/integration/store.test.ts` | S | [P] M2.7 | done |
| T-053 | `app-sync` job | R-031, R-034, NR-015, R-042, R-032, R-018, R-012, R-003, NR-016, R-036 | T-047, T-049, T-051, T-052, T-054, T-113, T-157, T-172 | `worker/handlers/app-sync.ts`, `features/sync/application/sync-app.ts`, `features/sync/application/ports/queue-app.ts`, `platform/github/graphql/{repository,repository.test}.ts`, `tests/integration/app-sync.test.ts` | M | [P] M2.8 | done |
| T-057 | Restart and conditional-request tests | R-033, R-031, NR-016 | T-053, T-150 | `tests/integration/restart.test.ts` | S | [P] M2.9 | todo |
| T-158 | Heartbeat, and closing of pause rows that a killed worker left open | R-033, NR-016 | T-038 | `worker/heartbeat.ts`, `worker/worker-stop.ts`, `tests/integration/heartbeat.test.ts` | S | [P] M2.4 | done |
| T-039 | Recording of worker stops (RF-3) | R-033 | T-158, T-159 | `worker/worker-stop.ts`, `tests/integration/worker-stop.test.ts` | S | [P] M2.5 | done |
| T-056 | Two-worker test | R-033, NR-016 | T-039, T-053 | `tests/integration/two-workers.test.ts`, `worker/lock.ts`, `tests/integration/worker-lock.test.ts` | S | [P] M2.9 | done |
| T-064 | Hide and unhide API | R-007 | T-052, T-028, T-053 | `app/api/v1/apps/[appId]/route.ts`, `features/portfolio/application/visibility.ts`, `tests/integration/visibility.test.ts`, `platform/jobs/send.ts` | S | M3.1 | done |
| T-066 | Purge transaction | R-008, NR-013, NR-004, NR-023 | T-064, T-031, T-027, T-033 | `features/portfolio/application/purge.ts`, `app/api/v1/apps/[appId]/purge/`, `features/portfolio/application/ports/delete-app-data.ts`, `tests/integration/purge.test.ts` | M | M3.2 | done |
| T-058 | `installation-reconcile`: new grants, revoked access, suspended App | R-006, R-003, NR-013, R-042, R-004, R-032 | T-053, T-113, T-042, T-066 | `worker/handlers/installation-reconcile.ts`, `features/onboarding/application/reconcile.ts`, `tests/integration/reconcile.test.ts` | M | M3.3 | done |
| T-059 | Connection API and return from the installation | R-003, NR-008 | T-058, T-028, T-011, T-171 | `app/api/v1/github-connection/`, `app/github/setup/`, `tests/integration/connection-api.test.ts`, `app/api/_route/{define-route,define-route.test}.ts`, `app/api/_route/guards/owner.ts`, `specs/api/openapi.yaml`, `platform/http/api-types.gen.ts` | S | [P] M3.4 | done |
| T-060 | Import preview and import | R-004, R-005, R-006, R-042 | T-054, T-058, T-113 | `app/api/v1/{import-preview,imports}/`, `features/onboarding/application/import.ts`, `features/trends/application/snapshots.ts`, `features/trends/application/ports/snapshot.ts`, `tests/integration/import.test.ts` | M | [P] M3.4 | todo |
| T-061 | Onboarding step Connect with Stepper | R-003, R-004 | T-059, T-036, T-034, T-144, T-007, T-173 | `app/(owner)/onboarding/page.tsx`, `features/onboarding/ui/{connect-step,stepper}.tsx`, `features/onboarding/ui/slots/`, `features/onboarding/ui/connect-step.test.tsx` | S | [P] M3.5 | done |
| T-062 | Onboarding step Scope | R-004 | T-060, T-061, T-167 | `features/onboarding/ui/scope-step.tsx`, `features/onboarding/ui/slots/scope.tsx`, `features/onboarding/ui/scope-step.test.tsx` | M | M3.6 | todo |
| T-063 | Onboarding step Import with progress | R-005 | T-062 | `features/onboarding/ui/import-step.tsx`, `features/onboarding/ui/slots/import.tsx`, `features/onboarding/ui/import-step.test.tsx` | S | M3.7 | todo |
| T-065 | Load test: import of 100 repositories | R-005, NR-005 | T-060, T-024, T-163 | `tests/load/import-100.ts` | S | [P] M3.5 | todo |
| T-067 | Excluded repositories API and re-import | R-008, R-006 | T-066, T-060 | `app/api/v1/excluded-repositories/`, `features/onboarding/application/readmit.ts`, `tests/integration/excluded.test.ts` | S | [P] M3.5 | todo |
| T-068 | Races of purge with sync and reconcile | R-008, R-006, NR-013 | T-066, T-058 | `tests/integration/purge-races.test.ts` | S | [P] M3.4 | todo |
| T-069 | Status rules | R-011 | T-026 | `features/portfolio/domain/status.ts`, `features/portfolio/domain/status.test.ts` | S | M4.1 | done |
| T-070 | Attention score, breakdown, flag, tie-breaks | R-013, R-015 | T-069 | `features/portfolio/domain/attention.ts`, `features/portfolio/domain/attention.test.ts` | S | M4.2 | done |
| T-071 | Overview query and `GET /v1/apps` | R-010, R-013, NR-004, R-032, R-036 | T-070, T-028, T-027, T-046 | `app/api/v1/apps/route.ts`, `features/portfolio/{application/list.ts,infrastructure/overview.ts}`, `tests/integration/overview.test.ts`, `tests/integration/attention.test.ts` | M | M4.3 | done |
| T-072 | Score breakdown popover (A-UX13) | R-014 | T-071, T-008, T-036 | `app/api/v1/apps/[appId]/attention/`, `components/devboard/attention-score.tsx`, `components/devboard/attention-score.test.tsx` | S | [P] M4.4 | done |
| T-149 | Spike: rows that grow in a virtualised native table | R-010 | T-071, T-036 | `docs/spikes/overview-table.md` | S | [P] M4.4 | done |
| T-073 | Overview table, wide and compact, virtualised with sticky header | R-010, NR-004, NR-001, R-042 | T-071, T-072, T-036, T-149, T-034, T-113, T-009 | `app/(owner)/page.tsx`, `features/portfolio/ui/overview-table/`, `features/portfolio/ui/slots/`, `components/devboard/attention-score.tsx`, `components/devboard/attention-score.test.tsx`, `components/ui/table.tsx`, `tests/e2e/overview-table.spec.ts` | M | M4.5 | done |
| T-076 | Toolbar: search, status filter, sort, URL state | R-013, R-016 | T-073 | `features/portfolio/ui/toolbar/`, `features/portfolio/domain/{search,url-state}.ts`, `features/portfolio/ui/slots/toolbar.tsx`, `features/portfolio/domain/search.test.ts` | M | [P] M4.6 | done |
| T-077 | App actions menu, hide with Undo | R-007 | T-064, T-036, T-073 | `components/devboard/app-actions-menu.tsx`, `features/portfolio/ui/use-hide-app.ts`, `features/portfolio/ui/slots/row-actions.tsx`, `features/portfolio/ui/use-hide-app.test.tsx` | M | [P] M4.6 | done |
| T-075 | App cards below 768 px | R-010, NR-019 | T-073, T-077 | `components/devboard/app-card.tsx`, `features/portfolio/ui/overview-cards/`, `features/portfolio/ui/slots/cards.tsx`, `components/devboard/app-card.test.tsx` | S | M4.7 | todo |
| T-074 | Attention strip, signals, filter "Needs attention", page states | R-010, R-015, R-007 | T-073, T-046, T-076, T-075 | `components/devboard/attention-strip.tsx`, `features/portfolio/ui/overview-states/`, `features/portfolio/ui/slots/{strip,states}.tsx` | M | M4.8 | todo |
| T-078 | Header of the app page with visible dates | R-017, R-036, R-007, R-034 | T-071, T-077, T-017 | `app/(owner)/apps/[owner]/[repo]/layout.tsx`, `features/app-detail/ui/header.tsx`, `features/app-detail/application/get-app.ts`, `app/(owner)/apps/[owner]/[repo]/_header-slots/`, `features/app-detail/ui/header.test.tsx`, `tests/integration/app-detail.test.ts`, `app/(owner)/apps/[owner]/[repo]/(tabs)/page.tsx`, `app/(owner)/_slots/refresh-action.tsx`, `components/devboard/{app-actions-menu,app-actions-menu.test}.tsx`, `components/ui/{card,dropdown-menu,table}.test.tsx`, `features/portfolio/ui/{use-hide-app.ts,use-hide-app.test.tsx,visibility-changes.ts}`, `features/portfolio/ui/overview-table/use-app-list.ts`, `features/portfolio/ui/command-palette/command-palette.test.tsx`, `platform/http/{client,client.test,security-headers.test}.ts`, `proxy.ts`, `tests/a11y/app-header.spec.ts`, `tests/e2e/{app-header,top-bar}.spec.ts`, `tests/e2e/support/apps.ts`, `tests/integration/host-check.test.ts`, `tools/stubs/stubs.json` | M | [P] M5.1 | done |
| T-079 | Tabs, routes and error states of the app page | R-017 | T-078, T-144 | `app/(owner)/apps/[owner]/[repo]/(tabs)/`, `features/app-detail/ui/tabs.tsx`, `app/(owner)/apps/[owner]/[repo]/_slots/`, `features/app-detail/ui/tabs.test.tsx` | S | [P] M5.2 | todo |
| T-080 | `.devboard.yml` | R-012, NR-010 | T-051, T-069, T-078, T-071 | `features/repo-content/domain/devboard-config.ts`, `app/(owner)/apps/[owner]/[repo]/_header-slots/config-warning.tsx`, `features/repo-content/ui/config-warning.tsx`, `features/repo-content/application/ports/app-settings.ts`, `features/repo-content/domain/devboard-config.test.ts`, `tests/integration/devboard-config.test.ts`, `features/repo-content/infrastructure/documents.ts`, `tests/integration/documents.test.ts` | M | [P] M5.2 | todo |
| T-081 | Roadmap | R-018 | T-051, T-079, T-167 | `features/repo-content/domain/roadmap.ts`, `features/repo-content/ui/roadmap.tsx`, `app/(owner)/apps/[owner]/[repo]/_slots/roadmap.tsx`, `features/repo-content/domain/roadmap.test.ts`, `tests/integration/milestones.test.ts` | M | [P] M5.3 | todo |
| T-082 | User journeys | R-019 | T-051, T-079, T-167 | `features/repo-content/domain/journeys.ts`, `features/repo-content/ui/journeys.tsx`, `app/(owner)/apps/[owner]/[repo]/_slots/journeys.tsx`, `features/repo-content/domain/journeys.test.ts` | S | [P] M5.3 | todo |
| T-083 | Workflow stage timeline | R-020 | T-051, T-079, T-080, T-099 | `features/repo-content/domain/workflow-state.ts`, `components/devboard/stage-timeline.tsx`, `app/(owner)/apps/[owner]/[repo]/_slots/stage.tsx`, `features/repo-content/domain/workflow-state.test.ts`, `features/repo-content/infrastructure/documents.ts`, `tests/integration/documents.test.ts`, `features/portfolio/infrastructure/overview.ts`, `tests/integration/overview.test.ts` | S | [P] M5.3 | todo |
| T-084 | Releases tab | R-021 | T-050, T-079, T-053, T-167 | `features/app-detail/ui/releases.tsx`, `features/app-detail/infrastructure/releases.ts`, `app/(owner)/apps/[owner]/[repo]/_slots/releases.tsx`, `features/app-detail/ui/releases.test.tsx`, `eslint.config.mjs`, `tools/eslint-rules/config.test.ts` | S | [P] M5.3 | todo |
| T-085 | Package detection and registry client | R-022, NR-012 | T-051, T-032, T-139 | `features/packages/{domain,infrastructure}/` | M | [P] M5.1 | done |
| T-088 | `app-enrich`: contributors and daily snapshots | R-024, R-026 | T-053, T-048, T-060 | `worker/handlers/app-enrich.ts`, `features/trends/application/snapshots.ts`, `features/trends/application/contributors.ts`, `worker/handlers/daily-snapshot.ts`, `features/trends/application/closed-items.ts`, `tests/integration/snapshots.test.ts`, `features/trends/application/ports/snapshot.ts`, `features/trends/domain/contributor-count.ts`, `platform/jobs/{define-job,queues,queues.test,settings}.ts`, `tests/integration/{contributors,jobs}.test.ts`, `worker/{register,register.test}.ts` | M | [P] M5.1 | done |
| T-086 | Version lookup inside `app-enrich`, and the rule for private repositories | R-023, R-022 | T-085, T-053, T-088 | `features/packages/application/{lookup.ts,ports/refresh-versions.ts}`, `tests/integration/package-lookup.test.ts` | S | [P] M5.2 | todo |
| T-087 | Packages card | R-022, R-023 | T-086, T-079 | `features/packages/ui/`, `app/(owner)/apps/[owner]/[repo]/_slots/packages.tsx` | S | [P] M5.3 | todo |
| T-089 | Star history backfill | R-025, R-008 | T-088, T-068, T-066, T-139 | `worker/handlers/star-backfill.ts`, `features/trends/{domain,infrastructure}/stars.ts`, `tests/integration/purge-backfill-race.test.ts`, `features/trends/application/ports/queue-backfill.ts`, `features/trends/domain/stars.test.ts`, `tests/integration/star-backfill.test.ts` | M | [P] M5.2 | todo |
| T-090 | Community tab | R-024 | T-079, T-088, T-049, T-143, T-167 | `features/app-detail/ui/community.tsx`, `features/app-detail/infrastructure/activity.ts`, `app/(owner)/apps/[owner]/[repo]/_slots/community.tsx`, `features/app-detail/ui/community.test.tsx` | M | [P] M5.3 | todo |
| T-091 | Trend charts with table view | R-025, R-026, NR-001 | T-089, T-079, T-146 | `features/trends/ui/`, `features/trends/application/series.ts`, `app/(owner)/apps/[owner]/[repo]/_slots/trends.tsx` | M | [P] M5.3 | todo |
| T-092 | Rules for waiting items and first-time contributors | R-027 | T-049, T-052, T-139, T-053, T-088 | `features/inbox/domain/{waiting,first-time}.ts`, `features/inbox/application/ports/waiting.ts`, `features/inbox/domain/waiting.test.ts`, `tests/integration/waiting-after-sync.test.ts`, `features/inbox/application/first-time.ts`, `worker/handlers/app-enrich.ts`, `tests/integration/first-time.test.ts`, `tools/fake-github/{graphql,graphql.test,graphql-schema}.ts` | S | [P] M6.1 | todo |
| T-093 | InboxItem and its skeleton; measure and correct the heights (RF-6) | R-028, NR-002 | T-036, T-016, T-023 | `components/devboard/{inbox-item,inbox-item-skeleton}.tsx`, `tests/a11y/inbox-item-height.spec.ts`, `components/devboard/inbox-item.test.tsx` | M | [P] M6.1 | done |
| T-094 | Inbox query and `GET /v1/inbox-items` | R-027, R-028, NR-004 | T-092, T-028, T-027, T-071 | `app/api/v1/inbox-items/route.ts`, `features/inbox/{application/list.ts,infrastructure/list.ts}`, `tests/integration/inbox.test.ts` | M | M6.2 | todo |
| T-095 | Inbox page: filters, list, empty states | R-028, R-042 | T-093, T-094, T-113, T-034 | `app/(owner)/inbox/`, `features/inbox/ui/{list,filters}/`, `features/inbox/ui/slots/`, `app/(owner)/_slots/inbox-badge.tsx`, `features/inbox/ui/*.test.tsx` | M | M6.3 | todo |
| T-096 | Time to first response | R-030 | T-092, T-094, T-091, T-095, T-079 | `features/inbox/domain/median.ts`, `features/inbox/ui/response-time.tsx`, `features/inbox/infrastructure/response-time.ts`, `features/inbox/ui/slots/response-time.tsx`, `app/(owner)/apps/[owner]/[repo]/_slots/response-time.tsx`, `features/inbox/domain/median.test.ts` | M | [P] M6.4 | todo |
| T-097 | Dismiss and restore (Could; first to be dropped) | R-029 | T-095 | `app/api/v1/inbox-items/[itemId]/dismissal/`, `features/inbox/ui/dismiss/`, `features/inbox/ui/slots/dismiss.tsx`, `tests/integration/dismissal.test.ts` | S | [P] M6.4 | todo |
| T-099 | `GET /v1/sync-status` and the freshness clock | R-036, R-005, R-034, R-032, R-003 | T-054, T-046, T-017, T-034, T-060 | `app/api/v1/sync-status/`, `features/sync/ui/use-freshness.ts`, `app/(owner)/_slots/freshness.tsx`, `tests/integration/sync-status.test.ts`, `app/(owner)/_slots/freshness.test.tsx`, `components/devboard/freshness-indicator.tsx`, `features/portfolio/application/list.ts`, `features/portfolio/infrastructure/overview.ts`, `features/sync/infrastructure/runs.ts`, `features/sync/ui/use-freshness.test.tsx`, `tests/e2e/top-bar.spec.ts`, `tests/integration/run-history.test.ts` | M | [P] M7.1 | done |
| T-098 | Inbox: load error and "apps failed to sync" | R-028 | T-095, T-099 | `features/inbox/ui/states/`, `features/inbox/ui/slots/states.tsx` | S | [P] M7.2 | todo |
| T-100 | Refresh API: start, progress, retry | R-034, R-032 | T-054, T-047, T-028, T-044 | `app/api/v1/sync-runs/`, `tests/integration/refresh.test.ts`, `platform/jobs/web-jobs.ts`, `tests/integration/web-jobs.test.ts` | S | [P] M7.1 | done |
| T-101 | Sync center S6 and the stale banner of S2, S3 and S4 | R-034, R-036, R-003 | T-099, T-100, T-034, T-073, T-079, T-095, T-077, T-078, T-167, T-106 | `features/sync/ui/sync-center/`, `features/sync/ui/stale-banner/`, `app/(owner)/_slots/{sync-center,stale-banner}.tsx`, `app/(owner)/_slots/refresh-all.tsx`, `app/(owner)/_slots/refresh-action.tsx`, `app/(owner)/page.tsx`, `app/(owner)/_slots/command-palette-actions.tsx` | M | [P] M7.2 | todo |
| T-102 | Webhook intake | R-035, NR-009, NR-023 | T-053, T-058, T-015, T-100, T-033, T-011 | `app/api/webhooks/github/`, `features/sync/application/webhooks.ts`, `tests/integration/webhooks.test.ts` | M | [P] M7.2 | done |
| T-103 | Settings and rate-limit API | R-045, R-037, NR-016, R-039 | T-045, T-028, T-047, T-031, T-157 | `app/api/v1/{settings,rate-limits}/`, `features/settings/application/settings.ts`, `tests/integration/settings-api.test.ts` | S | [P] M7.1 | done |
| T-104 | Settings › Sync and Appearance, BudgetMeter | R-045, R-041 | T-103, T-035, T-034, T-144 | `app/(owner)/settings/{layout.tsx,sync/,appearance/page.tsx}`, `components/devboard/budget-meter.tsx`, `features/settings/ui/sync/`, `app/(owner)/settings/{apps,account}/page.tsx`, `app/(owner)/settings/account/_slots/` | M | [P] M7.2 | todo |
| T-105 | Settings › Apps: visible, hidden and purged apps, purge dialog, unknown result | R-007, R-008, R-009 | T-067, T-077, T-104, T-008 | `app/(owner)/settings/apps/`, `features/settings/ui/apps/` | M | [P] M7.3 | todo |
| T-106 | Command palette | R-044, R-007 | T-034, T-071, T-077, T-100, T-035 | `features/portfolio/ui/command-palette/`, `app/(owner)/_slots/command-palette.tsx`, `app/(owner)/_slots/{command-palette-actions,command-palette.test}.tsx`, `app/(owner)/layout.test.tsx`, `tests/a11y/command-palette.spec.ts`, `tests/e2e/command-palette.spec.ts` | M | [P] M7.2 | done |
| T-107 | Keyboard shortcuts and their dialog | R-044, NR-001 | T-106, T-104, T-101 | `components/devboard/shortcut-dialog.tsx`, `lib/shortcuts.ts`, `app/(owner)/_slots/shortcuts.tsx`, `app/(owner)/settings/appearance/{shortcuts-switch,page}.tsx`, `lib/shortcuts.test.ts`, `app/(owner)/_slots/command-palette-actions.tsx` | S | [P] M7.3 | todo |
| T-108 | Error pages S8 | R-044, R-007, NR-014 | T-036, T-064, T-012, T-078 | `app/not-found.tsx`, `app/error.tsx`, `app/global-error.tsx`, `features/app-detail/ui/not-available.tsx`, `tests/component/error-pages.test.tsx`, `platform/logging/{serialiser,serialiser.test}.ts`, `tests/integration/error-reference.test.ts`, `app/(owner)/apps/[owner]/[repo]/layout.tsx` | S | [P] M7.1 | todo |
| T-112 | Sign-out | R-038, NR-023 | T-028, T-034, T-145, T-033 | `app/api/v1/session/`, `features/auth/ui/sign-out.tsx`, `app/(owner)/_slots/owner-menu.tsx`, `tests/integration/sign-out.test.ts` | S | [P] M7.1 | done |
| T-155 | "Sign out everywhere": endpoint and notice cookie | R-046, NR-008, NR-023 | T-028, T-030, T-033, T-112, T-031 | `app/api/v1/sessions/`, `features/auth/application/sign-out-everywhere.ts`, `tests/integration/sign-out-everywhere.test.ts` | S | [P] M7.2 | done |
| T-154 | Settings › Account: GitHub connection, sign-out and "Sign out everywhere" | R-003, R-038, R-046 | T-059, T-104, T-112, T-155 | `app/(owner)/settings/account/_slots/{connection,sign-out}.tsx`, `features/onboarding/ui/connection-card.tsx`, `features/auth/ui/sign-out-everywhere.tsx`, `features/onboarding/ui/connection-card.test.tsx`, `features/auth/ui/sign-out-everywhere.test.tsx` | S | [P] M7.3 | todo |
| T-109 | "Delete all data" transaction with the wall-clock deadline (RF-4) | R-039, NR-013, NR-023 | T-031, T-066, T-037, T-058, T-060, T-102, T-086, T-089, T-113, T-033, T-103, T-155, T-097, T-059, T-067, T-158, T-169 | `features/settings/application/delete-all.ts`, `app/api/v1/instance/deletion/route.ts`, `tests/integration/delete-all.test.ts` | M | [P] M8.1 | todo |
| T-110 | Deletion result without a session | R-040, NR-008, NR-009 | T-109 | `app/api/v1/instance/deletion/[deletionId]/`, `tests/integration/deletion-result.test.ts`, `tests/unit/lock-inventory.test.ts`, `platform/db/instance-lock.ts`, `tests/integration/instance-lock.test.ts` | S | [P] M8.2 | todo |
| T-111 | Delete dialog, unknown result, notice on S0 | R-039, R-040 | T-110, T-104, T-030 | `app/(owner)/settings/account/_slots/delete-all.tsx`, `features/settings/ui/delete-all/` | M | M8.3 | todo |
| T-114 | Nightly totals and retention (RF-2) | R-042, NR-013 | T-113, T-040, T-047, T-026, T-159, T-162 | `worker/handlers/maintenance.ts`, `features/usage/application/totals.ts`, `features/usage/infrastructure/totals.ts`, `db/migrations/*_totals_done/`, `tests/integration/{maintenance,maintenance-clock}.test.ts`, `platform/db/schema/content.ts`, `platform/db/migration-names.ts`, `worker/register.ts`, `worker/register.test.ts` | M | [P] M8.1 | done |
| T-115 | Freshness checks with exclusions | R-043 | T-044, T-039, T-047, T-139, T-113 | `features/usage/infrastructure/freshness.ts`, `features/usage/application/ports/record-freshness.ts`, `tests/integration/freshness-metric.test.ts` | S | [P] M8.1 | done |
| T-116 | Documented metric queries | R-043 | T-114, T-115 | `docs/operations/metrics.md`, `tests/integration/metric-queries.test.ts` | S | [P] M8.2 | done |
| T-117 | Leak test over every table, index and schema | NR-013, R-008, R-039, R-006 | T-068, T-109, T-114, T-089, T-086, T-058 | `tests/integration/leak.test.ts` | M | [P] M8.2 | todo |
| T-118 | Full-size deletion and purge on the reference host | R-039, NR-004 | T-109, T-027, T-022 | `tests/system/full-size-delete.test.ts` | M | [P] M8.2 | todo |
| T-121 | Encrypted backup, restore and re-purge | NR-022, NR-013, NR-024 | T-022, T-066, T-141, T-109, T-027, T-165 | `ops/backup/`, `db/after-restore.ts`, `compose.yaml`, `tests/system/restore.test.ts`, `Dockerfile` | M | [P] M8.2 | todo |
| T-119 | Worker metrics and example alerts | NR-020, NR-023 | T-053, T-022 | `worker/metrics.ts`, `ops/prometheus/`, `worker/health.ts`, `worker/metrics.test.ts`, `tests/system/alerts.test.ts`, `tests/integration/worker-metrics.test.ts` | S | [P] M9.1 | done |
| T-166 | Limits for memory and processes of each service (F-17) | NR-020 | T-065, T-121, T-163, T-165, T-160 | `compose.yaml`, `tests/system/compose.test.ts` | S | [P] M9.1 | todo |
| T-120 | Log test over every container, with Caddy's filter | NR-014, NR-023 | T-022, T-111, T-105, T-121, T-119, T-109, T-102, T-112, T-155 | `tests/system/logs.test.ts` | M | [P] M9.2 | todo |
| T-122 | E2E J1 | R-001, R-002, R-003, R-004, R-005, R-007, R-008, R-038, R-039, NR-021, R-042, R-046 | T-063, T-105, T-111, T-112, T-023, T-113, T-154 | `tests/e2e/j1-onboarding.spec.ts`, `tests/e2e/support/events.ts` | M | [P] M9.1 | todo |
| T-123 | E2E J2 | R-010, R-012, R-013, R-014, R-016, R-042, NR-021 | T-074, T-075, T-076, T-072, T-077, T-080, T-122 | `tests/e2e/j2-overview.spec.ts` | S | [P] M9.2 | todo |
| T-124 | E2E J4 and J5 | R-028, R-030, R-034, R-035, R-036, R-044, R-045, NR-021, R-042, R-027 | T-096, T-098, T-101, T-104, T-102, T-107, T-108, T-023, T-123, T-115 | `tests/e2e/j4-inbox.spec.ts`, `tests/e2e/j5-sync.spec.ts` | M | M9.3 | todo |
| T-130 | Two-hour soak with 50 apps | R-031, R-037, NR-005 | T-119, T-101, T-115, T-022, T-055, T-166 | `tests/system/soak.ts`, `.github/workflows/soak.yml` | S | [P] M9.2 | todo |
| T-131 | Availability test: GitHub, worker and database down | NR-015, R-032, R-036, NR-004 | T-124 | `tests/system/availability.test.ts` | S | [P] M9.4 | todo |
| T-134 | `pnpm github:register` with a local stand-in | R-003, NR-007 | T-041, T-020, T-021 | `tools/github-app/register.ts`, `tools/fake-github/{server,manifest}.ts`, `tools/github-app/register.test.ts` | S | [P] M9.1 | done |
| T-136 | Checks with the real GitHub (needs a person and a test GitHub App) | R-002, R-003, R-005, R-025, R-031, R-035 | T-134, T-124 | `docs/reports/live-github-check.md` | M | [P] M9.4 | todo |
| T-138 | Supply chain and image checks | NR-021 | T-003, T-022, T-140, T-121, T-124 | `.github/workflows/release.yml`, `.trivyignore`, `pnpm-workspace.yaml`, `tests/unit/supply-chain.test.ts`, `Dockerfile`, `tests/unit/contract-complete.test.ts` | S | [P] M9.4 | todo |
| T-132 | Clean-machine start | NR-020 | T-022, T-030, T-038, T-041, T-138 | `tests/system/clean-start.sh`, `.github/workflows/clean-start.yml` | S | [P] M9.5 | todo |
| T-133 | README and operating guide | NR-020, NR-022, R-004, R-043 | T-116, T-121, T-132, T-134, T-105 | `README.md`, `docs/operations/{install,backup,security,updates}.md`, `tests/unit/readme.test.ts` | M | M9.6 | todo |
| T-142 | E2E J3 | R-017, R-018, R-019, R-021, R-024, R-026, NR-010, NR-021 | T-091, T-090, T-087, T-084, T-080, T-081, T-082, T-083, T-096, T-023 | `tests/e2e/j3-app-detail.spec.ts` | S | [P] M9.1 | todo |
| T-125 | Network capture | R-043, NR-012, R-023 | T-122, T-123, T-124, T-022, T-142 | `tests/system/network.test.ts`, `compose.network.yaml` | M | [P] M9.4 | todo |
| T-126 | Accessibility scan of all screens and states, focus test | NR-001, R-041 | T-122, T-123, T-124, T-142 | `tests/a11y/screens/` | M | [P] M9.4 | todo |
| T-127 | Engines, widths and languages | NR-019, NR-018 | T-122, T-123, T-124, T-142 | `tests/e2e/responsive.spec.ts`, `tests/e2e/unicode.spec.ts` | S | [P] M9.4 | todo |
| T-128 | Visual regression and layout shift | NR-025, NR-002, R-028 | T-122, T-123, T-124, T-142, T-173 | `tests/visual/screens/`, `tests/e2e/layout-shift.spec.ts` | M | [P] M9.4 | todo |
| T-129 | Lighthouse, bundle and load results | NR-002, NR-003, NR-004 | T-123, T-124, T-024, T-142, T-140, T-055 | `lighthouserc.json`, `.github/workflows/ci.yml`, `tests/load/api.ts` | M | [P] M9.4 | todo |
| T-135 | ASVS Level 2 pass | NR-006 | T-126, T-120, T-117, T-125, T-138, T-133, T-141, T-142 | `specs/security/asvs-l2.md`, `tests/unit/asvs.test.ts` | M | M9.7 | todo |
| T-137 | Manual accessibility and device checks (needs a person) | NR-001, NR-019 | T-126 | `docs/reports/manual-a11y-check.md` | M | [P] M9.5 | todo |

## Wiring

Every shared entry point, the parts that others build for it, and the task that connects them. A part counts as done only when the named test passes through the real entry point. A script checks each row: the connecting task declares the file, comes after the builder, and names the test.

| Entry point | Part | Built by | Connected by | File | Test |
|---|---|---|---|---|---|
| `app/api/_route/define-route.ts` | Request IDs and request log | T-012 | T-014 | `app/api/_route/define-route.ts` | "each request writes one log line…" |
| `app/api/_route/define-route.ts` | Envelope, body limits, validation, problem details | T-014 | T-014 | `app/api/_route/define-route.ts` | "a success has data and meta.serverTime…" |
| `app/api/_route/define-route.ts` | Rate limits | T-015 | T-015 | `app/api/_route/guards/rate-limit.ts` | "a route made with defineRoute answers 429…" |
| `app/api/_route/define-route.ts` | Owner check, CSRF check | T-028 | T-028 | `app/api/_route/guards/owner.ts` | "a route made with defineRoute answers 401…" |
| `app/api/_route/define-route.ts` | `Host` check and headers of signed deliveries | T-011 | T-011 | `app/api/_route/define-route.ts` | "a signed delivery with a foreign Host gets 421 from the kit…" |
| instrumentation.ts (web) | Configuration check | T-010 | T-012 | `instrumentation.ts` | "web does not start when a variable is missing…" |
| instrumentation.ts (web) | Console guard, error serialiser | T-012 | T-012 | `instrumentation.ts` | "an uncaught page error prints no marker…" |
| `proxy.ts` | CSP nonce, headers, `Host` check | T-011 | T-011 | `proxy.ts` | "a production page runs without a CSP violation…" |
| `app/layout.tsx` | Fonts and theme file | T-004 | T-005 | `app/layout.tsx` | "--font-sans resolves to Inter Variable…" |
| `app/layout.tsx` | Message catalogue | T-016 | T-016 | `app/layout.tsx` | "a rendered page shows a text of the catalogue…" |
| `app/layout.tsx` | Theme and density script | T-035 | T-035 | `app/layout.tsx` | "the inline theme script carries the nonce…" |
| `app/(owner)/layout.tsx` | Page guard | T-028 | T-034 | `app/(owner)/layout.tsx` | "a page without a session leads to the sign-in page…" |
| `app/(owner)/layout.tsx` | Query client, toasts, tooltips | T-014 | T-034 | `app/(owner)/providers.tsx` | "a toast, a tooltip and a query work on an owner page…" |
| Database schema index | Tables of 0002_core | T-025 | T-025 | `platform/db/schema/index.ts` | "names are unique without regard to case…" |
| Database schema index | Tables of 0003_content | T-026 | T-026 | `platform/db/schema/index.ts` | "deleting an app removes every child row…" |
| `worker/main.ts` | Configuration check, console guard | T-012 | T-038 | `worker/main.ts` | "the entry point checks the configuration and guards the console…" |
| `worker/main.ts` | Lock, shutdown, health server | T-038 | T-038 | `worker/main.ts` | "SIGTERM stops them in reverse order…" |
| `worker/main.ts` | Closing of old jobs | T-037 | T-038 | `worker/main.ts` | "a takeover waits 15 seconds and closes old jobs…" |
| `worker/main.ts` | Heartbeat, end of open pause rows | T-158 | T-158 | `worker/heartbeat.ts` | "the real entry point writes seen_at…" |
| `worker/heartbeat.ts` | Recording of a worker stop | T-039 | T-039 | `worker/worker-stop.ts` | "the real entry point records a stop…" |
| `worker/main.ts` | Queues and schedules | T-040 | T-040 | `worker/register.ts` | "the real entry point takes a job of each queue…" |
| `worker/run.ts` | One gateway and one token memory for all handlers | T-153 | T-153 | `worker/run.ts` | "every handler of the worker gets the same gateway and the same token memory…" |
| `worker/run.ts` | Connections of pg-boss | T-165 | T-165 | `worker/run.ts` | "pg-boss uses its own 4 connections in the real entry point…" |
| `worker/main.ts` | Metrics endpoint | T-119 | T-119 | `worker/metrics.ts` | "changes every metric on /metrics of the real entry point…" |
| `worker/register.ts` | `schedule-tick` | T-047 | T-047 | `worker/handlers/tick.ts` | "an app that is due reaches the queue app-sync-scheduled…" |
| `worker/register.ts` | `app-sync-scheduled`, `app-sync` | T-053 | T-053 | `worker/handlers/app-sync.ts` | "both sync queues run the same handler…" |
| `worker/handlers/app-sync.ts` | Result of a sync: failure count, last attempt, next attempt | T-157 | T-053 | `worker/handlers/app-sync.ts` | "a failed sync stores its result through the real handler…" |
| `worker/register.ts` | `installation-reconcile` | T-058 | T-058 | `worker/handlers/installation-reconcile.ts` | "five requests give one more run…" |
| `worker/register.ts` | `app-enrich` | T-088 | T-088 | `worker/handlers/app-enrich.ts` | "the handler app-enrich runs contributors…" |
| `worker/register.ts` | `daily-snapshot` | T-088 | T-088 | `worker/handlers/daily-snapshot.ts` | "the handler daily-snapshot writes through trends/snapshot…" |
| `worker/register.ts` | `star-backfill` | T-089 | T-089 | `worker/handlers/star-backfill.ts` | "stop and resume over a new week…" |
| `worker/register.ts` | `maintenance` | T-114 | T-114 | `worker/handlers/maintenance.ts` | "3 missed nights…" |
| `platform/github/gateway.ts` | Validators, retries, answer schemas | T-043 | T-043 | `platform/github/gateway.ts` | "each request passes reserve, admit, send and settle…" |
| `platform/github/gateway.ts` | Budget, shares, backoff | T-045 | T-153 | `platform/github/gateway.ts` | "two jobs at the edge send one request…" |
| `platform/github/gateway.ts` | Breaker and pause records | T-044 | T-153 | `platform/github/gateway.ts` | "an open breaker lets no sync request out and writes one row…" |
| `platform/github/gateway.ts` | Test requests of the breaker | T-153 | T-153 | `platform/github/probe.ts` | "sends test requests, and the fake receives them…" |
| `platform/github/gateway.ts` | Token requests | T-042 | T-153 | `platform/github/tokens.ts` | "a token request and a repository list use the same budget…" |
| `platform/github/gateway.ts` | Request metrics | T-139 | T-153 | `platform/github/gateway.ts` | "requests and the 304 ratio reach the metrics…" |
| Tick | Next attempt after a failure | T-046 | T-047 | `worker/handlers/tick.ts` | "the app whose last attempt started longest ago goes first…" |
| Tick | Token after "Delete all data" | T-169 | T-169 | `worker/handlers/tick.ts` | "the first tick after a deletion revokes the held token at GitHub…" |
| Tick | Waiting run items | T-054 | T-054 | `features/sync/application/waiting-items.ts` | "the tick queues a waiting item when there is room…" |
| Tick | Freshness checks | T-115 | T-115 | `features/usage/application/ports/record-freshness.ts` | "budget delay fails the check…" |
| App sync | REST and GraphQL reads, store, usage events | T-052 | T-053 | `features/sync/application/sync-app.ts` | "stores all parts…" |
| App sync | Last commit, number of commits, open issues, IDs of the known files | T-172 | T-053 | `features/sync/application/sync-app.ts` | "the last commit, the numbers and the file IDs come from one read…" |
| App sync | Repository documents | T-051 | T-053 | `features/sync/application/sync-app.ts` | "documents, waiting items and events are called through their ports…" |
| App sync | Settings of `.devboard.yml`: the call of the port | T-139 | T-053 | `features/sync/application/sync-app.ts` | "the settings of .devboard.yml are applied through their port…" |
| App sync | Waiting items | T-092 | T-092 | `features/inbox/application/ports/waiting.ts` | "stores the waiting state through its port…" |
| App enrich | Package versions | T-086 | T-086 | `features/packages/application/ports/refresh-versions.ts` | "a real app-enrich job stores the version…" |
| App enrich | First-time check | T-092 | T-092 | `worker/handlers/app-enrich.ts` | "a real app-enrich job stores who is a first-time contributor…" |
| Tick | Attempts between slots | T-046 | T-047 | `worker/handlers/tick.ts` | "attempts after failures 1 to 4 run in app-sync…" |
| Sync error state | Long partial outage | T-044 | T-046 | `features/sync/domain/error-state.ts` | "after 30 minutes of outage_partial every visible app…" |
| Settings › Account | "Sign out everywhere" | T-155 | T-154 | `features/auth/ui/sign-out-everywhere.tsx` | "success goes to S0 with signedOut=all…" |
| S0 | Notice after "Sign out everywhere" | T-030 | T-155 | `app/api/v1/sessions/` | "the notice cookie is HttpOnly…" |
| Sync runs | Event `import_completed` | T-113 | T-054 | `features/sync/application/runs.ts` | "the end of an import run records import_completed once…" |
| Import | Sync runs | T-054 | T-060 | `features/onboarding/application/import.ts` | "import items run in the queue app-sync with priority 3…" |
| Import | Star backfill: the job is queued, and a stub ends it | T-060 | T-060 | `features/onboarding/application/import.ts` | "an imported app queues its star backfill…" |
| Import | Star backfill: the real handler | T-060 | T-089 | `worker/handlers/star-backfill.ts` | "an import of the fake runs the backfill…" |
| Daily full pass | Retry of a failed or missing star backfill | T-053 | T-089 | `features/trends/application/ports/queue-backfill.ts` | "a failed or missing backfill runs again the next day…" |
| Import | First snapshot | T-060 | T-060 | `features/trends/application/ports/snapshot.ts` | "the first snapshot is written…" |
| Reconcile | Deletion of a revoked app | T-066 | T-058 | `worker/handlers/installation-reconcile.ts` | "revoked access uses the same deletion as a purge…" |
| Overview query | Settings of `.devboard.yml` | T-080 | T-080 | `features/repo-content/application/ports/app-settings.ts` | "a status in the file changes the overview after a sync…" |
| Settings API | Interval change | T-047 | T-103 | `app/api/v1/settings/` | "a changed interval calls sync/change-interval…" |
| Webhook intake | Targeted sync, reconcile | T-053 | T-102 | `features/sync/application/webhooks.ts` | "a webhook sync runs in the queue app-sync with priority 5…" |
| `tools/fake-github/server.ts` | Repositories, GraphQL, stars, registries, failures | T-021 | T-021 | `tools/fake-github/server.ts` | "every route of both parts answers through one server…" |
| `tools/fake-github/server.ts` | App manifest | T-134 | T-134 | `tools/fake-github/server.ts` | "the manifest asks for four read permissions…" |
| `playwright.config.ts` | Web, worker, database, fake GitHub | T-022 | T-023 | `playwright.config.ts` | "the stack starts web, worker, database and fake GitHub…" |
| `compose.yaml` | TLS of proxy, `web`, `migrate` | T-152 | T-152 | `compose.yaml` | "web and migrate use TLS 1.2…" |
| `compose.yaml` | TLS of `worker` | T-038 | T-141 | `compose.yaml` | "each connection of web and worker…" |
| `compose.yaml` | Backup service and restore command | T-121 | T-121 | `compose.yaml` | "pnpm db:after-restore runs from the image…" |
| `.github/workflows/ci.yml` | Contract, db, e2e, a11y, visual, system, size | T-024 | T-140 | `.github/workflows/ci.yml` | "runs in a job…" |
| `.github/workflows/ci.yml` | Simulations | T-055 | T-055 | `.github/workflows/ci.yml` | "outage.sim.ts…" |
| `.github/workflows/ci.yml` | Lighthouse and load | T-024 | T-129 | `.github/workflows/ci.yml` | "reads under 300 ms…" |

The four read permissions are listed twice, in `tools/github-app/app-manifest.ts` (T-041) and in `platform/github/tokens.ts` (T-042). A test in `platform/github/tokens.test.ts` fails if the two differ, so a change needs both files.

A handler that is still a stub ends its job without work, so an earlier milestone stays green.

**Stubs and slots.** Each file below is created as a neutral stub and replaced by exactly one later task. `pnpm stubs:check <milestone>` fails if a stub is left after its milestone.

| Created by | File | Replaced by |
|---|---|---|
| T-014 | `app/api/_route/guards/rate-limit.ts` | T-015 |
| T-014 | `app/api/_route/guards/{owner,csrf}.ts`; these refuse every request until they are replaced | T-028 |
| T-038 | `worker/heartbeat.ts`, `worker/register.ts`, `worker/metrics.ts` | T-158, T-040, T-119 |
| T-158 | `worker/worker-stop.ts` | T-039 |
| T-040 | `worker/handlers/{tick,installation-reconcile,app-sync,app-enrich,star-backfill,daily-snapshot,maintenance}.ts` | T-047, T-058, T-053, T-088, T-089, T-088, T-114 |
| T-043 | `platform/github/{breaker,budget}/index.ts`, `platform/github/probe.ts` | T-044, T-045, T-153 |
| T-047 | `features/sync/application/waiting-items.ts` | T-054 |
| T-034 | `app/(owner)/_slots/freshness.tsx` | T-099 |
| T-034 | `app/(owner)/_slots/refresh-all.tsx` | T-101 |
| T-034 | `app/(owner)/_slots/refresh-action.tsx` | T-101 |
| T-034 | `app/(owner)/_slots/theme-toggle.tsx` | T-035 |
| T-034 | `app/(owner)/_slots/inbox-badge.tsx` | T-095 |
| T-034 | `app/(owner)/_slots/sync-center.tsx` | T-101 |
| T-034 | `app/(owner)/_slots/stale-banner.tsx` | T-101 |
| T-034 | `app/(owner)/_slots/command-palette.tsx` | T-106 |
| T-034 | `app/(owner)/_slots/shortcuts.tsx` | T-107 |
| T-034 | `app/(owner)/_slots/owner-menu.tsx` | T-112 |
| T-061 | `features/onboarding/ui/slots/scope.tsx` | T-062 |
| T-061 | `features/onboarding/ui/slots/import.tsx` | T-063 |
| T-073 | `features/portfolio/ui/slots/strip.tsx` | T-074 |
| T-073 | `features/portfolio/ui/slots/states.tsx` | T-074 |
| T-073 | `features/portfolio/ui/slots/toolbar.tsx` | T-076 |
| T-073 | `features/portfolio/ui/slots/cards.tsx` | T-075 |
| T-073 | `features/portfolio/ui/slots/row-actions.tsx` | T-077 |
| T-078 | `app/(owner)/apps/[owner]/[repo]/_header-slots/config-warning.tsx` | T-080 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/roadmap.tsx` | T-081 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/journeys.tsx` | T-082 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/stage.tsx` | T-083 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/packages.tsx` | T-087 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/releases.tsx` | T-084 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/community.tsx` | T-090 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/trends.tsx` | T-091 |
| T-079 | `app/(owner)/apps/[owner]/[repo]/_slots/response-time.tsx` | T-096 |
| T-104 | `app/(owner)/settings/apps/page.tsx` | T-105 |
| T-104 | `app/(owner)/settings/account/_slots/connection.tsx` | T-154 |
| T-104 | `app/(owner)/settings/account/_slots/sign-out.tsx` | T-154 |
| T-104 | `app/(owner)/settings/account/_slots/delete-all.tsx` | T-111 |
| T-095 | `features/inbox/ui/slots/dismiss.tsx` | T-097 |
| T-095 | `features/inbox/ui/slots/states.tsx` | T-098 |
| T-095 | `features/inbox/ui/slots/response-time.tsx` | T-096 |
| T-139 | `features/packages/application/ports/refresh-versions.ts`, called by T-088 | T-086 |
| T-139 | `features/trends/application/ports/snapshot.ts`, called by T-060, T-088 | T-060 |
| T-139 | `features/trends/application/ports/queue-backfill.ts`, called by T-053 | T-089 |
| T-139 | `features/inbox/application/ports/waiting.ts`, called by T-053 | T-092 |
| T-139 | `features/sync/application/ports/start-run.ts`, called by T-060 | T-054 |
| T-139 | `features/sync/application/ports/queue-app.ts`, called by T-064 | T-053 |
| T-139 | `features/sync/application/ports/change-interval.ts`, called by T-103 | T-047 |
| T-139 | `features/repo-content/application/ports/store-documents.ts`, called by T-053 | T-051 |
| T-139 | `features/repo-content/application/ports/app-settings.ts`, called by T-053 (writes) and T-071 (reads) | T-080 |
| T-139 | `features/portfolio/application/ports/delete-app-data.ts`, called by T-058 | T-066 |
| T-139 | `features/usage/application/ports/record-event.ts`, called by T-029, T-045, T-047, T-053, T-054, T-058 | T-113 |
| T-139 | `features/usage/application/ports/record-freshness.ts`, called by T-047 | T-115 |


## Task detail

## M0 Foundations

A running, tested, empty application with all quality checks.

### T-001 — Scaffold: Next.js, TypeScript strict, Vitest projects, every pinned package, every script of the constitution
- Requirement: NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/unit/scaffold.test.ts: "every command of constitution §2 exists in package.json"; "typescript strict flags are on"; "every package of ADR-0001 is installed at its pinned version"
- Design refs: ADR-0001
- Done when: `pnpm install --frozen-lockfile && pnpm check && pnpm build` succeed with only this task done: a base ESLint configuration, the token build of `design/tools/` and an empty worker entry are part of it. Existing root files are merged, not replaced. No later task changes `package.json` or the lockfile; DoD checklist complete

### T-002 — Lint rules: module boundaries, no raw visual values, no literal UI text, no raw SQL, limited `process.env` and `fetch`
- Requirement: NR-018, NR-021, NR-024, NR-025
- Acceptance: NR-018: "No text outside the catalogue" · NR-024: "Injection" · NR-025: "Tokens"
- Tests first: tools/eslint-rules/*.test.ts: "reports a raw colour"; "reports an arbitrary pixel value"; "reports literal JSX text"; "reports sql.raw"; "reports process.env outside platform/config"; "reports a feature import that skips application/index.ts"; "reports next/font and a package outside ADR-0001"; "app/ may import a feature ui, a feature may not import another feature ui"
- Design refs: architecture §5
- Done when: Each rule has one failing and one passing fixture; DoD checklist complete

### T-003 — CI pipeline part 1 from the template: quality and security jobs
- Requirement: NR-021
- Acceptance: NR-021: "Pull request checks"
- Tests first: tests/unit/ci-workflow.test.ts: "every action is pinned to a 40-character SHA"; "permissions default to contents: read"; "Node version equals .nvmrc"; "jobs quality and security exist"
- Design refs: templates/ci/github-actions-app.yml, architecture §9
- Done when: The workflow file passes `actionlint`. A green run on GitHub is reported only once the branch has been pushed; DoD checklist complete

### T-004 — Token build: tests, dark and light roles, base styles
- Requirement: NR-025, R-041
- Acceptance: R-041: "Contrast"
- Tests first: tools/tokens/tokens.test.ts: "theme.css defines every semantic role in light and dark"; "the build fails on an invalid token file"
- Design refs: design-system.md §2 to §5, `design/tools/`
- Done when: `pnpm tokens:build && pnpm tokens:check` succeed; DoD checklist complete

### T-005 — shadcn init, Inter and JetBrains Mono, base typography
- Requirement: NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/component/typography.test.tsx: "--font-sans resolves to Inter Variable"; "no font is requested from another host"
- Design refs: design-system.md §3; `@fontsource-variable/inter`
- Done when: Font files are served by the app itself; DoD checklist complete

### T-006 — DS primitives 1: Button, Badge, Input, Label
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "every variant and size renders"; "disabled and loading states"; "focus is visible"; "axe finds nothing"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-007 — DS primitives 3: Select, RadioGroup, Switch, ToggleGroup
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "keyboard follows the APG pattern"; "invalid state is linked with aria-describedby"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-008 — DS primitives 5: Dialog, AlertDialog, Sheet, Popover
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "Esc closes and returns focus"; "focus stays inside a modal"; "a locked dialog cannot be closed"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-009 — DS primitives 7: Table with `container` prop, Card, Alert, Breadcrumb
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "every variant renders"; table: "container=false renders no overflow wrapper"; "the header sticks"
- Design refs: design-system.md §7, architecture §8 (sticky headers)
- Done when: State tests pass in both themes; DoD checklist complete

### T-010 — Environment validation and `.env.example`
- Requirement: NR-020, NR-007
- Acceptance: NR-020: "Wrong configuration"; "Example file"
- Tests first: platform/config/config.test.ts: "names a missing variable without its value"; "a missing DEVBOARD_ENV means production"; "refuses http, an unsealed key and host overrides in production"; "refuses a public APP_URL in test"; "reads the _FILE form"; ".env.example lists every variable and gives no secret a value"
- Design refs: architecture §8 (configuration)
- Done when: All rows of the scenario "Wrong configuration" are tests; DoD checklist complete

### T-012 — Logging: pino, safe error serialiser, console guard, request IDs
- Requirement: NR-014, NR-023
- Acceptance: NR-014: "Every container"
- Tests first: platform/logging/serialiser.test.ts: "drops message, cause and query parameters"; "keeps class, code and frames"; "redacts ghs_, ghu_ and ghr_"; tests/integration/console-guard.test.ts: "an uncaught page error prints no marker"; "a late rejection prints no marker"; "a non-UUID X-Request-Id is replaced"; "web does not start when a variable is missing"
- Design refs: architecture §8 (logging)
- Done when: Marker test passes on a production build; DoD checklist complete

### T-013 — API types from the contract and a contract test helper
- Requirement: NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/unit/contract.test.ts: "the generated types are up to date"; "the helper rejects an unknown field and a wrong status"
- Design refs: specs/api/openapi.yaml
- Done when: `pnpm api:lint && pnpm api:types:check` succeed; DoD checklist complete

### T-014 — HTTP kit and `defineRoute()`: envelope, problem details, body limits, input validation, request log, typed client
- Requirement: NR-009, NR-023
- Acceptance: NR-009: "A large body"; "Malformed JSON"
- Tests first: platform/http/{respond,problem,body,validate,client}.test.ts and app/api/_route/define-route.test.ts: "a success has data and meta.serverTime"; "errors are application/problem+json without internals"; "a body over 64 KB gives 413 and reading stops"; "a form body gives 415"; "unknown fields and repeated query parameters give 422"; "a body that is not JSON gives 400 malformed_json"; "each request writes one log line with method, route template, status and requestId"; "the guards for owner and CSRF refuse until they are replaced"
- Design refs: architecture §7
- Done when: Contract helper accepts all sample answers. `defineRoute()` calls the guards `rate-limit`, `csrf` and `owner` in that order; each is one stub file under `app/api/_route/guards/`; DoD checklist complete

### T-016 — Complete English message catalogue
- Requirement: NR-018
- Acceptance: NR-018: "No text outside the catalogue"
- Tests first: i18n/messages.test.ts: "every quoted string of requirements.md is in the catalogue"; "every message formats with its arguments"; "plural forms for 0, 1 and 2"; "a rendered page shows a text of the catalogue"
- Design refs: ux-spec.md S0 to S8, requirements.md
- Done when: Later tasks add no strings, or note why in their PR; DoD checklist complete

### T-017 — Dates and numbers: relative and absolute, `DateTimeText`, serverTime clock
- Requirement: R-036, NR-018
- Acceptance: R-036: "The browser clock is wrong"; "The absolute date on S3" · NR-018: "Dates"
- Tests first: lib/datetime/*.test.ts: "4 min ago", "42 min old", "exactly 30 minutes is fresh"; "a browser clock that is 3 hours off"; "DateTimeText prints the date as visible text in a time element"; "formats in Asia/Ho_Chi_Minh"
- Design refs: RF-5
- Done when: The first render and the hydrated one have the same height; DoD checklist complete

### T-018 — Database access, migration runner, two roles, up/down/up check
- Requirement: NR-017, NR-024
- Acceptance: NR-017: "Up, down, up"; "Migration fails" · NR-024: "Runtime role"; "A connection without TLS is refused"
- Tests first: tests/integration/migrations.test.ts: "up, down, up gives the same schema"; "a failing migration logs its name and SQLSTATE only"; "the runtime role cannot create a table"; "a database address without TLS is refused in production"; "a certificate of another authority is refused"
- Design refs: ADR-0007
- Done when: `pnpm db:check` succeeds; DoD checklist complete

### T-019 — `/healthz` and `/readyz` of `web`
- Requirement: NR-015, NR-020
- Acceptance: NR-015: "The worker is down"; "The database is down"
- Tests first: tests/integration/health.test.ts: "readyz is 503 without a database or with missing migrations"; "healthz stays 200"; "answers hold no names"
- Design refs: architecture §7
- Done when: Contract helper accepts the answers; DoD checklist complete

### T-020 — Fake GitHub 1: OAuth, App, installation tokens, repositories, limits
- Requirement: R-001, NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tools/fake-github/*.test.ts: "code exchange checks PKCE"; "a token expires after an hour"; "headers count the limit"; "304 for a known ETag costs nothing"
- Design refs: ADR-0002, ADR-0003, ADR-0005
- Done when: Runs with `pnpm dev` and as a container; DoD checklist complete

### T-021 — Fake GitHub 2: issues, PRs, releases, milestones, blobs, GraphQL, star history, registries, failure controls
- Requirement: NR-021, R-032
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tools/fake-github/failures.test.ts: "one endpoint can fail while others work"; "random failures use a seed"; "answers can hang"; "marker and hostile scenarios load"; "every route of both parts answers through one server"
- Design refs: requirements.md R-032; plan §6 (fixtures)
- Done when: All eight scenarios of plan §6 load; DoD checklist complete

### T-022 — Compose file, Dockerfile, Caddyfile
- Requirement: NR-020, NR-024, NR-014
- Acceptance: NR-024: "No open port"
- Tests first: tests/system/compose.test.ts: "db and worker publish no port"; "containers are read-only and drop capabilities"; "web has neither the App key nor APP_ENCRYPTION_KEY"; "db logs no failed statement"; "compose.test.yaml starts proxy, web, worker, migrate, db and the fake GitHub"
- Design refs: ADR-0008
- Done when: `docker compose config` is valid, the image builds, and `web` answers `/readyz`. `worker` is still the empty entry of T-001; DoD checklist complete

### T-033 — Security events: the recorder and the eight event types
- Requirement: NR-023
- Acceptance: NR-023: "Events"
- Tests first: platform/logging/security-events.test.ts: "the eight types of architecture §8 and no other"; "each event has time, actor, action and result"; "no event holds a login, name or path"
- Design refs: architecture §8, SR-18
- Done when: Every producer named in `requirements.md`, NR-023, can record its event with one call; DoD checklist complete

### T-015 — Rate limits per endpoint group and trusted client address
- Requirement: NR-009, NR-023
- Acceptance: NR-009: "Limits"; "A forged client address" · NR-023: "Events"
- Tests first: platform/http/rate-limit.test.ts: "the 11th sign-in request gets 429 with Retry-After"; "forged X-Forwarded-For values are ignored"; "each group has its own counter"; "a route made with defineRoute answers 429"; "a refused request records one rate_limit_hit security event"
- Design refs: architecture §8 (rate limits)
- Done when: Every group of the table has a test; DoD checklist complete

### T-143 — DS primitives 2: Kbd, Separator, Skeleton, Avatar
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "every variant renders"; "axe finds nothing"; avatar: "a blocked image shows initials in the same size"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-144 — DS primitives 4: Form, Tabs, Collapsible, Progress
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "keyboard follows the APG pattern"; form: "an error is linked and announced"; progress: "the 50% marker shows"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-145 — DS primitives 6: DropdownMenu, Tooltip, Command, Sonner
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "arrow keys, Home and End"; "Esc closes and returns focus"; sonner: "error toasts stay"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-146 — DS primitives 8: Sidebar, ScrollArea, Chart
- Requirement: NR-001, NR-025
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: One test file per component: "every state renders"; sidebar: "the rail has names"; chart: "it is loaded on demand"
- Design refs: design-system.md §7
- Done when: State tests pass in both themes; DoD checklist complete

### T-147 — Spike: nonce CSP, console guard and `Host` check in one `proxy.ts` of Next.js 16
- Requirement: NR-011
- Acceptance: NR-011: "Headers"; "Foreign host"
- Tests first: A throwaway branch answers: "does a production page run with a nonce CSP and no violation"; "does the guard catch a late rejection"
- Design refs: ADR-0006; plan §7
- Done when: Half a day at most. The note says which way T-011 takes. No code of the branch is merged; DoD checklist complete

### T-011 — Security headers, nonce CSP and `Host` check in `proxy.ts`
- Requirement: NR-011, NR-009
- Acceptance: NR-011: "Headers"; "Foreign host"; "Host with a port or upper case"; "A delivery for another host"; "The exception fits one address only" · NR-009: "A large body"; "A large body behind proxy.ts"; "Unfinished requests elsewhere"
- Tests first: platform/http/security-headers.test.ts: "a new nonce for each request"; "HSTS except on localhost"; tests/integration/host-check.test.ts: "foreign Host gives 421"; "/healthz and /readyz are exempt"; "port and upper case are normalised"; "a production page runs without a CSP violation"; "TRACE is refused"; "a signed delivery with a foreign Host gets 421 from the kit, with all security headers"; "every other spelling of the webhook address gets 421 or an answer of Next.js without data"; "a body over 64 KB gives 413 behind proxy.ts, also in small pieces"; "unfinished bodies on an unknown path do not raise the memory by more than their limit"; "no header is sent twice"
- Design refs: ADR-0006; architecture §8; `implementation-findings-m0` IF-5, IF-8 (text of the matcher); docs/spikes/csp-proxy.md §5
- Done when: All scenarios listed under "Acceptance" pass against `next build`; the last line of "Unfinished requests elsewhere" is about the reference proxy and belongs to T-160. "TRACE is refused" means a status of 400 or higher, and no request header comes back. `next.config.ts` has `images.unoptimized`, `skipTrailingSlashRedirect` and a `proxyClientMaxBodySize` of 128 KB. The matcher has the two entries of IF-5b. `proxy.ts` and the route kit call the same functions of `security-headers.ts`. With this mark M0 ends, so `ci.yml` must say `stubs:check M1`; the coordinator changes that line; DoD checklist complete

### T-152 — TLS of the proxy and of PostgreSQL
- Requirement: NR-011, NR-024
- Acceptance: NR-024: "TLS to PostgreSQL"; "A connection without TLS is refused" · NR-011: "TLS at the proxy"
- Tests first: tests/system/tls.test.ts: "web and migrate use TLS 1.2 or higher in pg_stat_ssl"; "a client without TLS is refused by db"; "control: the test client, set to DEFAULT@SECLEVEL=0, connects with TLS 1.1 to a server that allows it"; "the same client with TLS 1.1 is refused by the proxy"; "the proxy accepts 1.2 and 1.3"
- Design refs: NFR-8, SR-16; ADR-0008; architecture §6; plan C-11
- Done when: The certificate of `db` comes from an authority made at first start; clients get only its public part. The tests fail when `ssl` is turned off. `worker` follows in T-141, `backup` in T-121; DoD checklist complete

### T-023 — E2E, accessibility and visual test harness
- Requirement: NR-001, NR-019, NR-025
- Acceptance: NR-001: "Automated scan"; "Focus is never covered"
- Tests first: tests/a11y/support/focus-cover.test.ts: "detects a covered focus stop"; "axe fails on a seeded violation"; "any CSP violation fails the test"; tests/e2e/support/stack.spec.ts: "the stack starts web, worker, database and fake GitHub, and loads a scenario"
- Design refs: accessibility.md §7
- Done when: The three seeded faults are found; DoD checklist complete

### T-024 — Lighthouse CI, size-limit and k6 harness
- Requirement: NR-002, NR-003, NR-004
- Acceptance: NR-002: "A budget is exceeded" · NR-003: "A budget is exceeded"
- Tests first: tests/unit/budgets.test.ts: "the configured budgets equal constitution §3"; "200 KB of extra JavaScript fails"
- Design refs: architecture §8 (budgets)
- Done when: `pnpm size` succeeds; T-140 adds it to CI; DoD checklist complete

### T-139 — Feature boundaries: one public index per feature, stubs for calls between features, the metrics registry and the stub check
- Requirement: NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/unit/feature-index.test.ts: "every feature has an index"; "a stub is neutral: it returns an empty result and stores nothing"; "no index imports from another feature"; platform/metrics/registry.test.ts: "each metric of architecture §8 exists once, with labels from fixed lists"; tools/stubs/check.test.ts: "a stub whose milestone has ended fails"; "a marked stub that is not listed fails"
- Design refs: architecture §5
- Done when: The ports are: `packages/refresh-versions`, `trends/snapshot`, `inbox/waiting`, `sync/start-run`, `sync/queue-app`, `sync/change-interval`, `repo-content/store-documents`, `repo-content/app-settings`, `portfolio/delete-app-data`, `usage/record-event`, `usage/record-freshness`. Later tasks replace one port file each. An index file is not edited again. `tools/stubs/stubs.json` lists every stub of the plan with the task that replaces it; DoD checklist complete

### T-151 — Coverage checks: branches of changed lines, and 100% for critical code
- Requirement: NR-021
- Acceptance: NR-021: "Pull request checks"
- Tests first: tools/coverage/*.test.ts: "an untested branch in a changed line fails"; "a critical file with 99% fails"; "a critical path that matches no file is listed, and fails once its task is done"
- Design refs: standards/testing.md §3; constitution §3
- Done when: `pnpm coverage:branches` and `pnpm coverage:critical` fail on the fixtures and pass on the repository; DoD checklist complete

### T-140 — CI pipeline part 2: contract, db, e2e, accessibility, visual, system and size jobs
- Requirement: NR-021, NR-017
- Acceptance: NR-021: "Pull request checks" · NR-017: "Up, down, up"
- Tests first: tests/unit/ci-workflow.test.ts: "each command that constitution §2 requires from M0 or M1 runs in a job"; "a job for a later command starts with its milestone"; "stubs:check runs with the current milestone"
- Design refs: constitution §2; architecture §9
- Done when: The workflow passes `actionlint`; every job runs locally with the same command; DoD checklist complete

## M1 Identity and shell

The owner can sign in to an empty, navigable application, and nobody else can.

### T-025 — Schema A: instance, owner, sessions, connection, apps, sync, limits, jobs schema
- Requirement: NR-016, NR-017, NR-013
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/integration/schema-core.test.ts: "names are unique without regard to case"; "error columns accept only listed codes"; "outside text has statistics 0"; "sync_pauses accepts worker_stop, outage, outage_partial and rate_limit only"
- Design refs: architecture §6; openspec/changes/outage-and-lifecycle-rules §2, decided part
- Done when: `pnpm db:check` succeeds; DoD checklist complete

### T-026 — Schema B: documents, releases, milestones, packages, activity, contributors, snapshots, stars, usage
- Requirement: NR-016, NR-017, NR-013
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/integration/schema-content.test.ts: "deleting an app removes every child row"; "usage_events.app_id becomes null"; "the catalogue holds no text column without statistics 0"; "usage_daily_stats accepts only the listed metric names, with freshness_checks_in_limit and freshness_healthy_passed"
- Design refs: architecture §6; openspec/changes/outage-and-lifecycle-rules §2, decided part
- Done when: `pnpm db:check` succeeds; DoD checklist complete

### T-027 — Test factories and the load fixture (200 apps, 20,000 activity rows)
- Requirement: NR-004, NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/factories/factories.test.ts: "each factory builds a valid row"; "the fixture has the documented counts"
- Design refs: architecture §8 (expected load)
- Done when: Fixture loads in under 60 seconds; DoD checklist complete

### T-028 — Sessions, `requireOwner()`, CSRF check, route inventory
- Requirement: NR-008, R-038, NR-023, NR-009
- Acceptance: NR-008: "Every route is accounted for"; "Without a session"; "Cross-site requests"; "The session cannot be checked" · R-038: "Expiry" · NR-023: "Events" · NR-009: "Too many pages"
- Tests first: tests/integration/sessions.test.ts: "7 days idle and 30 days absolute"; "only the hash is stored"; "cookie flags"; tests/integration/csrf.test.ts: one test per row of the cross-site table; tests/unit/route-inventory.test.ts: "a route without requireOwner fails"; "a route made with defineRoute answers 401 without a session"; "a CSRF refusal records one security event"
- Design refs: ADR-0003
- Done when: The inventory test covers every file under `app/`; DoD checklist complete

### T-031 — `instance_state` lock and data generation
- Requirement: NR-016, R-039
- Acceptance: R-039: "Nothing writes data back"
- Tests first: tests/integration/instance-lock.test.ts: "an insert waits for a deletion"; "a writer with an old generation is refused"; "three modes: share, no key update, update"; "in share mode only a sign-in may skip the check"; "in web a wait of more than 5 seconds fails and writes nothing"; tests/unit/lock-inventory.test.ts: "a file that writes to a table outside the lock module fails, except the entries of plan.md section 4.2"
- Design refs: ADR-0007
- Done when: Every insert that ADR-0007 names takes the lock through this module, in `web` and in `worker`: sessions, usage events, settings, imports, webhook deliveries, job rows, heartbeat, budget and synced data. `plan.md` §4.2 lists every writer with its test. `tests/support/deletion-race.ts` runs any writer against a deletion, in both orders; DoD checklist complete

### T-032 — Outbound fetch with host allow-list and timeouts
- Requirement: NR-012, NR-005
- Acceptance: NR-012: "The fetch wrapper"; "Redirects"; "A very large answer" · NR-005: "Slow and hanging services"
- Tests first: platform/http/outbound.test.ts: one test per row of the NR-012 table; "a redirect to another host is refused"; "GitHub calls end after 15 s and registry calls after 10 s"
- Design refs: ADR-0006
- Done when: Lint allows `fetch` only here and in `platform/github`; DoD checklist complete

### T-036 — Shared compositions: EmptyState, FreshnessIndicator, StatusBadge, NeedsAttentionBadge, FirstTimeBadge, Prose
- Requirement: R-036, R-011, R-015, NR-010, NR-025
- Acceptance: R-036: "States" · R-011: "Not by colour alone" · R-015: "Text and reason"
- Tests first: One test file per composition: "each state has text and an icon"; freshness: one test per row of the R-036 table; prose: "headings start at h3"
- Design refs: design-system.md §7 (custom specs)
- Done when: State tests and axe pass in both themes; DoD checklist complete

### T-113 — Usage events: nine schemas, writer, and `POST /v1/usage-events`
- Requirement: R-042, R-039
- Acceptance: R-042: "Free text is refused" · R-039: "Nothing writes data back"
- Tests first: features/usage/domain/events.test.ts: "one schema per event"; "free text is refused"; tests/integration/usage-events.test.ts: "a refused event does not break the action"; "the API accepts overview_viewed and inbox_item_opened only"; "a usage event that waits for a deletion is discarded, and so is one of a deleted app"
- Design refs: FR-30; ADR-0007
- Done when: Every producer of R-042 can store its event through the port `usage/record-event`. Contract test passes; DoD checklist complete

### T-029 — GitHub sign-in: start, callback, owner check, token revocation
- Requirement: R-001, R-002, NR-012, R-042, NR-023, R-039, NR-008
- Acceptance: R-001: "The owner signs in"; "The owner changed their login name"; "A broken sign-in is refused"; "Revoking the user token fails" · R-002: "Another account signs in"; "Someone takes over the owner's old login name" · NR-008: "A new token at each sign-in"; "The owner changes" · NR-023: "Events" · R-039: "Nothing writes data back"; "A sign-in that finishes after the deletion"
- Tests first: tests/integration/sign-in.test.ts: "owner gets a session"; "a renamed owner gets a session"; "another ID gets none, also with the owner's old login"; one test per broken callback; "a failed revocation is logged and sign-in succeeds"; "no table holds the token"; "the first sign-in sets the status to onboarding"; "a sign-in stores one session_started without fields"; "a success and a refusal each record one security event without a login"; "a sign-in that has the lock first leaves nothing after a deletion"
- Design refs: ADR-0003; ADR-0007
- Done when: All scenarios of R-001 and R-002 except the texts pass; DoD checklist complete

### T-030 — Screens S0 and S0b
- Requirement: R-001, R-002, NR-003, R-046
- Acceptance: R-001: "The owner signs in"; "A broken sign-in is refused" · R-002: "The refusal page is opened later" · R-046: "The answer is lost"
- Tests first: features/auth/ui/**/*.test.tsx: "shows the redirecting state"; "shows the error text"; "access denied shows the login from the cookie, or none"; "focus is on the heading"; "the signed-out-everywhere notice needs the notice cookie and the query"; "the deleted notice shows for deleted=1"; "a notice has the focus"
- Design refs: ux-spec.md S0, S0b
- Done when: The sign-in page stays under 150 KB of JavaScript; DoD checklist complete

### T-034 — App shell: sidebar, rail, bottom tab bar, top bar, skip link, route progress
- Requirement: R-044, NR-001, NR-019
- Acceptance: R-044: "Navigation by width"
- Tests first: components/devboard/app-shell.test.tsx: "one Primary landmark at each width"; "the rail opens a sheet"; "route progress appears after 300 ms"; "the inbox badge has a text"; "each slot renders nothing until its task fills it"; tests/integration/owner-pages.test.ts: "a page without a session leads to the sign-in page"; providers: "a toast, a tooltip and a query work on an owner page"; "the theme file and the catalogue reach the page"
- Design refs: ux-spec.md app shell; design-system.md BottomTabBar, RouteProgress
- Done when: No overflow at 320 px. The slots under `app/(owner)/_slots/` are `freshness`, `refresh-all`, `refresh-action`, `theme-toggle`, `inbox-badge`, `sync-center`, `stale-banner`, `command-palette`, `shortcuts` and `owner-menu`; later tasks fill one file each; DoD checklist complete

### T-035 — Theme and density preferences
- Requirement: R-041, R-045
- Acceptance: R-041: "Switching"; "System"; "An invalid cookie" · R-045: "Density"
- Tests first: lib/preferences.test.ts: "an invalid cookie means system"; tests/e2e/theme.spec.ts: "no flash after a reload"; "the inline theme script carries the nonce"; "system follows the operating system"; "density survives a reload"; "the top bar toggle changes the theme"
- Design refs: architecture §8 (theme)
- Done when: Works with the CSP and without `unsafe-inline` scripts; DoD checklist complete

## M2 Sync engine

One worker keeps all apps of the fake GitHub fresh within the budget, and survives stops and outages.

### T-041 — Sealing of the App key and `pnpm github:seal-key`
- Requirement: NR-007
- Acceptance: NR-007: "Sealed key"
- Tests first: platform/seal/seal.test.ts: "opens what it sealed"; "refuses a changed file and a wrong key"; "names the setting, not the value"
- Design refs: ADR-0002
- Done when: Uses a throwaway key in tests; DoD checklist complete

### T-159 — A waiting deletion makes new writers queue behind it (DG-6)
- Requirement: R-046, R-039, NR-016
- Acceptance: R-046: "Writers overlap without a gap" · R-039: "A writer comes while a deletion waits"; "The writer that is ahead changes the row itself"; "The deletion gives up"
- Tests first: tests/integration/instance-lock.test.ts: "three writers without a gap: the deletion gets the lock after those before it"; the same through `DELETE /api/v1/sessions`; "a writer that comes while a deletion waits sees the new generation and writes nothing"; "a writer that is ahead and changes the row does not wait for the deletion"; "a deletion that gives up changes nothing, and the writers go on at once"
- Design refs: ADR-0007; `document-gaps-m0` §11, way 1
- Done when: `deleteWithLock()` takes `LOCK TABLE instance_state IN EXCLUSIVE MODE` before the row, and a wait that ends there gives `InstanceLockTimeoutError`. The first test fails with the code before this task. The comment of the function is corrected. Critical code: 100% of lines and branches. Comes before every new writer of the sync; DoD checklist complete

### T-160 — Reference proxy: foreign hosts, `TRACE`, slow and large bodies (IF-5)
- Requirement: NR-009, NR-011
- Acceptance: NR-011: "A foreign host at the reference proxy" · NR-009: "Unfinished requests elsewhere"
- Tests first: tests/system/tls.test.ts: "the proxy answers 421 to a foreign host, also for //x, a full URL, TRACE and /_next/data/<build id>/…"; "TRACE to the own host gives 405"; "the right host still reaches web"; "the proxy ends a body that stops"; "a body above the limit of its path is refused, and a webhook of 5 MB passes"; "a request with Upgrade: websocket to an address without a route does not stay open without a limit"; "another spelling of the webhook path does not get the large body limit"
- Design refs: ADR-0008; `implementation-findings-m0` IF-5a, IF-5b
- Done when: `read_body` is 10 s instead of 60 s. The size limit is a little above 5 MB for `/api/webhooks/github` and a little above 64 KB for every other path, so `web` keeps the exact limits. The first build is merged (cfe73ba). The security review found the last two tests missing: `next start` never answers such an `Upgrade`, Caddy waits without a limit, and 1,000 at once were all held without a sign-in; DoD checklist complete

### T-161 — Separate memories for IPv4 and IPv6 in the rate limiter (DG-4)
- Requirement: NR-009
- Acceptance: NR-009: "A flood over IPv6"
- Tests first: platform/http/rate-limit.test.ts: "5,000 IPv6 networks do not take the place of an IPv4 client"; "and the reverse"; "a client without a trusted address keeps its shared counter"
- Design refs: architecture §8; `document-gaps-m0` DG-4
- Done when: Critical code: 100% of lines and branches. Needed before the first release; DoD checklist complete

### T-163 — Each Markdown parse in a process of its own, and the code for HTML that is too large (F-23, F-25)
- Requirement: NR-010, R-018
- Acceptance: NR-010: "A file uses up the memory"; "Limits" · R-018: "A file that cannot be processed"
- Tests first: platform/markdown/thread.test.ts: "one endless list ends the child, and the caller gets a code"; "a parse over 5 s is ended with SIGKILL"; "the child gets no environment variables"; "the next parse works"; pipeline.test.ts: "more than 5 MB of HTML gives failed"; tests/system/markdown-process.test.ts: "a parse and a parse that is ended both work in the read-only production image"; "the built parse process reads only what it loads, and writes nothing"; "a parse ends after 20 s of processor time, also when nobody ends it"; "SIGUSR1 opens no inspector in the worker"
- Design refs: ADR-0006; architecture §10; threat model T13; `document-gaps-m0` F-23, F-25
- Done when: The child has a heap limit of 512 MB. It works in the production image, which is read-only. T-051 need not wait for it. Needed before the first release; DoD checklist complete

### T-165 — Own connections for pg-boss, and 30 seconds for the stop of `worker` (F-7, F-6)
- Requirement: NR-016, NR-020
- Acceptance: NR-016: "The database is silent when the worker stops"
- Tests first: tests/integration/boss-pool.test.ts: "pg-boss uses its own 4 connections in the real entry point"; "its limits are 60 seconds, and those of the other 10 stay"; "a clean-up of pg-boss takes no lock on instance_state"; "both pools are closed at the stop"; tests/system/compose.test.ts: "worker has stop_grace_period 30s"; "docker stop ends the worker with its own exit"
- Design refs: architecture §8 (database pool); ADR-0004; ADR-0008
- Done when: `web` keeps 10 connections and `worker` has 10, 4 for pg-boss and 1 for the lock. PostgreSQL accepts the sum; DoD checklist complete

### T-168 — The eight handler and page stubs in the table of this file (IF-4)
- Requirement: NR-021
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tools/stubs/check.test.ts without `OUTSIDE_THE_TABLE`: it fails until the two rows are in "Stubs and slots"
- Design refs: `implementation-findings-m0` IF-4
- Done when: Two rows, in the same commit as the test: T-040 creates `worker/handlers/{tick,installation-reconcile,app-sync,app-enrich,star-backfill,daily-snapshot,maintenance}.ts`, replaced by T-047, T-058, T-053, T-088, T-089, T-088 and T-114; T-104 creates `app/(owner)/settings/apps/page.tsx`, replaced by T-105. The rows alone would fail the test, which is why they are not in the table yet; DoD checklist complete

### T-170 — Two unstable browser checks: contrast of the inbox item, and pages that lose files when the network changes
- Requirement: NR-001, NR-019
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/e2e/support/harness.spec.ts: "a page whose CSS or script ends with net::ERR_NETWORK_CHANGED is loaded again when the network is quiet"; "a CSS file or script that fails for another reason still fails the test"; "after a change of the theme no colour is still changing"; tests/a11y/inbox-item-height.spec.ts, line 186: "axe finds nothing and no focus stop is covered, in both themes" is the failing test
- Design refs: accessibility.md; `tests/e2e/support/navigation.ts`
- Done when: `inbox-item-height.spec.ts` passes 20 runs in a row, and so does the harness test that breaks a CSS file and a script on purpose. It measured a contrast of 2.05 instead of 4.5 in 5 of 10 runs, also before T-011. The likely cause is that axe measures while a colour is still changing; the task proves the cause first. If the colour itself is wrong, it stops and reports. No limit of axe is lowered, no rule is switched off, and no failed test is simply repeated; DoD checklist complete

### T-171 — Refusal page: GitHub shows its account picker, and the unused link text goes
- Requirement: R-002, NR-003
- Acceptance: R-002: "Choosing another account"; "No way to the owner"
- Tests first: tests/integration/sign-in-start.test.ts: "the start from the refusal page adds prompt=select_account, and state and PKCE stay"; "the ordinary start sends no prompt, also with an unknown or wrong value in its query"; "nothing from the query reaches the address of GitHub"; features/auth/ui/access-denied/access-denied.test.tsx: "the button asks for another account"; "the button is the only link on the page"
- Design refs: ux-spec.md S0b; ADR-0003; `openspec/changes/decisions-2026-12-29` S-1, S-2
- Done when: The start route knows one fixed value for this and answers 303 to every other one, because its contract has no 422. The value is in the contract, and the types are generated again. The key `accessDenied.about` is gone from the catalogue. The ordinary sign-in sends the same request as before. `/sign-in` stays under 150 KB of JavaScript; it was at 149.66 after T-030. T-136 checks the picker with the real GitHub. The three integration tests have a file of their own, because `sign-in.test.ts` would pass 800 lines; DoD checklist complete

### T-173 — Logo: sign-in, refusal page, sidebar and browser tab
- Requirement: NR-025, R-001, R-044, NR-001, NR-003
- Acceptance: NR-025: "Screenshots" · NR-001: "Keyboard only" · NR-003: "Budgets hold"
- Tests first: components/devboard/logo.test.tsx: "the horizontal logo and the symbol are images with the name DevBoard"; "rows and name use foreground and the dot uses primary, without a colour of their own"; components/devboard/app-shell.test.tsx: "the open sidebar shows the horizontal logo, and the rail the symbol"; "the logo is not a link and not in the tab order"; features/auth/ui/sign-in/sign-in.test.tsx: "the page shows the logo, and its heading stays the h1"; tests/unit/route-inventory.test.ts: "the two icon files are listed as public"
- Design refs: design-system.md §6 (Logo); ux-spec.md "App shell", S0; accessibility.md §5; `design/logo/README.md`; `openspec/changes/open-questions-2026-12-29` L
- Done when: The shapes come from `design/logo/` unchanged. The logo in the page is inline SVG with the colours of the tokens, so it follows the theme without a second file. `app/icon.svg` and `app/favicon.ico` are the files `favicon.svg` and `favicon.ico`; they are in `PUBLIC_METADATA`, answer without a session, and no page breaks the CSP. `/sign-in` stays under 150 kB of JavaScript; it was at 139.58. S1 uses the same component when T-061 builds it. `app-icon.svg` is not used, because no text asks for an icon on a phone. T-128 makes the reference images after this task. No trademark search has been made; DoD checklist complete

### T-042 — Installation tokens and permission check
- Requirement: R-003, NR-007
- Acceptance: NR-007: "No credential at rest" · R-003: "The App was given write access"; "The token answer lists write access"
- Tests first: platform/github/tokens.test.ts: "a write permission discards the token"; "a token is renewed before it ends"; tests/integration/no-token-at-rest.test.ts: "no table holds the marker token"; "no token while the installation has too many permissions, also not from memory"
- Design refs: ADR-0002
- Done when: Fixture key only; the live check is T-136; DoD checklist complete

### T-043 — GitHub gateway: Octokit, validators, retries, answer schemas
- Requirement: R-031, NR-005, NR-016
- Acceptance: NR-005: "Retries" · R-031: "Two-hour soak"
- Tests first: platform/github/gateway.test.ts: "a 304 returns unchanged"; "reads are retried twice after 502, 503, 504 and network errors"; "422 is not retried"; "an answer that breaks the schema fails with a code"; "x-github-request-id is logged"; "each request passes reserve, admit, send and settle in this order"; "the stubs let every request pass"; "ten requests that fail with the same token call drop() once"
- Design refs: ADR-0005
- Done when: No other module imports Octokit. `gateway.ts` defines the interfaces `Budget`, `Breaker`, `Probe` and `PauseRecorder` and calls them through neutral stub files. The retry rule is a table; its rows are set in T-153. After a `401` to a request with an installation token, the gateway calls `drop()` once for each failed token, not once for each caller; DoD checklist complete

### T-164 — Wide tables of repository files scroll in a box of their own (DG-5)
- Requirement: NR-019, NR-025, NR-010
- Acceptance: NR-019: "A table with seven columns at 320 px"
- Tests first: platform/markdown/pipeline.test.ts: "each table is in a box that can take the focus and has a name"; "a file cannot make such a box itself"; tests/a11y/prose-table.spec.ts at 320 px: "seven columns: the table scrolls by keyboard and by touch, the page does not"; "no word that fits the box is broken"; "a cell is never wider than the box"; "a small table has no scroll bar"; platform/markdown/index.test.ts: the names and comments speak of a process
- Design refs: design-system.md §7 (Prose); accessibility.md §3
- Done when: The box is made by the pipeline after the file was read, and the sanitiser lets only this form pass. `RENDERER_VERSION` is raised. The name of the box is a fixed word in `platform/markdown`. `index.ts`, `result.ts` and `index.test.ts` of `platform/markdown` still speak of a thread, although T-163 parses each document in a process. `result.ts` says that `too_large` covers HTML over the limit; since T-163 that gives `failed`, and `too_large` is only for a source over 1 MB; DoD checklist complete

### T-044 — Circuit breaker: test on 2, then 3 more healthy apps, full and partial pauses (RF-1)
- Requirement: R-032
- Acceptance: R-032: "One type of request fails for every app"; "One good answer keeps the breaker closed"; "No good answer opens the breaker"; "No other healthy app"; "Requests without a repository"; "The choice of the test apps"; "One app that is broken while GitHub is out"
- Tests first: platform/github/breaker/breaker.test.ts: "one answer in step 1 or step 2 keeps it closed"; "no answer opens it"; "2 requests start together, and 3 more only after both got no answer"; "the test repeats the kind of request that failed"; "only healthy apps are asked: hidden, failing and never synced apps and the app itself are not"; "a seeded random source gives the same 5 apps again, and 1,000 choices leave no healthy app out"; "each repeated test chooses anew"; "with fewer than 2 healthy apps an answer of rate_limit closes it; with 2 it does not"; "without another healthy app rate_limit is asked"; "a token, installation or list request is tested by repeating it"; "the row is outage_partial when rate_limit answers, and never goes back to outage"; "the row starts at the first failed attempt of the sync that opened it"; "a failure that opens nothing leaves no row"
- Design refs: openspec/changes/outage-and-lifecycle-rules; R-032 rules 1 to 5 and 10. The random source is a parameter
- Done when: Pure state machine; time is a parameter; DoD checklist complete

### T-045 — Budget, shares, backoff
- Requirement: R-037, NR-005, R-042, R-032
- Acceptance: R-037: "The cap"; "Work waits"; "Secondary limit"; "No time is given"; "Another count at GitHub"; "Two jobs at the edge"; "A 304 is free" · R-032: "DevBoard's own budget is not a pause"
- Tests first: platform/github/budget/budget.test.ts: "never above 50%"; "scheduled share is protected"; "a 304 gives the token back"; tests/integration/budget.test.ts: "two reservations at the edge: one succeeds"; "retry-after survives a restart"; "the larger count is kept"; "a secondary limit stores one rate_limit_hit with resource and kind"; "a reservation that waits for a deletion writes no row"; "a reservation that waits ends when its signal is aborted, and gives back what it took"; "a retryAt in the past stores no pause that ends before it starts"; "a 401 to the request for a token, or to a request with one, is no failure of the app"
- Design refs: ADR-0005; ADR-0007
- Done when: All scenarios of R-037 have a test. "the stubs let every request pass" in `gateway.test.ts` loses its half with the budget stub, and the rest of that file gets a budget that grants every request. `retryAt: null` in a `RateLimitHit` means that GitHub gave no time, so the pause of 60 s that doubles applies (ADR-0005). `reserve` takes an optional signal. `retryAt` can lie in the past when the clock of DevBoard is fast; the gateway limits it to 24 hours ahead. If GitHub refuses the token of DevBoard with `401`, `isAppFailure` is `false` for every request (R-032 rule 10, ADR-0005); DoD checklist complete

### T-046 — Next attempt after a failure, sync error state (RF-1)
- Requirement: R-032, R-036
- Acceptance: R-032: "The next attempt"; "No other healthy app"; "Every app of a small instance is broken" · R-036: "The sync error state"
- Tests first: features/sync/domain/retry.test.ts: "1, 2, 4 and 8 minutes, then once per slot"; "never later than the slot"; "a failure counts only after the test got an answer"; "a sync that a pause ends counts as no failure and no attempt"; "failures 1 to 4 go to app-sync, later ones to app-sync-scheduled"; error-state.test.ts: "third failure or access error"; "one app with a broken repository reaches the error state after 3 failures"; "after 30 minutes of outage_partial every visible app is in the error state, at 29 minutes none"; "a full outage never sets it"
- Design refs: openspec/changes/outage-and-lifecycle-rules; R-032 rules 2, 6 and 7
- Done when: Table test for failure counts 1 to 20; DoD checklist complete

### T-048 — REST reads: repository, issues, releases, milestones, contents
- Requirement: R-010, R-018, R-021, R-024, R-027
- Acceptance: R-010: "Open issues do not include PRs" · R-018: "Milestone changes without a push" · R-024: "An unknown author"
- Tests first: platform/github/reads/*.test.ts: "open issues exclude PRs"; "follows pages"; "a renamed repository keeps its ID"; "another ID is discarded"; "an unknown author is allowed"; "lists the repositories of an installation over all pages"
- Design refs: ADR-0005
- Done when: Each read has a recorded fixture and a schema; DoD checklist complete

### T-049 — GraphQL read for owner responses and first-time contributors
- Requirement: R-027, R-030, NR-016
- Acceptance: R-027: "The owner's answer is the 60th comment" · NR-016: "A part of the items cannot be read" · R-030: "A comment before a review"
- Tests first: platform/github/graphql/responses.test.ts: "the 60th comment by the owner is found"; "reviews and review comments count"; "bots do not count"; "cost is booked on the GraphQL limit"; "pull requests are read newest first until the limit"; "all pages up to the limit are read, in every state"; "a missing page or an answer with errors fails the read"; "an item is read by its number, also one that GitHub deleted or moved"; "an item whose link is not on github.com has the address that DevBoard builds"; "a review on the first page and an earlier comment of the owner behind the first 20: the comment counts"; "comments are read on only until they reach the time of the review, and 5 more pages at most"
- Design refs: ADR-0005
- Done when: At most 120 comments are read for each item. The note in the PR says how GraphQL answers for an issue that was moved to another repository. The link of an item comes from `pageOf()` of `platform/github/reads/fields.ts`, like those of the REST reads, and is never `null` (architecture §6); DoD checklist complete

### T-050 — Markdown pipeline with sanitiser, limits and parse thread
- Requirement: NR-010, NR-018
- Acceptance: NR-010: "XSS fixture set"; "Images"; "Limits" · NR-018: "Fixed words in stored HTML"
- Tests first: platform/markdown/pipeline.test.ts: one test per file of the XSS set; "images become links"; "headings are demoted"; "javascript:, data: and protocol-relative links are dropped"; "a parse over 5 s ends with a code"; "10,000 nested lists"
- Design refs: ADR-0006
- Done when: 0 scripts, handlers or styles in the output of the XSS set; DoD checklist complete

### T-051 — Repository documents: find, fetch by blob SHA, store source and HTML
- Requirement: R-018, R-019, R-020, NR-010, R-021
- Acceptance: NR-010: "A new pipeline version" · R-018: "A file that is too large or takes too long"
- Tests first: tests/integration/documents.test.ts: "an unchanged SHA is not fetched"; "over 1 MB gives a warning code"; "a new renderer_version renders again without a request"; "documents are stored only inside the transaction of the store, and not after a deletion"; "a new renderer_version renders stored release notes again without a request"
- Design refs: ADR-0006; ADR-0007
- Done when: Only the known paths are requested. The port `store-documents` gets the open transaction of T-052 from its caller, T-053; it opens none itself. The IDs and sizes of the files come from the read of T-172. `readBlob()` of T-048 downloads a file whose ID has changed and that is at most 1 MB; DoD checklist complete

### T-172 — GraphQL read of the default branch: last commit, number of commits, open issues, IDs of the known files
- Requirement: R-010, R-011, R-018
- Acceptance: R-010: "Open issues do not include PRs" · R-018: "A file that is too large or takes too long"
- Tests first: platform/github/graphql/repository.test.ts, against the fake GitHub: "one request gives the last commit, the number of commits, the number of open issues, and the ID and size of each known file"; "only the ten known paths are asked for"; "a missing file is null, and so is a folder in its place"; "a file over 1 MB gives its size and is not downloaded"; "an empty repository has no commit and no file"; "open issues do not include pull requests"; "an answer with errors fails the read"; "the cost is booked on the GraphQL limit"
- Design refs: ADR-0005 ("Pushes", the known paths, "Open issue count")
- Done when: The ten paths of ADR-0005 stand in one list, which T-051 uses too. `repository.ts` exists since T-049 and holds `queryRepository()`, which this read uses. The read goes through the gateway and gives only the fields that DevBoard uses. It downloads no file; that is `readBlob()` of T-048. It reads one repository at a time. ADR-0005 also names batches of 10 for the import, which no task builds; T-065 measures whether the import needs them; DoD checklist complete

### T-052 — Store transaction with generations
- Requirement: NR-016, R-007, R-008, R-021
- Acceptance: NR-016: "The same sync twice"; "An older sync ends later"; "Interrupted store"; "GraphQL is behind the probe" · R-021: "A link that does not lead to github.com"
- Tests first: tests/integration/store.test.ts: "the same sync twice changes only times"; "an older result is discarded"; "a purged, hidden or deleted app is not written"; "a lost connection leaves all old values"; "a sync that waits for a deletion writes nothing"; "the validator of the issues probe is not stored when the read lacks the newest item"; "an open item that a full pass did not find is deleted or updated"; "release notes are stored with renderer_version and warning_code"; "a release, a milestone and an item whose link was refused do not stop the store"; "the last commit, the number of commits and the number of open issues are stored"; "a link that is not on github.com is stored as the address on github.com, for a release, a milestone, an issue and a pull request"; "an item that REST and GraphQL both gave is stored once"; "a read that gives no validator overwrites the stored one with empty"
- Design refs: ADR-0004, ADR-0007; ADR-0005 (rules for the limit)
- Done when: Runs in one transaction with fixed query count. The `url` columns of `releases`, `milestones` and `activity_items` are `NOT NULL`, and each stored link leads to `github.com`. If GitHub gives another one, DevBoard builds the address itself from owner, name and number or tag (architecture §6, "Links to GitHub"). The reads of T-048 and T-049 give this address, so this task only stores it. If a read gives no validator, the stored one becomes empty, so that an old validator never belongs to newer data. The last commit and the numbers of commits and open issues come in as plain values, so this task does not need T-172. The fake GitHub needs `webUrl: "https://github.com"`, as in `reads.test.ts`; with its own address every link is refused. The key of an item is the app, its kind and its number, because GraphQL and REST give different IDs for a pull request; DoD checklist complete

### T-148 — Spike: pg-boss 12 with typed jobs, no stored error text, and the queue policies
- Requirement: NR-013
- Acceptance: NR-013: "Nothing is left"
- Tests first: A throwaway script answers: "does a thrown error reach a table"; "does `stately` behave as ADR-0004 expects"
- Design refs: ADR-0004; plan §7
- Done when: Half a day at most. The note says which way T-037 takes. No code is merged; DoD checklist complete

### T-037 — pg-boss and `defineJob()`
- Requirement: NR-013, NR-016
- Acceptance: NR-013: "Nothing is left"; "pg-boss cannot save the end of a job" · NR-016: "The waiting job does not start too early"
- Tests first: tests/integration/jobs.test.ts: "a payload with a text field is refused"; "a thrown error stores a code only"; "a timeout stores no message"; "no dead-letter queue, warnings or statistics"; "a job is queued only in a transaction that holds the lock"
- Design refs: ADR-0004; ADR-0007
- Done when: A search of the `pgboss` schema finds no marker; DoD checklist complete

### T-038 — Worker process: lock, standby, shutdown, `/healthz`
- Requirement: R-033, NR-020, NR-016
- Acceptance: R-033: "Two workers"; "Taking over" · NR-020: "Worker health" · NR-016: "The database is silent when the worker stops"
- Tests first: tests/integration/worker-lock.test.ts: "a standby answers 200 and standby"; "a lost lock connection ends the process"; "a takeover waits 15 seconds and closes old jobs"; "healthz fails after 3 minutes without a tick"; tests/integration/worker-start.test.ts: "the entry point checks the configuration and guards the console"; "it starts heartbeat, queues and metrics once, after it holds the lock"; "a standby starts none of them"; "SIGTERM stops them in reverse order"
- Design refs: ADR-0004
- Done when: SIGTERM ends the worker cleanly. `heartbeat`, `register` and `metrics` are neutral stub files that `main.ts` already calls; T-158, T-040 and T-119 replace them and do not change `main.ts`; DoD checklist complete

### T-040 — Queue registration with one stub handler per queue
- Requirement: R-033, NR-016
- Acceptance: R-033: "Two workers"
- Tests first: worker/register.test.ts: "every queue of ADR-0004 is registered with its policy"; "each stub ends its job without work"; tests/integration/worker-queues.test.ts: "the real entry point takes a job of each queue"; "schedules exist for tick, reconcile, daily-snapshot and maintenance"
- Design refs: ADR-0004
- Done when: The handlers are `tick`, `installation-reconcile`, `app-sync` (for both sync queues), `app-enrich`, `star-backfill`, `daily-snapshot` and `maintenance`. Later tasks replace one handler file each; DoD checklist complete

### T-141 — TLS between every running service and PostgreSQL
- Requirement: NR-024
- Acceptance: NR-024: "TLS to PostgreSQL"; "A connection without TLS is refused"
- Tests first: tests/system/tls-services.test.ts: "each connection of web and worker, the lock connection included, is TLS 1.2 or higher in pg_stat_ssl"; "worker does not start when the certificate of db is from another authority"
- Design refs: NFR-8, SR-16; plan C-11
- Done when: The test fails when `ssl` is turned off for one service; DoD checklist complete

### T-153 — Connect the gateway: budget, breaker, test requests, pause records, token requests
- Requirement: R-032, R-037, NR-005
- Acceptance: R-037: "Secondary limit"; "No time is given"; "Two jobs at the edge"; "A 304 is free" · R-032: "One type of request fails for every app"; "One good answer keeps the breaker closed"; "No good answer opens the breaker"; "Requests without a repository"; "A background read fails"; "The budget of the test requests"; "A rate-limit pause"; "One failing and one healthy app"; "The test cannot be made"; "Several apps fail at the same moment"; "An outage with the budget used up"; "Only two working apps" · NR-005: "Retries"
- Tests first: tests/integration/gateway.test.ts, against the fake GitHub: "two jobs at the edge send one request"; "a failure that the rules call suspicious sends test requests, and the fake receives them"; "the failing sync waits for the test, and its failure counts only after an answer"; "an open breaker lets no sync request out and writes one row"; "tests repeat every 30 seconds and the first answer starts the tick"; "test requests use the shared budget, then scheduled tokens"; "a failed background read sends no test"; "retry-after 600 writes one rate_limit row and nothing leaves"; "a token request and a repository list use the same budget and breaker"; "a secondary limit reaches the usage event"; "requests and the 304 ratio reach the metrics"; "after a restart the breaker starts closed"; "the repeated test asks new apps"; "a pause that waits for a deletion is not recorded"; "every handler of the worker gets the same gateway and the same token memory"; "a test request has the purpose probe, is sent once, and carries no validator of the app that failed"; "any answer of GitHub to a test request counts as an answer, also a token request that is refused with a status"; "an outage of the token request counts as no answer, and the breaker opens"; "a test request fails only if the budget has no room, GitHub has asked for a pause or the database is out, never because of one app"; "GET /rate_limit leaves with a cost of 0, also without room in the budget"; "an answer to a request with the JWT of the App does not change the numbers of the installation"; "a test request that is given up after 45 seconds is cancelled"; "a repeated started adds no second open outage row"; "a repeated becamePartial or ended changes nothing"; "a pause that Delete all data drops resolves"; "a write of a pause ends at its time limit"; "a 429 or a 403 for a limit to a token request reaches the budget with its time"; "while the breaker is open a token request for a test leaves, and one for a sync does not"; "the apps of a test come in a fixed order, so the same seed gives the same choice"; "an open breaker does not hold up the stop of the worker"; "a pause ends although the App got too many permissions during it"; "a refused request that does not count for an app still names the expected time"; "while the breaker is open a request of installation-reconcile and its token request leave, and during a rate_limit pause they do not"; "a pause of a token request ends with an answer to a token request, not with one of rate_limit"; "with all 50% used the test waits for the hour of GitHub, and then ends the pause"; platform/github/breaker/breaker.test.ts: "with 2 healthy apps, the failed one among them, an answer of rate_limit keeps the breaker closed, and with 3 it does not"; "two healthy apps that fail at the same moment open nothing while rate_limit answers, and each counts its own failure"; "an open breaker with 2 healthy apps left closes when rate_limit answers"; "the same two rules hold with 2 healthy apps beside one that fails already"
- Design refs: ADR-0005; openspec/changes/outage-and-lifecycle-rules; ADR-0007
- Done when: No stub is left under `platform/github/`. The rules are those of RF-1. The worker makes one gateway and one token memory, in `worker/run.ts`, and hands them on in `WorkerContext`. The gateway needs the tokens, and the tokens need the gateway, so one of them gets the other as a function that is called later. The stubs of `Probe` and `PauseRecorder` are both in `platform/github/probe.ts`; the rest of "the stubs let every request pass" goes with them. `Probe.ask` sets the purpose `probe` and `mayRetry: false`, also for the request that stands in for a token request, and drops the validator, because it belongs to the app that failed. It gives `true` for every answer of GitHub, also for a `TokenError` with a status, and `false` for an outage failure, also one of the token request. It fails only for a cause that concerns every app: the gateway refused with `no_budget` or `rate_limited`, or the database is out. A call that reaches the 45 seconds of the breaker counts as not made. So `ask` has a shorter limit of its own, and gives `false` for a request that was sent and got no answer in time. `GET /rate_limit` has the cost 0. An answer to a request with the JWT of the App passes `numbers: null` to the budget, because its limit is not that of the installation. The waits inside `ask`, `apps` and `askRateLimit` end within the 45 seconds of the breaker, and a call that is given up is cancelled through its signal. The breaker repeats a write whose confirmation was lost, so `started` adds a row only if no outage row is open, and the other two change nothing the second time. Each of these writes has a time limit in the database. `Probe.apps()` has a fixed order. The breaker writes its pauses in the background, so a test waits for the row. The `wait` of the clock rejects when the worker stops, also without a signal of the caller, and no timer keeps the process alive. When a test could not be made, the caller gets the same `github_unavailable` as in an outage; this task lets it tell the two apart, for T-053 and T-100. `critical-paths.json` gets `platform/github/gateway.ts` (T-043), `platform/github/breaker/` (T-044), `platform/github/budget/` (T-045) and `worker/worker-stop.ts` (T-039), and each has 100% of its lines and branches tested. An open breaker lets `installation-reconcile` go on, with its token requests: `reconcile` in `IS_PAUSED` of `platform/github/breaker/index.ts` becomes `false`. This ends a pause during which the App got too many permissions: `tokens.get()` fails in every test until `installation-reconcile` has found them correct again. A `rate_limit` pause still stops it. The test of the expected time covers `withoutApp` in `gateway.ts`. With fewer than 3 healthy apps, the failed one counted if it was healthy until then, `GET /rate_limit` decides if no test request gets an answer (R-032 rules 3 and 4). T-044 built this for fewer than 2, so `ENOUGH_HEALTHY_APPS` and the tests that expect a pause with 2 change; DoD checklist complete

### T-156 — Schema: `last_attempt_at` and `last_full_sync_at` of an app (RF-1)
- Requirement: R-032, R-031, NR-017
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/integration/schema-sync-attempts.test.ts: "existing apps get last_attempt_at from last_synced_at, and last_full_sync_at stays empty"; "up, down, up gives the same schema"
- Design refs: openspec/changes/outage-and-lifecycle-rules §4
- Done when: Adds two nullable columns and nothing else; the number is the next free one when it is merged; DoD checklist complete

### T-162 — Schema: `renderer_version` and `warning_code` of a release (E-2)
- Requirement: R-021, NR-010, NR-017
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/integration/schema-release-notes.test.ts: "both columns are empty for existing releases"; "warning_code takes the same codes as repo_documents and refuses a sentence"; "up, down, up gives the same schema"
- Design refs: architecture §6; ADR-0006; `document-gaps-m0` E-2
- Done when: Adds two nullable columns with the types and the check of `repo_documents`, and nothing else in the database. The migration follows `0004_sync_attempts` and stands in `migration-names.ts`. The release factory names both columns; DoD checklist complete

### T-167 — Catalogue: empty states in two parts, a neutral source text, texts for files that cannot be processed (E-3, E-4, F-25)
- Requirement: NR-018, R-004, R-018, R-019, R-021, R-024, R-034
- Acceptance: NR-018: "No text outside the catalogue"
- Tests first: i18n/messages.test.ts: "each empty state with a heading has a heading of at most 50 characters and a body"; "every quoted string of requirements.md is in the catalogue" with the new quotes; components/devboard/prose.test.tsx: "the source label comes from common.source"
- Design refs: ux-spec.md S1, S3, S6 and §6; `document-gaps-m0` E-3, E-4, F-25
- Done when: `empty.heading` and `empty.body` for the roadmap, journeys, releases, community, sync center and scope; the two plain lines stay. New: `common.source`, the sentence of the community tab and the two texts with "couldn't be processed". `specs/requirements.md` quotes heading and sentence separately, in the same commit; DoD checklist complete

### T-047 — Slots, tick, order of the apps, attempts between slots, interval change (RF-1)
- Requirement: R-031, R-032, R-045, R-042, R-003
- Acceptance: R-031: "The interval changes"; "One broken repository" · R-032: "The next attempt"; "Failing apps do not jump the queue"; "No room is no attempt" · R-003: "The App was given write access"
- Tests first: features/sync/domain/slots.test.ts: "slots spread the apps"; "a changed interval recalculates all due times"; tests/integration/tick.test.ts: "the app whose last attempt started longest ago goes first"; "the tick runs at once when the breaker closes"; "attempts after failures 1 to 4 run in app-sync and take no scheduled token"; "without room in the shared budget the app waits for its slot"; "20 failing apps with old data do not go before a healthy app that is due"; "each tick with new limit numbers stores rate_limit_sampled"; "tokens that were released since the last request count"; "an app that is due reaches the queue app-sync-scheduled"; "the freshness port is called once per tick"; "an app without last_attempt_at goes first"; "an app without room that is due at its slot goes to app-sync-scheduled"; "a tick and a change of the interval at the same time do not deadlock"; "no sync is queued while the connection has too many permissions"; "an app after failure 1 to 4 that finds no room before its slot waits for the slot"; "the next slot is never later than one period after the sync started"; "an app after failure 1 to 4 that finds no room goes to app-sync-scheduled at its slot, and not to app-sync"; "a sync without room leaves last_attempt_at, and the app keeps its place in the order"
- Design refs: ADR-0005; openspec/changes/outage-and-lifecycle-rules; ADR-0007
- Done when: One run of the tick is one transaction. The stored tokens are those of the last request, so the tick calls `refreshed()` of `platform/github/budget/shares.ts` before it counts them. `slots.ts` gives the next slot after the end of a sync, never later than one period after its start (ADR-0005). `nextAttempt()` of T-046 takes it as `nextSlot`. `queueFor()` of T-046 knows no budget, so the tick itself chooses `app-sync-scheduled` when the shared budget has no room and the app is at its slot; DoD checklist complete

### T-169 — The worker gives its token back after "Delete all data"
- Requirement: R-039, NR-005
- Acceptance: R-039: "The worker forgets its token"; "The token during a pause"
- Tests first: tests/integration/forget-token.test.ts, with the real tick, a deletion through `deleteWithLock()` and the fake GitHub: "the first tick after a deletion revokes the held token at GitHub"; "the memory is empty before the request leaves, also when the revocation fails"; "a failed revocation is logged with a code and without the token, is not repeated, and the tick goes on"; "a new sign-in before the tick changes nothing: the old token is revoked"; "without a held token no request leaves"; "without room in the shared budget the revocation is refused, and the token ends by itself"; "a token request that runs during the deletion leaves no token behind"; "during a rate-limit pause no request leaves, the memory is empty at once, and the token is not revoked later either"; "a 401 to the revocation means that the token is already gone, and is no failure"; "a token that `drop()` names twice is revoked once"; "after a 401 a deletion still revokes the other tokens that have not ended"
- Design refs: ADR-0007 (Delete all data, steps 4 and 5); ADR-0002; ADR-0005 (Request gateway)
- Done when: The tick compares `data_generation` with that of its last run, outside its own transaction. `drop()` of T-042 empties the memory and hands back the token, and `DELETE /installation/token` is sent with it, through the gateway: it is counted in the shared budget, has the time limit of 15 seconds. It is no sync request, so its failure starts no test of the breaker. If the shared budget has no room left, the revocation is refused and not repeated. A token that could not be revoked ends by itself, at most 1 hour after it was made. T-109 proves the same with the real endpoint. `drop()` returns a list, which can name a token twice or one that has ended. It waits for token requests that are running, at most 15 seconds. Today the gateway calls `drop()` after a `401` and throws its list away. The list can name tokens that are still valid, and nobody can revoke those early any more. After this task they are not lost: the first tick after a deletion revokes them too. **Open question for the user, not decided:** this text asked until now that the revocation leaves the reserve of the scheduled sync free, as ADR-0005 ("Guaranteed share") asks of all other work. The code lets it use the reserve (`revoke` in `shares.ts`), because R-039 wants the token revoked within one tick. The limit of 50% counts in both cases. Recommended: allow it; DoD checklist complete

### T-054 — Sync runs and items: progress, results, retry
- Requirement: R-005, R-034, R-042
- Acceptance: R-005: "Starting twice" · R-034: "Twice in a row"; "An automatic sync runs" · R-042: "The end of an import"
- Tests first: tests/integration/sync-runs.test.ts: "counts add up"; "a repeated start returns the active run"; "retry takes only failed apps"; "a deferred item has a reason and a time"; "the tick queues a waiting item when there is room"; "an item that ends during a deletion writes nothing and does not deadlock"; "the end of an import run records import_completed once, through usage/record-event; a refresh records none"; "a run with the trigger scheduled or webhook is never the active run"
- Design refs: architecture §7; ADR-0007
- Done when: Used by import and refresh. The step that ends the run decides who records the event, and the event follows the commit. This task replaces the stub `readWaitingItems(tx)` in `features/sync/application/waiting-items.ts`: the items that wait longest first, each with `manual` or `import` from its run. The tick checks the budget and queues them itself, in the order of the app IDs; DoD checklist complete

### T-150 — Simulation harness; pacing and stop cases
- Requirement: R-031, R-033, R-037, NR-005, R-032
- Acceptance: R-031: "Pacing without any 304" · R-033: "A ten-minute stop" · R-037: "The cap" · R-032: "A rate-limit pause"
- Tests first: pacing.sim.ts: rows of the ADR-0005 table; stop.sim.ts: "10-minute worker stop"; "retry-after 600"; support: "the harness calls the real slot, budget, breaker and retry code"
- Design refs: ADR-0005
- Done when: 0 cases over 15 minutes. If a limit fails: stop and report; do not loosen it. **Stopped at its limit, not merged:** 16 of 143 cases fail with the rules of today. 15 of them wait for question 14 and one for question 15 of the implementation report; DoD checklist complete

### T-055 — Outage and failing-app simulations: the limit within 10% (RF-1)
- Requirement: R-031, R-032
- Acceptance: R-032: "The age minus the stop"; "Up to 10% of the apps fail and then recover together"; "Failing apps and an outage together"; "One type of request fails for every app"; "More than 10% of the apps fail"; "Every app of a small instance is broken"; "The displayed age is the real one"; "A rate-limit pause"; "Random failures"; "The same apps, or others, fail again and again"; "One app that is broken while GitHub is out" · R-031: "One broken repository"
- Tests first: outage.sim.ts: "1 to 200 apps, a full outage of 1 to 15 min and 30 min, 502 and timeouts"; "5 to 200 apps, one type of request failing for every app"; "20 of 200 failing before, during and until the middle of an outage"; "random failures: pauses are justified, ages are true, G3 value, share left out and strict value printed"; broken.sim.ts: "1 of 5, 1 of 10, 5 of 50, 10 of 100 and 20 of 200 fail for an hour and recover together, at 5 and 15 minutes"; "30, 60 and 100 of 200: worst age printed, no limit"; "relapse: the table of R-032 with the same and with changing groups, at 5, 10 and 15 minutes, true age without subtracting pauses"; "repaired apps are synced within 15 minutes"; "one app that always fails"; "one broken app and a full outage of 5 minutes"; "3 of 3 apps broken"; "200 apps with answers of 3, 4 and 6 seconds on average: worst age printed, no limit"; "200 apps with answers of 2.4 seconds on average during a full outage: worst age printed, no limit"
- Design refs: openspec/changes/outage-and-lifecycle-rules §3; R-032
- Done when: **Limit: 15 minutes for every healthy app, in every case with at most 10% of the apps failing or recovering, both for the true age minus the real outage and for the age minus the recorded pauses.** The report prints both, and the number and length of pauses without an outage. At least 100 seeds per row, and a new seed base may be used at any time: the model leaves more than a minute. If one run passes 15 minutes: stop and report the seed and the figures, and change neither the limit nor the rules. Everything beyond 10%, random failures, slow answers, and one app with one failing type of request are printed without a limit. CI runs `pnpm test:sim` from here on; DoD checklist complete

### T-157 — Write the result of a sync: success, counted failure, ended by a pause (RF-1)
- Requirement: R-032, R-031, NR-016, R-003
- Acceptance: R-032: "The next attempt"; "No room is no attempt" · R-003: "The token answer lists write access"
- Tests first: tests/integration/record-result.test.ts: "a counted failure stores the failure count, the code, last_attempt_at and next_sync_at, and leaves last_synced_at alone"; "failures 1 to 6 give 1, 2, 4 and 8 minutes, then the slot"; "a success sets the count to 0, clears the error code and stores last_attempt_at and next_sync_at"; "a sync that a pause ends changes no column of apps"; "a sync without room in the shared budget is due at its slot and counts as no failure"; "a full pass stores its start time in last_full_sync_at, another sync does not change it"; "a late failure does not overwrite the result of a sync that started later"; "a result that is written during a deletion does not deadlock"; "a write that waits longer than 5 seconds for a deletion fails without a change and counts no failure"; "a sync that got a token with wrong permissions stores only the code connection_error: the failure count and last_synced_at stay, and the app is due at its next slot"; "a sync without room does not change last_attempt_at"
- Design refs: openspec/changes/outage-and-lifecycle-rules; R-032 rules 2, 7 and 8; ADR-0007
- Done when: One transaction with the row lock of ADR-0007. Whether a failure counts comes from `GatewayError.isAppFailure`, not from a list of codes of its own. A `TokenError` keeps its own handling. The new values come from `nextAttempt()` of `features/sync/domain/retry.ts`, with the slot of T-047. If it gives `null`, no column of the app changes. A sync without room is no attempt: it changes `next_sync_at` and leaves `last_attempt_at`. A refused token (`token_refused` or a `TokenError`) arrives as `no_token`. `storeSync()` of T-052 writes only `last_synced_at`. This task writes the other columns: `last_attempt_at`, `next_sync_at`, the failure count, the error code and `last_full_sync_at`; DoD checklist complete

### T-053 — `app-sync` job
- Requirement: R-031, R-034, NR-015, R-042, R-032, R-018, R-012, R-003, NR-016, R-036
- Acceptance: R-031: "The daily full pass"; "One broken repository"; "The age starts at the start of the sync"; "The full pass finds what has no new date" · R-018: "Milestone changes without a push" · R-032: "The next attempt"; "GitHub refuses the token"; "The test cannot be made" · R-012: "The file reaches the overview" · NR-016: "An item changes during a sync"; "A part of the items cannot be read"; "GraphQL is behind the probe" · R-003: "A sync is running when the access is found"; "The token answer lists write access" · R-036: "What is an access error"
- Tests first: tests/integration/app-sync.test.ts: "stores all parts"; "last_synced_at is the start time"; "one bad file does not stop the sync"; "the daily full pass ignores validators"; "one broken repository does not delay others"; "a stored sync gives sync_completed and a failed one sync_failed, with trigger and duration"; "sync_failed holds a fixed code only"; "both sync queues run the same handler"; "documents, waiting items and events are called through their ports"; "a sync that found changes queues app-enrich"; "duration and failures reach the metrics"; "a failed sync stores its result through the real handler, and the next tick after 1 minute queues the app again"; "a sync ended by a pause leaves the row of the app unchanged"; "24 hours after last_full_sync_at, the start of the last full pass, the next scheduled sync is a full pass"; "the second sync sends the stored validators"; "a sync that ends after a deletion queues no job"; "the daily full pass calls trends/queue-backfill"; "a sync without a token because of too many permissions counts no failure"; "the settings of .devboard.yml are applied through their port right after the documents, in the same transaction, at every stored sync"; "items are read from last_synced_at minus 10 minutes, and all open items when it is empty"; "the start time is taken before the first request whose answer is stored"; "the daily full pass ignores the limit too, and reads missing open items by number"; "a sync that is running when the status becomes excess_permissions stores nothing and counts no failure"; "a token that is refused with wrong_permissions ends the sync: nothing that it read is stored, its error code is connection_error, and the failure count of the app stays"; "a sync whose test of the breaker could not be made counts no failure"; "an error with isAppFailure false counts no failure"; "github_unavailable, rate_limited and not_tested end the sync as paused, no_budget as no_room, every TokenError as no_token, token_refused as no_token too, and any other GatewayError as failed with its isAppFailure"; "a repository with another ID: nothing that the sync read is stored, and installation-reconcile is queued"; "a 404 of the repository does the same"; "the last commit, the numbers and the file IDs come from one read, only when the repository or the issues have changed"; "a 401 to a request of the sync ends it as no_token: nothing is stored, and no failure counts"; "a 404 of GET /repos/{owner}/{repo} stores access_revoked, and the app is in the sync error state at once"; "a 403 for the repository, or a 404 for something else in it, does so only after 3 failures in a row"; "another repository with the name of the app counts as a failure, and its code is not access_revoked"; "a read without a validator leaves none stored"; "a sync in which every answer was 304 prepares and stores the documents too"; "a store that ends with name_taken queues installation-reconcile"; "a sync that ends with not_tested leaves the row of the app unchanged, and the app stays due"; "a last_synced_at after the start of the sync gives no limit: all open items are read, and missing ones by their number"; "when GraphQL is behind the push that the probe saw, the validator of the repository is not kept, and the next sync finds the commit"; "a push to another branch keeps the validator"; "a result that the store discards, or that ends with name_taken, writes no documents"; "a database error in the store leaves no parameter of the statement in the log"; "a scheduled job whose app is no longer due ends without a request, and a job in app-sync runs also if the app is not due"; "a job in app-sync with a waiting item of a run counts as manual or import, by the kind of the run"; "a refresh of an app with 5 failures sets the count to 0"; "a refresh whose test could not be made, because the database of DevBoard was out, does not say that GitHub isn't responding"
- Design refs: ADR-0004, ADR-0005; ADR-0007
- Done when: An app with 500 open items syncs in under 30 s against the fake. The settings are applied also when no file changed or the file is gone. `GatewayError.isAppFailure` decides whether a failure counts for the app. A `TokenError` keeps its own handling. The end of a sync is a `SyncEnd` of `retry.ts`. A `401` never counts for an app: the `GatewayError` `token_refused` and every `TokenError` end the sync as `no_token`, so the app waits for its slot instead of staying due at every tick. Only a `404` for the repository itself gives `access_revoked`. The gateway gives `not_found` also when another repository has the name now; the two differ by `status`, which is 404 only for the real one. That case counts as a failure of the app. No reason in the catalogue says it exactly, so it stores `github_error` until the user has decided on a text (section 6 of the implementation report). The fake GitHub needs `webUrl: "https://github.com"`, as in `reads.test.ts`; with its own address every link is refused. The reads of T-049 get the owner with GitHub ID and current login. The order is `readSyncStart()`, the reads, `prepareDocuments()`, `storeSync()`. `prepareDocuments()` runs outside the transaction and in every sync, also when every answer was `304`: with `branch: null` it renders what an older version of the pipeline made. `storeDocuments()` runs only in `alongside` of `storeSync()`, which the store calls only for a result that it accepts, never for a discarded one. The error of a failed statement holds its parameters, so also texts of a private repository: give it only to the logger, which leaves out message and cause, and never put its text into a line, an event or the job. **Open question for the user, not decided:** with `branch: null`, a file that is rendered again has relative links to `HEAD`, not to the synced commit as ADR-0006 asks, and they stay so until the file changes. The commit is not stored. Reading the branch for an older renderer version, as the review of T-051 suggests, would correct this with one GraphQL request for each app, but NR-010 says "without a request to GitHub". Until this is decided, leave `branch: null`. Notes are not affected, because their links use the tag. An item stands in `issues.gone` only after GitHub was asked for it by its number (ADR-0005). If the store gives `name_taken`, another app still has the new name, so the sync queues `installation-reconcile`. **Open question for the user, not decided:** how such a sync counts. Suggested: it is no failure of the app, the reconcile is queued, and the app is tried again at its next normal slot and not at every tick. A `GatewayError` `not_tested` ends the sync as `paused`: without a failure and without an attempt, and the app stays due. The code is never stored: `SYNC_ERROR_CODES` does not have it. If `last_synced_at` lies after the start of the sync, because the clock was set back, it gives no limit: the sync reads all open items, and asks for missing ones by their number, as in the daily full pass. GraphQL can be behind REST for the repository too. If the probe saw a push that the GraphQL read does not have yet, the sync stores the validator of the repository empty, so that the next sync reads again; `store.ts` needs no change for that. The commit alone does not show it, because `pushed_at` also changes with a push to another branch. So `readDefaultBranch()` also asks for `pushedAt`, and the read is behind if that is older than `pushedAt` of the probe. This was never tried with the real GitHub (T-136). "No longer due" is `isDue()` of `slots.ts`, with the clock of the database. By ADR-0004 only a job in `app-sync-scheduled` ends for this reason; one in `app-sync` always runs. The payload of both holds only the app ID. Who pays, and which trigger the event names, comes from the items of the runs: `startItems()` in `features/sync/application/runs.ts` gives manual or import, and the `automatic` trigger if no run waits for the app. In `app-sync` that is `webhook`, also for an attempt after failure 1 to 4 and for an unhide, because nothing tells these apart. From T-100: that refresh fails with a reason about DevBoard, such as `internal_error`, and not with `github_unavailable`. The 30 s for 500 open items count for a refresh of one app, through the real handler; DoD checklist complete

### T-057 — Restart and conditional-request tests
- Requirement: R-033, R-031, NR-016
- Acceptance: R-033: "Killed during a sync" · R-031: "Two-hour soak"
- Tests first: "killed during a sync, the app syncs on the next tick"; "nothing but the running sync is lost"; "a second pass over unchanged data is all 304"
- Design refs: ADR-0004
- Done when: The 304 ratio is printed; DoD checklist complete

### T-158 — Heartbeat, and closing of pause rows that a killed worker left open
- Requirement: R-033, NR-016
- Acceptance: R-033: "Killed during a pause"
- Tests first: tests/integration/heartbeat.test.ts: "a standby never writes seen_at"; "the real entry point writes seen_at every 10 seconds"; "an open outage row of a killed worker ends at the last heartbeat, before the first new one"; "an open rate_limit row stays open until blocked_until"; "nothing is written while the instance is unconfigured"; "a heartbeat that waits for a deletion writes nothing"
- Design refs: ADR-0004; ADR-0007; plan.md C-14
- Done when: `worker-stop.ts` is a neutral stub that gets the time of the last heartbeat; T-039 replaces it; DoD checklist complete

### T-039 — Recording of worker stops (RF-3)
- Requirement: R-033
- Acceptance: R-033: "A rolling restart is recorded"; "One threshold"; "A standby cannot hide a stop"; "No false stop"
- Tests first: tests/integration/worker-stop.test.ts: "a gap of 11 seconds is recorded and one of 10 is not"; "the first start after unconfigured records nothing"; "a waiting standby does not hide a stop"; "the real entry point records a stop of 3 minutes after a kill"; "a stop that waits for a deletion is not recorded"
- Design refs: RF-3; ADR-0004; ADR-0007
- Done when: `WORKER_STOP_THRESHOLD_SECONDS` is the only threshold in the code. The threshold is the 10 seconds of ADR-0004, accepted with RF-3; DoD checklist complete

### T-056 — Two-worker test
- Requirement: R-033, NR-016
- Acceptance: R-033: "Two workers"; "Taking over"; "A rolling restart is recorded"
- Tests first: "only the holder works and writes the heartbeat"; "SIGKILL, a lost lock connection and a rolling restart leave one worker"; "each takeover records one worker_stop"; "no app is synced twice at once"
- Design refs: ADR-0004; RF-3
- Done when: Real processes, not mocks; DoD checklist complete

## M3 Import and control

The owner can connect, import, hide and purge repositories.

### T-064 — Hide and unhide API
- Requirement: R-007
- Acceptance: R-007: "Unhide later"; "A sync is running while the app is hidden"
- Tests first: tests/integration/visibility.test.ts: "a hidden app is not picked by the tick"; "a running sync of a hidden app is discarded"; "unhide makes the app due at once"; "an unknown ID gives 404"; "unhide queues the app through sync/queue-app"; "an unhide that waits for a deletion queues nothing"
- Design refs: specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. This is the first route of `web` that queues a job. `boss.send` in `platform/jobs/send.ts` can need a second connection when its cache is empty, while the transaction holds the first one. A test with a full pool and an empty cache shows that the route neither blocks nor loses the job; if it does, this task repairs it in `send.ts`. The tick reads only apps with `visibility` = `visible`, and this task writes that column. The call is `queueAppSync({ appId, jobs })` with the transaction that changes the visibility, as T-053 builds it; DoD checklist complete

### T-066 — Purge transaction
- Requirement: R-008, NR-013, NR-004, NR-023
- Acceptance: R-008: "Purge"; "Only hidden apps can be purged"; "The purge is rolled back"; "The clean-up of unused people fails" · NR-013: "Shared contributors" · NR-023: "Events"
- Tests first: tests/integration/purge.test.ts: "only the ID stays"; "a visible app gives 409"; "an error before the commit gives rolled_back and keeps all rows"; "a failed clean-up of people still gives 204"; "a lost commit answer gives result_unknown"; "p95 under 500 ms with 200 apps"; "a purge records one security event with the internal ID only"; "a purge that waits for a deletion writes no exclusion"; "jobs that are left hold only the internal app ID"
- Design refs: ADR-0007
- Done when: Contract test passes. The repeat of a failed clean-up is in `installation-reconcile` since T-058; DoD checklist complete

### T-058 — `installation-reconcile`: new grants, revoked access, suspended App
- Requirement: R-006, R-003, NR-013, R-042, R-004, R-032
- Acceptance: R-006: "Access is revoked"; "A failed listing deletes nothing"; "The App is uninstalled"; "A request during a running reconcile is not lost"; "A renamed repository" · R-004: "An organisation repository is ignored" · R-003: "The installation is found"; "The installation is suspended"; "The App was given write access"; "The permissions are read-only again"; "The permission check fails"; "A change waits for the owner"; "The first connection cannot be checked" · R-032: "Too many permissions during a pause"
- Tests first: tests/integration/reconcile.test.ts: "a missing page deletes nothing"; "revoked access deletes the app's data"; "404 of the installation deletes all apps"; "an excluded ID is not imported"; "five requests give one more run"; "an organisation repository is ignored"; "the first accepted installation stores one github_connected"; "revoked access uses the same deletion as a purge"; "a reconcile that waits for a deletion writes nothing"; "a write permission of the installation stops before the listing"; "correct permissions connect again"; "a failed check keeps the status"; "a waiting change does not stop the sync"; "a first connection whose check fails is not connected"; "the installation ID is committed before the first token is asked for"; "excess_permissions stays until a check has found exactly the four read permissions, and no token is given out during the check"; "a listing with isComplete false revokes nothing"; "with an open breaker it still runs, and finds the permissions correct again"; "one repository is removed and another added while the list is read: the one that slipped between two pages is not deleted"; "a public repository that was taken out of the installation is deleted, although GitHub still answers for it"; "a hidden app that was renamed gets its new name, and the app that has its old name now can store its sync"; "two apps that swapped their names both get the right one, also if one of them is hidden"; "a name that an app outside the listing still holds stops no other update"
- Design refs: ADR-0002, ADR-0007
- Done when: All scenarios of R-006 have a test. The check reads the installation that this job reads anyway, so it sends no extra request. The order is: read the installation with the JWT of the App, check its permissions, commit the installation ID and the status, and only then ask for a token, because the token module reads both from the database. `excess_permissions` never becomes `checking`, because every other status lets the token module give out tokens again. A repository counts as revoked only if it is missing from a listing whose `isComplete` is `true` (R-006). Such a listing can still lack a repository that slipped between two pages while it was read. So before anything is deleted, the missing ones are confirmed by a second complete listing, and one that is in it stays. `GET /repos/{owner}/{repo}` alone cannot confirm it, because GitHub answers for every public repository, also without access. The check sends the JWT of the App as `credential` of its request, with the purpose `reconcile`. With the status `excess_permissions` the token module gives out no token, so a check that needs one could never find the permissions correct again, also not while the breaker is open. The job stores the owner and the name of the listing for every app whose names differ, by GitHub ID, also for hidden apps: they are never synced, so nothing else corrects their names, and the app that has the old name now would end with `name_taken` every time. The unique index `apps_full_name` is checked for each row at once and cannot be deferred. So one transaction locks the apps in the order of their ID, gives those that change a temporary name that GitHub does not allow, and then the right one. A public repository that was removed from the access of the App is found only here, because GitHub answers for every public repository. **An assumption, not decided (question 17 of the implementation report):** before everything is deleted after a `404`, the job looks for a new installation of the owner, waits 5 seconds, reads the old one again and looks once more. Every run also deletes the people whom nobody needs any more, with `deleteUnusedPeople()` of `features/portfolio/application/ports/delete-app-data.ts`: this is the repeat that T-066 and R-008 count on. It deletes each app in a transaction of its own, because a transaction that writes may take 10 seconds at most; DoD checklist complete

### T-059 — Connection API and return from the installation
- Requirement: R-003, NR-008
- Acceptance: R-003: "The installation is found"; "A foreign or forged installation"; "The App was given write access"; "Return from GitHub without a session"; "The token answer lists write access"
- Tests first: tests/integration/connection-api.test.ts: "a foreign installation_id is ignored"; "an installation of another account is refused"; "missing, suspended and too many permissions are reported"; "a connection that waits for a deletion is not stored"; "/github/setup without a session gives 303 to /sign-in"; "the link for too many permissions leads to the registration of the App"; "Check again while the status is excess_permissions does not change the status"; "the connection names the error connection_error of the last sync, and no error after a sync that succeeded; its status does not change"
- Design refs: specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. The redirect is an option of the route kit, which is critical code: 100% of its lines and branches have tests. The contract gets one more field for this error in `GithubConnection`, and the types are generated again; DoD checklist complete

### T-060 — Import preview and import
- Requirement: R-004, R-005, R-006, R-042
- Acceptance: R-005: "100 repositories"; "Some repositories fail"; "The import stops"; "Starting twice"; "The budget is used up" · R-006: "A repository is granted later" · R-042: "The end of an import"
- Tests first: tests/integration/import.test.ts: "45 repositories, 3 forks, 2 archived give 42"; "a second start returns the running import"; "4 failures do not stop 96"; "a killed import resumes"; "the first snapshot is written"; "a repository granted later is imported"; "the end stores import_completed with repo_count, failed_count and duration_ms"; "import items run in the queue app-sync with priority 3"; "an imported app queues its star backfill"; "each imported app gets the next slot number"; "the first import sets the status to active"; "an import that waits for a deletion writes nothing"; "each imported app gets a star_backfills row with the star total of its first snapshot: pending, or complete if the total is 0"
- Design refs: ADR-0005; specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. T-054 records `import_completed`; the test here proves the whole path. The slot of a new app is `slotOfApp()` of `features/sync/domain/slots.ts` with its number, stored in `sync_slot`. `startSyncRun()` returns the active import, also if new apps were stored just before in the same transaction, and these are then in no run. So look for the active import before new apps are stored, or put them into a run of their own later; a test shows that no app is left out. An import never gets the status `stopped`: its items wait until there is room or the pause is over, and the tick starts them again. **Built and merged, but not `done`:** its scenario "100 repositories" asks for less than 2 minutes, and the merged code took 126 and 127 s against the fake GitHub. The faster import is on the branch of T-065; this task is done with the first green full run after that merge; DoD checklist complete

### T-061 — Onboarding step Connect with Stepper
- Requirement: R-003, R-004
- Acceptance: R-003: "The permission summary"; "The installation did not finish"; "The installation is suspended"; "The App was given write access"; "The token answer lists write access" · R-004: "The personal-account limit is stated"
- Tests first: features/onboarding/ui/connect-step.test.tsx: "lists the four read permissions"; "states the personal-account limit"; "checking, failed and suspended states"; "too many permissions: the message with the link to the App settings"; "the connection error of the last sync, with the link to the App settings"
- Design refs: ux-spec.md S1; constraint 7
- Done when: Axe finds nothing in any state. One slot file per later step; DoD checklist complete

### T-062 — Onboarding step Scope
- Requirement: R-004
- Acceptance: R-004: "Default choices and live count"; "The preview follows the switches"; "GitHub controls the grant"; "No repository was granted"; "Going back keeps the choices"
- Tests first: features/onboarding/ui/scope-step.test.tsx: "forks off, archived on"; "the count follows the switches"; "choosing another grant changes nothing and links to GitHub"; "0 repositories"; "preview failed with Retry"; "Back keeps the choices"; "states the personal-account limit"
- Design refs: ux-spec.md S1; constraints 5 and 7; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-004 except the README pass; DoD checklist complete

### T-063 — Onboarding step Import with progress
- Requirement: R-005
- Acceptance: R-005: "Some repositories fail"; "The import stops"
- Tests first: features/onboarding/ui/import-step.test.tsx: "progressbar values equal the text"; "announces every 10 and the end"; "lists failures and retries them"; "Resume import"; "leaving the page does not stop the import"
- Design refs: ux-spec.md S1
- Done when: Polls every 2 seconds and stops at the end. An import never gets the status `stopped` (T-054): after a kill of the worker it goes on by itself, which R-005 allows. So the state "The import stopped after 37 of 100 repositories" of ux-spec S1 and "Resume import" have no cause today. Build them against the contract, which has the status, and say so in the PR; DoD checklist complete

### T-065 — Load test: import of 100 repositories
- Requirement: R-005, NR-005
- Acceptance: R-005: "100 repositories"
- Tests first: "100 public repositories are visible in under 2 minutes with realistic delays"; "one app and four apps whose files and release notes all reach the time limit of 5 s: the time of each sync is measured"
- Design refs: ADR-0005; plan §7
- Done when: The measured time is in the PR. Over 2 minutes: stop and report. Measure also apps whose Markdown files and release notes all reach the time limit of 5 s, one alone and several at once, against the job limit of 270 s (`oneSync` in `platform/jobs/queues.ts`). All parses of the worker wait in one queue, but 4 syncs run at once. By the code, one app has up to 6 files and 10 notes, so 80 s, and 130 s if stored notes are rendered again in the same sync; the review of T-051 counted about 145 s. Four such apps at once need more than 270 s in both cases. `renderMarkdown()` takes no abort signal, so a sync that has run out of time still leaves its parses in the queue. Over 270 s: stop and report. Measure also a very large repository, one alone and among many apps: a sync that needs more requests than the budget gives in one interval stores nothing and keeps its place at the front, so it can take the scheduled budget again and again (suspected in the security review of T-053, never run). A failed full pass stays a full pass and pays for everything again; DoD checklist complete

### T-067 — Excluded repositories API and re-import
- Requirement: R-008, R-006
- Acceptance: R-008: "Unhide a purged repository" · R-006: "A purged repository stays out"
- Tests first: tests/integration/excluded.test.ts: "holds IDs only"; "removal imports the repository, also a fork"; "pages of 50"; "a purged repository stays out of a later import"; "a re-import that waits for a deletion queues nothing"
- Design refs: specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. **Built and merged, but not `done`:** R-008 asks that a purged repository is imported again "also if it is a fork or archived", and the test "removal imports the repository, also a fork" does not exist. As built, such a repository stays out if the saved choices leave it out. A solution is on a branch and waits for question 24 of the implementation report; DoD checklist complete

### T-068 — Races of purge with sync and reconcile
- Requirement: R-008, R-006, NR-013
- Acceptance: R-008: "Work in progress cannot bring data back" · R-006: "A failed listing deletes nothing"
- Tests first: "a sync that ends after the purge writes nothing"; "a reconcile that listed before the purge does not import"; "shared contributors of another app stay"
- Design refs: ADR-0007
- Done when: Each race is forced with locks, not with waiting. **Built and merged, but not `done`:** no independent review of 5bad709 is known. The third example of the scenario, the star backfill, belongs to T-089; DoD checklist complete

## M4 Overview

S2 answers "what needs me" at every width.

### T-069 — Status rules
- Requirement: R-011
- Acceptance: R-011: "Rule table"; "A pre-release counts as published"; "A draft release does not count"; "Invalid workflow state"
- Tests first: features/portfolio/domain/status.test.ts: one test per row of the R-011 table; "pre-releases count and drafts do not"; "an invalid stage is none"
- Design refs: FR-6; A-AR3
- Done when: Pure function; DoD checklist complete

### T-070 — Attention score, breakdown, flag, tie-breaks
- Requirement: R-013, R-015
- Acceptance: R-013: "Points"; "Default order and tie-break"; "Further tie-breaks" · R-015: "Thresholds"; "A sync error alone"
- Tests first: features/portfolio/domain/attention.test.ts: one test per row of both tables; "the order is B, A, C"; "breakdown points add up to the score"
- Design refs: FR-8, FR-9
- Done when: Pure function; DoD checklist complete

### T-071 — Overview query and `GET /v1/apps`
- Requirement: R-010, R-013, NR-004, R-032, R-036
- Acceptance: R-010: "Open issues do not include PRs" · R-013: "Default order and tie-break" · NR-004: "The number of queries does not grow"; "Page limits" · R-032: "Every app of a small instance is broken" · R-036: "A new app during a long partial outage"
- Tests first: tests/integration/overview.test.ts: "same number of queries for 10 and 200 apps"; "open issues without PRs"; "hidden apps only with visibility=hidden"; "limit above 200 gives 422"; "an app in the sync error state is marked, one failed sync is not"; "the status of .devboard.yml comes through its port"; "after 30 minutes of a partial outage every visible app is in the sync error state and has the 4 points for it, and at 29 minutes none is"; "a newer and shorter pause does not hide the outage_partial row that reached 30 minutes"; "an app that was never synced is in the sync error state while a long partial outage lasts, and not after it"
- Design refs: architecture §7
- Done when: Contract test passes; p95 under 300 ms with the load fixture. `syncErrorState()` of T-046 gets the newest `outage_partial` row that lasted 30 minutes, open or ended, and not simply the newest pause; DoD checklist complete

### T-072 — Score breakdown popover (A-UX13)
- Requirement: R-014
- Acceptance: R-014: "Opening"; "Closing"; "Hover alone"; "An archived app"; "The breakdown cannot load"
- Tests first: components/devboard/attention-score.test.tsx: "click, tap, Enter and Space open it"; "Esc closes and returns focus"; "hover does not open it"; "points add up"; "archived and zero"; "load error with Retry"
- Design refs: ux-spec.md S2; constraint 3
- Done when: All scenarios of R-014 pass; DoD checklist complete

### T-149 — Spike: rows that grow in a virtualised native table
- Requirement: R-010
- Acceptance: R-010: "Long lists"
- Tests first: A throwaway page answers: "do 200 rows of unequal height keep the scroll position"; "does Tab reach every row"
- Design refs: ux-spec.md S2; plan §7
- Done when: Half a day at most. The note says which way T-073 takes. No code is merged; DoD checklist complete

### T-073 — Overview table, wide and compact, virtualised with sticky header
- Requirement: R-010, NR-004, NR-001, R-042
- Acceptance: R-010: "All fields at every width"; "Missing values"; "Loading"; "Long lists"
- Tests first: features/portfolio/ui/overview-table/*.test.tsx: "every FR-5 field in both layouts"; "missing values have a text"; "the focused row and 5 on each side stay mounted"; "aria-rowcount and aria-rowindex"; "10 two-line skeleton rows"; "overview_viewed is stored once per visit with app_count and render_ms"; "a failing app that is being refreshed reads Syncing…"; "the list is loaded again when the breakdown gives another score"; "an app that comes in two pages shows once, and fewer apps than total load the list again, once"
- Design refs: ux-spec.md S2; architecture §8
- Done when: Tab reaches all 200 rows in order. The slots are `strip`, `states`, `toolbar`, `cards` and `row-actions`; later tasks fill one file each. A failing app stays `error` in the list while it is tried again, so "Syncing…" of a refresh (R-034) comes from the state of its run (`items` of `SyncRun`), not from `freshness` of the list. If the breakdown gives another score than the list, load the list again; `attention-score.tsx` needs a way to say so. An app can move between two pages while they are read: remove double apps by their ID, and load again if fewer than `total` arrived, but not without end. **Open question for the user, not decided:** when the bar beside the score is full. Suggested: at the highest score among the visible apps (`highestScore` of `AttentionScore`). **Open question for the user, not decided:** whether an unknown number of open issues shows as "—". `list.ts` gives 0 today, because `openIssues` cannot be null in the contract. The way is that of the spike (`docs/spikes/overview-table.md` §1), with its five rules: (1) borders that do not collapse, `border-separate border-spacing-0`, with the line of a row on its cells, so `components/ui/table.tsx` changes; (2) `overflow-anchor: none` on `main`, not only on the list; (3) exact sizes from `borderBoxSize`, not whole pixels; (4) `shouldAdjustScrollPositionOnItemSizeChange` counts the top bar and the header row; (5) a correction for what grows above the list, with `virtualizer.scrollOffset` set before the new `scrollMargin`. The style sheet chooses between wide, compact and cards, by a width in `rem`, and not JavaScript. A test that fails on page errors must allow "ResizeObserver loop completed with undelivered notifications" in WebKit. **Open question for the user, not decided:** draw only the visible rows for every number of apps. Recommended now: leave it at only above 100 rows, as approved and as built (question 7 of the implementation report); DoD checklist complete

### T-076 — Toolbar: search, status filter, sort, URL state
- Requirement: R-013, R-016
- Acceptance: R-013: "The URL keeps the state"; "Unknown values in the URL"; "No match" · R-016: "Fast filter"; "What is searched"; "Vietnamese text"; "The query is in the URL"; "No match"
- Tests first: features/portfolio/domain/search.test.ts: "name, description and topics"; "composed and decomposed Unicode"; "200 apps under 100 ms"; url-state.test.ts: "unknown values give defaults"; toolbar.test.tsx: "no match with Clear search"; "the count is announced once"
- Design refs: ux-spec.md S2
- Done when: All its scenarios of R-013 and R-016 pass; DoD checklist complete

### T-077 — App actions menu, hide with Undo
- Requirement: R-007
- Acceptance: R-007: "Hiding from every entry point"; "Undo"; "Hiding fails"
- Tests first: features/portfolio/ui/use-hide-app.test.tsx: "leaves every list at once"; "Undo for 10 seconds"; "a failure brings it back with Retry"; "focus goes to the next row, or to the heading"; menu: "external items name their target"; "the menu shows the slot refresh-action"
- Design refs: ux-spec.md S2, S3; A-UX9
- Done when: The menu works in both table layouts; DoD checklist complete

### T-075 — App cards below 768 px
- Requirement: R-010, NR-019
- Acceptance: R-010: "All fields at every width"; "Loading"
- Tests first: components/devboard/app-card.test.tsx: "every FR-5 field"; "a flagged card shows the reason"; "controls are 44 px"; "5 card skeletons"
- Design refs: design-system.md AppCard
- Done when: No overflow at 320 px with `long-content`. **Open question for the user, not decided:** when the bar beside the score is full. Suggested: at the highest score among the visible apps (`highestScore` of `AttentionScore`). Rules 2 to 5 of the spike (`docs/spikes/overview-table.md` §1) count for the cards too, with `li`, `aria-setsize` and `aria-posinset`; DoD checklist complete

### T-074 — Attention strip, signals, filter "Needs attention", page states
- Requirement: R-010, R-015, R-007
- Acceptance: R-010: "No visible app"; "The page cannot load its data"; "The summary strip" · R-015: "Filter" · R-007: "The last visible app is hidden"
- Tests first: features/portfolio/ui/overview-states/*.test.tsx: "0 is text without a link"; "all clear"; "Sync failed only in the sync error state"; "no visible app"; "display error"; "the last visible app is hidden"; "the filter shows only flagged apps"
- Design refs: ux-spec.md S2; constraint 9
- Done when: Every page state of S2 is reachable in a test. The filter is kept in the URL through the module of T-076; DoD checklist complete

## M5 App detail

S3 shows roadmap, journeys, releases, activity and trends of one app.

### T-078 — Header of the app page with visible dates
- Requirement: R-017, R-036, R-007, R-034
- Acceptance: R-017: "All fields"; "External links"; "Missing fields"; "The app cannot be loaded" · R-036: "The absolute date on S3" · R-007: "Hiding from every entry point" · R-034: "A failed sync names no number"
- Tests first: features/app-detail/ui/header.test.tsx: "all fields and links"; "missing fields leave no gap"; "relative and absolute date are visible text"; "external links have rel and a suffix"; tests/integration/app-detail.test.ts: "fixed number of queries"; "the header shows the slot refresh-action"; "a failed sync says that GitHub returned an error, without a number"
- Design refs: ux-spec.md S3; RF-5
- Done when: Upper and lower case in the URL lead to the same page; DoD checklist complete

### T-079 — Tabs, routes and error states of the app page
- Requirement: R-017
- Acceptance: R-017: "Tabs"; "One tab fails"
- Tests first: features/app-detail/ui/tabs.test.tsx: "arrow keys change URL and panel, focus stays"; "a reload keeps the tab"; "one failed panel leaves the others"
- Design refs: ux-spec.md S3
- Done when: Skeletons for each panel exist. The slots are `roadmap`, `journeys`, `stage`, `packages`, `releases`, `community`, `trends` and `response-time`; later tasks fill one file each. T-078 made `(tabs)/page.tsx` as an empty first tab. It has no `@stub` mark, because `tools/stubs/check.test.ts` wants the table "Stubs and slots" and `stubs.json` to be equal. The mark belongs to this task, which replaces the file. Once there are tabs, an earlier tab of an app that was hidden can still come back with Back; DoD checklist complete

### T-080 — `.devboard.yml`
- Requirement: R-012, NR-010
- Acceptance: R-012: "A valid file"; "An unknown key"; "Unsafe or wrong content"; "The file is removed"; "The file reaches the overview"
- Tests first: features/repo-content/domain/devboard-config.test.ts: "valid file"; "unknown key with its line"; one test per unsafe content; "file removed"; "links replace derived ones of the same type"; tests/integration/devboard-config.test.ts: "a status in the file changes the overview after a sync"; tests/integration/documents.test.ts: "of .devboard.yml only what this task keeps is stored, and a whole text that was stored earlier is replaced"; tests/integration/devboard-config.test.ts: "a link with another scheme than http or https is refused"; "the settings of 10 and of 200 apps are read with one query"
- Design refs: FR-7; A-SP8
- Done when: The warning and "set in .devboard.yml" show in the header of S3. T-051 stores the whole text of `.devboard.yml`. ADR-0006 asks for a strict schema, but does not say what is stored. This task decides which fields are kept, with `JSON_FILES` in `documents.ts` as the example; that table reads JSON only. The warning names the line and the unknown key (R-012), so both must stay known when the text is not kept. This task checks its own links: only `https:` and `http:` (R-012, ADR-0006), and at most 80 characters for a label. The contract accepts any scheme, because `url` is only `format: uri`. An own link of the type `site` also replaces the homepage; `linksOf()` in `list.ts` does that already. `readAppSettings()` stays one query for all apps. `tests/integration/documents.test.ts` has 800 lines, the limit, so this task splits it before it adds a test; DoD checklist complete

### T-081 — Roadmap
- Requirement: R-018
- Acceptance: R-018: "Order of the sources"; "Milestones"; "Milestone changes without a push"; "No source"; "A file that is too large or takes too long"; "A file that cannot be processed"
- Tests first: features/repo-content/domain/roadmap.test.ts: one test per row of the source table; "an empty file is not found"; "3 of 4 closed is 75%"; tests/integration/milestones.test.ts: "a milestone change without a push shows"; "one text per warning code: too large, too slow, failed"
- Design refs: FR-12; ux-spec.md S3; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-018 pass; DoD checklist complete

### T-082 — User journeys
- Requirement: R-019
- Acceptance: R-019: "A workflow PRD"; "The table cannot be read"; "Other files"; "No file"; "Hostile cell content"
- Tests first: features/repo-content/domain/journeys.test.ts: "ID, persona, journey and priority"; "no table shows the section as written"; "fallback files in order"; "script in a cell"
- Design refs: FR-13; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-019 pass; DoD checklist complete

### T-083 — Workflow stage timeline
- Requirement: R-020
- Acceptance: R-020: "A valid file"; "An invalid file"; "No file"; "Unknown extra fields"
- Tests first: features/repo-content/domain/workflow-state.test.ts: "valid, blocked and failed fixtures"; "one test per invalid file"; "unknown fields are dropped"; tests/integration/documents.test.ts: "of workflow/state.json only the known fields are stored"; "a row that was stored earlier with other fields is replaced, also if the file did not change"; stage-timeline.test.tsx: "aria-current=step"; "the overview gets the stage of a stored workflow/state.json after a sync"
- Design refs: FR-14
- Done when: No section and no warning without a file. Only the known fields of `workflow/state.json` are stored (R-020, ADR-0006). `JSON_FILES` in `documents.ts` does this for `package.json` already, so this task adds the file and its fields there. A row that still holds the whole text has no version, so the next sync cuts it down without a request, also if the file did not change. A file that is no JSON or does not fit the schema gets the code `failed`, which its warning can use; a symbolic link and a binary file get the same code. Keep the key `current_stage`: the overview reads it, and it reads it from the column `parsed` (`workflowStage` in `overview.ts`). `JSON_FILES` stores its fields in `source`, and `documents.ts` sets `parsed` to null at each write. So this task fills `parsed`, or changes the query of the overview. T-080 (built on a branch) changes `documents.ts`: a table `REDUCED` names the files of which only a part is stored. Once T-080 is merged, `workflow/state.json` goes into that table. A test in `documents.test.ts` uses this file as the example of a text that is stored whole, and then needs another one; DoD checklist complete

### T-084 — Releases tab
- Requirement: R-021
- Acceptance: R-021: "More than ten releases"; "Hostile notes"; "Long notes"; "No release"; "A deleted release"; "Release notes that cannot be shown"
- Tests first: features/app-detail/ui/releases.test.tsx: "10 of 14, drafts left out"; "Latest badge"; "6 lines and Show more by keyboard"; "hostile notes"; "no release"; "one text per warning code: too large, too slow, failed"; tools/eslint-rules/config.test.ts: "releases.ts may mark HTML as sanitised"
- Design refs: ux-spec.md S3; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-021 pass. `features/app-detail/infrastructure/releases.ts` stands in `HTML_SOURCES` of `eslint.config.mjs`; without that, the lint refuses to mark the stored `notes_html` as sanitised. Only the pipeline writes this column; DoD checklist complete

### T-085 — Package detection and registry client
- Requirement: R-022, NR-012
- Acceptance: R-022: "Detection"; "The registry fails"; "The name was never published"; "A false answer"
- Tests first: features/packages/domain/detect.test.ts: one test per row of the R-022 table; features/packages/infrastructure/registry.test.ts: "404 is not published"; "timeout is unavailable"; "a version of 5,000 characters is refused"
- Design refs: FR-16
- Done when: Requests go only to the two registry hosts; DoD checklist complete

### T-088 — `app-enrich`: contributors and daily snapshots
- Requirement: R-024, R-026
- Acceptance: R-026: "Daily points"; "The worker was down at 00:10 UTC" · R-024: "Contributors"
- Tests first: tests/integration/snapshots.test.ts: "a missed 00:10 is written later the same day"; "a day without a worker stays a gap"; "one row per UTC day"; contributors.test.ts: "top 10"; "at most 5 pages"; "a failing contributors request fails only its own job"; "the handler app-enrich runs contributors, closed items of 90 days and package versions"; "the handler daily-snapshot writes through trends/snapshot"; "a snapshot that waits for a deletion is not written"; "daily-snapshot has a retry limit of its own"; "more than 5 pages give 500+, and a complete list gives its number"
- Design refs: ADR-0004, ADR-0005; ADR-0007
- Done when: Runs outside the scheduled share. GitHub links only the first 500 addresses of authors to accounts, so with the real GitHub "500+" may never show. It stays, as the user decided; T-136 looks at the real answer. The first-time check of `app-enrich` comes with T-092, which adds it to the handler; DoD checklist complete

### T-086 — Version lookup inside `app-enrich`, and the rule for private repositories
- Requirement: R-023, R-022
- Acceptance: R-023: "A private repository"; "Public becomes private while a lookup waits"; "The visibility check fails"; "Private becomes public" · R-022: "The registry fails"
- Tests first: tests/integration/package-lookup.test.ts: "a private repository sends 0 requests"; "public to private while queued sends 0 and deletes the version"; "a failed visibility check sends 0"; "private to public sends exactly 1"; "a real app-enrich job stores the version"; "a version that waits for a deletion is not stored"
- Design refs: ADR-0005; constraint 6; ADR-0007
- Done when: All scenarios of R-023 except the texts pass; DoD checklist complete

### T-087 — Packages card
- Requirement: R-022, R-023
- Acceptance: R-022: "The registry fails"; "The name was never published" · R-023: "A private repository"
- Tests first: features/packages/ui/packages-card.test.tsx: "Version not checked for private repositories, without link or version"; "Version unavailable only after a failed lookup"; "no package, no card"
- Design refs: ux-spec.md S3; constraint 6
- Done when: The API answer for a private app holds no version and no registry URL; DoD checklist complete

### T-089 — Star history backfill
- Requirement: R-025, R-008
- Acceptance: R-025: "Backfill"; "Never a false zero"; "Totals differ"; "A new star is not a difference"; "Stop and resume"; "The budget is reached"; "No identity" · R-008: "Work in progress cannot bring data back"
- Tests first: features/trends/domain/stars.test.ts: "one test per false-zero answer"; "totals differ"; "a new star is not a difference"; tests/integration/star-backfill.test.ts: "stop and resume over a new week"; "pauses at the budget"; "no request to /stargazers"; purge-backfill-race.test.ts: "a backfill that ends after the purge writes nothing"; "a failing star-history endpoint fails only its own job"; "an import of the fake runs the backfill through the real handler"; "a page of stars that waits for a deletion is not stored"; "a failed or missing backfill runs again the next day": the daily full pass of the real app-sync handler queues it; "an app whose first job was ended by the stub, or that has no star_backfills row, gets its history at the next full pass"; "a complete backfill repeats the total check"
- Design refs: ADR-0005; constraint 8; ADR-0007
- Done when: All scenarios of R-025 except the texts pass; DoD checklist complete

### T-090 — Community tab
- Requirement: R-024
- Acceptance: R-024: "Counts match GitHub"; "Lists"; "Contributors"; "Avatars are blocked"; "Nothing there"; "An unknown author"
- Tests first: features/app-detail/ui/community.test.tsx: "7, 3 and 23"; "10 each with state and dates"; "blocked avatars"; "Unknown author"; "500+"; "nothing there"
- Design refs: ux-spec.md S3; A-SP7; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-024 pass. Show the number of contributors only through `isContributorCountIncomplete()` of `features/trends/domain/contributor-count.ts`: the stored 501 means "500+" and is no number that was counted; DoD checklist complete

### T-091 — Trend charts with table view
- Requirement: R-025, R-026, NR-001
- Acceptance: R-025: "Running or failed"; "Totals differ" · R-026: "Table view"; "Text summary"; "Only one point"; "The panel cannot load"
- Tests first: features/trends/ui/*.test.tsx: "Partial history while running and after a failure"; "118 and 120 note"; "Days follow GitHub's calendar"; "table equals chart"; "text summary"; "one point"; "one failed panel"; "the slot shows both charts on S3"
- Design refs: ux-spec.md S3; constraint 8
- Done when: Recharts is not in the first load of S3. Show the number of contributors only through `isContributorCountIncomplete()` of `features/trends/domain/contributor-count.ts`: the stored 501 means "500+" and is no number that was counted. The snapshots hold the same value. Show the star history only when `star_backfills.status` is `complete`. If its totals are null, they were not compared; DoD checklist complete

## M6 Inbox

S4 shows what waits for the owner.

### T-092 — Rules for waiting items and first-time contributors
- Requirement: R-027
- Acceptance: R-027: "Membership"; "A PR leaves draft"; "First-time contributor"
- Tests first: features/inbox/domain/waiting.test.ts: one test per row of both tables of R-027; "waits since ready_at after a draft"; tests/integration/waiting-after-sync.test.ts: "a sync of the fake stores the waiting state through its port"; tests/integration/first-time.test.ts: "a real app-enrich job stores who is a first-time contributor"; "a sync sends no search for earlier items"; "a 422 for the creator does not fail the job"; "a check that waits for a deletion is not stored"; "an author whose search GitHub refuses gets no badge"; "an item without an author sends no search"; "an account that an import made up (Mannequin) is an unknown author, like a deleted one"
- Design refs: FR-19; architecture §6; ADR-0004 (`app-enrich`); ADR-0005 (First-time contributor)
- Done when: `readItemsOfAuthor()` of T-049 gives `null` if GitHub refuses the search. The item then gets no badge (R-027), and `is_first_time` is not `true`. An author whose account was deleted has no login, so there is no search. Comments of the owner on the owner's own items also set `firstOwnerResponseAt`; the rules leave such items out. The rules are pure functions. ADR-0004 puts the first-time check in `app-enrich`, after the sync: the job searches for the earlier items and stores `is_first_time` in its own transaction. So the port `waiting.ts` stores only the waiting state in the transaction of the sync, and loses `earlierItemsOfAuthor`. The fake GitHub gets the type `Mannequin`, which it does not have yet; DoD checklist complete

### T-093 — InboxItem and its skeleton; measure and correct the heights (RF-6)
- Requirement: R-028, NR-002
- Acceptance: R-028: "Skeletons have the height of real items"; "Long content"
- Tests first: components/devboard/inbox-item.test.tsx: "all states"; "a 39-character login does not overflow"; "visible absolute date"; tests/a11y/inbox-item-height.spec.ts: "the median height is within 16 px of the skeleton at 320, 767, 768, 1024 and 1440"
- Design refs: RF-6; constraint 1; A-SP3
- Done when: The measured heights are in the PR and in `INBOX_SKELETON_HEIGHT`; DoD checklist complete

### T-094 — Inbox query and `GET /v1/inbox-items`
- Requirement: R-027, R-028, NR-004
- Acceptance: R-027: "Membership"; "The owner answers on GitHub" · R-028: "Order and waiting time"; "More than one page" · NR-004: "The number of queries does not grow"; "Page limits"
- Tests first: tests/integration/inbox.test.ts: "longest waiting first"; "filters combine"; "260 items over pages without gap or repeat"; "hidden apps are left out"; "an answered item is gone after the sync"; "fixed number of queries"
- Design refs: specs/api/openapi.yaml
- Done when: Contract test passes; DoD checklist complete

### T-095 — Inbox page: filters, list, empty states
- Requirement: R-028, R-042
- Acceptance: R-028: "Filters"; "Empty"; "No match"; "Skeletons have the height of real items"
- Tests first: features/inbox/ui/*.test.tsx: "filters are in the URL"; "the count is read"; "All caught up"; "no match"; "virtualised above 100"; "opening an item stores inbox_item_opened with app_id and kind"; "the badge of the navigation shows the number of waiting items"
- Design refs: ux-spec.md S4
- Done when: CLS of `/inbox` is below 0.1 at the five widths. The slots are `response-time`, `dismiss` and `states`; later tasks fill one file each; DoD checklist complete

### T-096 — Time to first response
- Requirement: R-030
- Acceptance: R-030: "The median"; "An even number of answers"; "The window uses the time of the answer"; "What does not count"; "Met or not met"; "No data"; "The table view"
- Tests first: features/inbox/domain/median.test.ts: "31 h", "15 h"; "the window uses the time of the answer"; response-time.test.tsx: "met and not met as text"; "no data"; "table view"
- Design refs: FR-22
- Done when: Per app on S3 and for all on S4. T-049 gives the first response of the owner, also if a comment behind the first 20 is earlier than a review (ADR-0005). It reads 120 comments at most. The response time follows the same rules as the query "Maintainer responsiveness" in `docs/operations/metrics.md`, so that both give the same median; DoD checklist complete

### T-097 — Dismiss and restore (Could; first to be dropped)
- Requirement: R-029
- Acceptance: R-029: "Dismiss and undo"; "New activity"; "Show dismissed"; "The request fails"
- Tests first: tests/integration/dismissal.test.ts: "new activity brings it back"; dismiss.test.tsx: "focus goes to the next item"; "Undo"; "Show dismissed"; "failure with Retry"; "a dismissal that waits for a deletion is not stored"
- Design refs: FR-21; ADR-0007
- Done when: Contract test passes; DoD checklist complete

## M7 Trust and settings

The owner sees how fresh the data is, can refresh it, and controls the instance.

### T-099 — `GET /v1/sync-status` and the freshness clock
- Requirement: R-036, R-005, R-034, R-032, R-003
- Acceptance: R-036: "The sync error state"; "The global age"; "The browser clock is wrong"; "The worker is stopped"; "The status cannot be read"; "What is an access error"; "A new app during a long partial outage" · R-005: "Leaving the page" · R-034: "An automatic sync runs" · R-032: "Every app of a small instance is broken" · R-003: "The token answer lists write access"
- Tests first: tests/integration/sync-status.test.ts: "the oldest visible app decides"; "error state after 3 failures or an access error"; use-freshness.test.tsx: "keeps growing without answers"; "is corrected every 60 s"; "unavailable"; "reads Importing 37 of 100 at every width while an import runs"; "a scheduled run alone gives an empty activeRun"; "after 30 minutes of a partial outage every visible app is in the sync error state with the reason github_unavailable"; "the error code of the last sync is given also for an app that is not in the sync error state"; "a newer and shorter pause does not hide the outage_partial row that reached 30 minutes"; "an app that was never synced is in the sync error state while a long partial outage lasts, and not after it"; "while GitHub has asked for a pause, an app that waits has the reason rate_limit and the expected time, also below 50% use"
- Design refs: architecture §7
- Done when: Contract test passes. `syncErrorState()` of T-046 gets the same row as in T-071. The meter of `GET /v1/rate-limits` does not show a pause that GitHub asked for below 50% use: its state stays `normal`, and `resumesAt` is empty. So this answer has to fill `deferredReason` with `rate_limit`, and `expectedAt`. The scenario "The status cannot be read" says that the indicator "still opens S6". S6 does not exist yet, so T-101 adds that part; DoD checklist complete

### T-098 — Inbox: load error and "apps failed to sync"
- Requirement: R-028
- Acceptance: R-028: "The list cannot load"; "Some apps failed to sync"
- Tests first: features/inbox/ui/states/*.test.tsx: "loaded items stay visible"; "2 apps failed to sync"
- Design refs: ux-spec.md S4
- Done when: All scenarios of R-028 pass; DoD checklist complete

### T-100 — Refresh API: start, progress, retry
- Requirement: R-034, R-032
- Acceptance: R-034: "One app"; "All apps"; "One app fails"; "Waiting for the budget"; "Twice in a row"; "Nothing to refresh"; "The owner starts a refresh meanwhile"; "A more urgent request" · R-032: "Refresh during an outage"; "Refresh as a way out"
- Tests first: tests/integration/refresh.test.ts: "202 with Location"; "a second start returns the active run"; "an open breaker fails at once with github_unavailable"; "a rate-limit pause defers"; "no visible app gives 409"; "a refresh of an app with 5 failures runs at once"; "a refresh that waits for a deletion writes nothing"; "Refresh all and a tick that queue jobs for the same apps at the same time do not deadlock"; "Refresh all during a scheduled run gives refresh_all"; "a refresh raises the priority of a waiting import job from 3 to 10"
- Design refs: specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. Three parts need the real sync, so T-053 has them: the failure count that goes to 0, a test of the breaker that could not be made, and one app with 500 items in under 30 s. **Open question for the user, not decided:** "Refresh all" while the retry of some apps runs returns that retry, so the other apps are not refreshed; DoD checklist complete

### T-101 — Sync center S6 and the stale banner of S2, S3 and S4
- Requirement: R-034, R-036, R-003
- Acceptance: R-034: "One app"; "All apps"; "One app fails"; "Waiting for the budget"; "Twice in a row"; "Nothing to refresh"; "A failed sync names no number" · R-036: "The sync error state"; "Stale banner" · R-003: "The App was given write access"; "The token answer lists write access"
- Tests first: features/sync/ui/sync-center/*.test.tsx: "syncing, failed, deferred and empty"; "start and end are announced, single results are not"; "GitHub isn't responding text"; "Retry"; stale-banner.test.tsx: "above 30 minutes on S2, S3 and S4 only"; "names no cause"; "Refresh all and Sync details work"; refresh-action.test.tsx: "the row menu of S2 and the header of S3 refresh one app"; "Refresh all in the top bar shows Syncing"; "too many permissions: S6 shows the message with the link to the App settings"; "S6 shows the connection error of the last sync, with the link to the App settings, also when no app is in the sync error state"
- Design refs: ux-spec.md S6; ux-spec.md §6 (empty states)
- Done when: All scenarios of R-034 pass. An import never gets the status `stopped`; only an automatic run does. The overview table of T-073 gets `onShowSync` in `app/(owner)/page.tsx`, which opens the sync center. For the top bar and the freshness, from T-099: the indicator is plain text until it gets `onOpen` in `app/(owner)/_slots/freshness.tsx`. With it, it becomes a button that opens S6, also while it says "Sync status unavailable" (R-036). After the start of a run, make `SYNC_STATUS` of `use-freshness.ts` invalid, or the top bar notices it up to 60 seconds later. The apps come in the order of their ID, so S6 sorts them itself. `errorCode` is also given for a single failure: show it as the last try that failed, not as the sync error state. A second "Refresh all" that joins a run older than 30 minutes does not bring "Syncing…" back (question 26). After the clock of the server was set back, the ages stay too high until a reload. An import that waits shows its progress and no age, also while the worker is stopped. The menu shows "Refresh app" only when it gets `onRefresh`; DoD checklist complete

### T-102 — Webhook intake
- Requirement: R-035, NR-009, NR-023
- Acceptance: R-035: "A signed delivery"; "A refused delivery"; "A repeated delivery"; "No secret is configured"; "Hidden, purged or unknown repository"; "Access changes"; "A burst" · NR-023: "Events" · NR-009: "Deliveries that stop"
- Tests first: tests/integration/webhooks.test.ts: "valid within 60 seconds"; one test per refused delivery; "a repeated ID does nothing"; "no secret gives 404"; "installation events only queue a reconcile"; "50 deliveries give one more sync"; "a webhook sync runs in the queue app-sync with priority 5"; "a bad signature records one security event"; "while the instance is unconfigured a delivery stores nothing"; "a delivery that waits for a deletion stores nothing"; "an installation delivery with new_permissions_accepted queues a reconcile"; on the real route and a production build: "60 deliveries that stop are closed, and a real one is answered meanwhile"; "every method on /api/webhooks/github, with and without X-Hub-Signature-256, gets the security headers or an answer without a body"; "a foreign Host gets 421 there: from proxy.ts without the header, and from the route kit for a POST with it"
- Design refs: ADR-0005; ADR-0007
- Done when: Signed with a throwaway secret; live deliveries are T-136. The route uses `access: "signature"` of the route kit. Until this route exists, a request to its address with the signature header gets the `404` page of Next.js without the headers of `proxy.ts` and without the `Host` check. Next.js itself answers other methods that carry the header, which IF-5b accepts, because these answers hold no data; DoD checklist complete

### T-103 — Settings and rate-limit API
- Requirement: R-045, R-037, NR-016, R-039
- Acceptance: R-045: "Interval"; "Refused values"; "Budget"; "Webhooks are arriving" · R-037: "Work waits" · R-039: "Nothing writes data back" · NR-016: "Two writers at the same time"
- Tests first: tests/integration/settings-api.test.ts: "1, 60 and abc give 422"; "the higher share is returned with its real limit"; "lastDeliveryAt is an ISO time"; "a changed interval calls sync/change-interval"; "a change that waits for a deletion is refused, and the default interval stays"; "a tick, a result of a sync and a change of the interval that touch the same apps end without a deadlock, also during a deletion"
- Design refs: constraint 4; specs/api/openapi.yaml; ADR-0007
- Done when: Contract test passes. The tick of T-047 sets the schedule of `installation-reconcile` again within a minute after the interval has changed (053cbde), so nothing is left to do for it here; DoD checklist complete

### T-104 — Settings › Sync and Appearance, BudgetMeter
- Requirement: R-045, R-041
- Acceptance: R-045: "Interval"; "Refused values"; "Saving fails"; "Budget"; "Budget states"; "Webhooks are arriving"; "Webhooks are not configured"; "Configured but nothing has arrived" · R-041: "Switching"
- Tests first: features/settings/ui/sync/*.test.tsx: "interval saves at once and goes back on failure"; "one test per budget state"; "last delivery with a visible date"; "webhooks not configured"; "waiting for the first delivery"
- Design refs: ux-spec.md S5; RF-5; constraints 2 and 4
- Done when: All its scenarios of R-045 pass. `apps` is an empty page until T-105. The slots of `account` are `connection`, `sign-out` and `delete-all`. **Open questions for the user, not decided:** "Setup guide" in two texts of R-045 has no guide to lead to, because no task writes one, so that part of R-045 cannot be met yet. If DevBoard's own request for the budget fails, the approved text blames GitHub. **Built and merged, but not `done`:** the missing "Setup guide" is part of two of its scenarios (question 10 of the implementation report). "Sync interval saved." is a proposed text without approval; DoD checklist complete

### T-105 — Settings › Apps: visible, hidden and purged apps, purge dialog, unknown result
- Requirement: R-007, R-008, R-009
- Acceptance: R-009: "The answer is lost"; "The repeat gives a result"; "Still no result" · R-008: "The dialog"; "Unhide a purged repository" · R-007: "Unhide later"
- Tests first: features/settings/ui/apps/purge-dialog.test.tsx: "Cancel has focus"; "locked while pending"; "one test per lost answer and per result of the repeat"; "never says nothing was purged without rolled_back"; "Check again"; apps.test.tsx: "purged row shows the ID only"; "the visible apps can be searched and hidden"
- Design refs: ux-spec.md S5; constraint 10; A-SP6
- Done when: All scenarios of R-009 pass. The answer of "Unhide and re-import" (T-067) is an import run that is already `completed` with a total of 0, and the app comes only with the next reconcile. So never show it as "0 imported". Warn the owner before the GitHub App is replaced: if `GITHUB_APP_ID` and its key change to another App, the old installation gives `404`, and DevBoard deletes the data of all apps unless the owner has installed the new App already; DoD checklist complete

### T-106 — Command palette
- Requirement: R-044, R-007
- Acceptance: R-044: "Command palette"; "App search is not available" · R-007: "Hiding from every entry point"
- Tests first: features/portfolio/ui/command-palette/*.test.tsx: "finds an app and opens it"; "App search unavailable"; "actions"; "Esc returns focus"
- Design refs: ux-spec.md S7
- Done when: Loaded on demand; DoD checklist complete

### T-107 — Keyboard shortcuts and their dialog
- Requirement: R-044, NR-001
- Acceptance: R-044: "Shortcuts"
- Tests first: lib/shortcuts.test.ts: "not in text fields"; "g then o"; "off means off"; shortcut-dialog.test.tsx: "lists all groups"; "the switch in Settings turns single keys off"; "the list has ⌘B and Ctrl B"
- Design refs: ux-spec.md (shortcuts)
- Done when: Meets WCAG 2.1.4. T-104 prepares no slot for the switch, so this task puts it into `app/(owner)/settings/appearance/page.tsx` itself; DoD checklist complete

### T-108 — Error pages S8
- Requirement: R-044, R-007, NR-014
- Acceptance: R-044: "Error pages"; "An error page tells nothing internal"; "The reference is in the log" · R-007: "Hiding from every entry point"
- Tests first: tests/component/error-pages.test.tsx: one test per row of the R-044 table; "focus is on the heading"; "shows a reference ID only"; "Unhide from the hidden page"; platform/logging/serialiser.test.ts: "a digest of digits is logged"; "a digest with other text is not"; tests/integration/error-reference.test.ts: "the reference on the page is in the log of a production build"
- Design refs: ux-spec.md S8
- Done when: No internals in the HTML of a production build. Only a digest of 1 to 10 digits is logged. An error without a digest shows no reference. A hidden, a purged and an unknown app answer with the status `200`, because the answer has begun to stream. `getApp()` tells a hidden app from an unknown one already; `app/(owner)/apps/[owner]/[repo]/layout.tsx` has to use it; DoD checklist complete

### T-112 — Sign-out
- Requirement: R-038, NR-023
- Acceptance: R-038: "Sign out"; "The sign-out request fails" · NR-023: "Events"
- Tests first: tests/integration/sign-out.test.ts: "the old cookie gives 401"; "the answer clears the browser cache with Clear-Site-Data"; sign-out.test.tsx: "failure with Retry"; "a sign-out records one security event"
- Design refs: ux-spec.md (owner menu); asvs-l2.md V14.3.1
- Done when: Contract test passes; DoD checklist complete

### T-155 — "Sign out everywhere": endpoint and notice cookie
- Requirement: R-046, NR-008, NR-023
- Acceptance: R-046: "Two browsers"; "Signing in again"; "Only the owner, only from DevBoard"; "The server fails"; "The notice cannot be faked"; "The security log"; "A sign-in at the same moment"; "The browser cache" · NR-008: "Every route is accounted for"; "Without a session"; "Cross-site requests"; "A new token at each sign-in" · NR-023: "Events"
- Tests first: tests/integration/sign-out-everywhere.test.ts: "two sessions: both old cookies give 401 at their next request"; "a page request of the other browser leads to sign-in"; "no session: 401"; "another site: 403 and both sessions still work"; "a failed deletion gives 500 and both sessions still work"; "a second call after success gives 401 and no notice cookie"; "the notice cookie is HttpOnly and ends after 60 seconds"; "a new sign-in works"; "it records one sign-out event with the scope all"; "a sign-in that has the lock first: its session ends too"; "a sign-in that waits for the lock: its session stays"; "after 5 seconds without the lock: 500, and all sessions still work"; "the 204 carries Clear-Site-Data with cache only"
- Design refs: ADR-0003; openspec/changes/outage-and-lifecycle-rules §2, decided part; ADR-0007
- Done when: Contract test passes; DoD checklist complete

### T-154 — Settings › Account: GitHub connection, sign-out and "Sign out everywhere"
- Requirement: R-003, R-038, R-046
- Acceptance: R-003: "The installation is found"; "The App was given write access"; "The installation is suspended"; "The token answer lists write access" · R-038: "Sign out" · R-046: "Two browsers"; "While it runs"; "The server fails"; "The answer is lost"
- Tests first: features/onboarding/ui/connection-card.test.tsx: "account, scope and Manage on GitHub"; "suspended, missing and too many permissions"; "Sign out works from here at 320 px"; features/auth/ui/sign-out-everywhere.test.tsx: "pending text, and Sign out is disabled"; "success goes to S0 with signedOut=all"; "a failure or no answer shows the alert with focus"; "Try again with a 401 goes to S0 without signedOut"; "S5 shows the connection error of the last sync, with the link to the App settings"
- Design refs: ux-spec.md S5
- Done when: Axe finds nothing in any state. Until this task, a phone has no sign-out, because the owner menu is hidden below 768 px. Settings › Account stays empty until this task and T-111 fill its slots. A `401` of a TanStack query or mutation already leads to `/sign-in` through `app/(owner)/providers.tsx`. The notes in section 6 of the implementation report ask for `/` after a `401` of "Sign out everywhere", so this request needs a way past it; DoD checklist complete

## M8 Data lifecycle

Everything can be deleted, and nothing stays behind.

### T-109 — "Delete all data" transaction with the wall-clock deadline (RF-4)
- Requirement: R-039, NR-013, NR-023
- Acceptance: R-039: "Delete everything"; "Wrong confirmation"; "A failure halfway"; "The deadline uses the wall clock of the database"; "Nothing writes data back"; "The worker forgets its token"; "A sign-in that finishes after the deletion"; "A job fails during the deletion"; "Job rows keep coming back" · NR-023: "Events"
- Tests first: tests/integration/delete-all.test.ts: "a wait behind a lock until after the deadline is refused"; "the same test fails with now()"; "a failure halfway keeps every row"; "wrong login gives 422"; "old and future IDs give deletion_id_expired"; "one test per kind of running work of plan.md section 4.2, among them a sign-in and a usage event"; "a sign-in that waits for the deletion is a new one with an empty instance"; "a failed file delete is reported"; "the tick after a real deletion revokes the token and empties the memory of the worker"; "a completed deletion records one security event that stays in the log"; "a job that fails during the deletion leaves no row"; "a row that is left after the 10th pass gives rolled_back and keeps everything"; "the deadline is checked after both locks"
- Design refs: ADR-0007; RF-4
- Done when: T-114, T-115 and T-039 are not needed first: each proves its own case with its own test of plan.md section 4.2. Contract test passes. The job rows go last and are checked again, at most 10 times, as in ADR-0007; DoD checklist complete

### T-110 — Deletion result without a session
- Requirement: R-040, NR-008, NR-009
- Acceptance: R-040: "A deletion that has already failed can read "running""; "`not_completed` is final"; "Without a session"; "Many readers"; "The result is asked for while the deletion waits"
- Tests first: tests/integration/deletion-result.test.ts: "running for up to 30 s after a failed deletion, then not_completed"; "not_completed is final, also behind a 9-second writer"; "an unknown ID gives one of three words"; "the third waiting reader gets 429"; "running after 1 second while a deletion waits, and not_completed after the deadline"; "it takes FOR KEY SHARE without the check, and writes nothing"; tests/integration/instance-lock.test.ts: "in share mode only a sign-in and the result of a deletion may skip the check"; "the read of a deletion result waits at most 1 second for the lock"
- Design refs: ADR-0007; RF-4; plan.md §4.2 (the only reader)
- Done when: Listed in the public routes with its reason. `instance-lock.ts` gets one more function, for this read only: `FOR KEY SHARE`, a wait of 1 second, no check of the generation. `tests/unit/lock-inventory.test.ts` lists its one caller. Critical code: 100% of lines and branches; DoD checklist complete

### T-111 — Delete dialog, unknown result, notice on S0
- Requirement: R-039, R-040
- Acceptance: R-039: "Wrong confirmation"; "The page was open for a long time" · R-040: "Checking"; "Answers"; "Still unknown after 60 seconds"; "The session has ended"; "The tab was closed"
- Tests first: features/settings/ui/delete-all/*.test.tsx: "disabled until the login matches"; "pending is locked"; "running keeps the checking text"; "still unknown after 60 s"; "not_completed text"; "completed goes to S0 with the notice"; "a 401 elsewhere is no proof"; "a too old ID is renewed"
- Design refs: ux-spec.md S5, S0; constraint 10; A-SP6
- Done when: All scenarios of R-040 pass. A `401` on any owner page is handled in one place, `app/(owner)/providers.tsx`: the browser goes to `/sign-in`. The deletion ends all sessions, so this page must not lose its own way to `/sign-in?deleted=1` to that; DoD checklist complete

### T-114 — Nightly totals and retention (RF-2)
- Requirement: R-042, NR-013
- Acceptance: R-042: "Freshness rows do not hide a missing total"; "Raw events are never deleted before their totals exist"; "Several days were missed"; "A day without events"; "Retention"; "No record of the last 14 days" · NR-013: "Retention"
- Tests first: tests/integration/maintenance.test.ts: "freshness rows do not count as totals"; "raw events stay without totals_done"; "totals and totals_done are one transaction"; "3 missed nights"; "a second run changes nothing"; "one test per retention period"; "usage_daily_stats accepts totals_done"; "totals that wait for a deletion are not written"; "a batch of the retention and a deletion at the same time do not deadlock"; "without a record of the last 14 days nothing is added up and no old data is deleted, but expired sessions are"; worker/register.test.ts: "maintenance is queued at the start of the worker if its last run is over 24 hours ago, and not otherwise"
- Design refs: RF-2; architecture §6; ADR-0007; `openspec/changes/open-questions-2026-12-29` (guard of the clean-up)
- Done when: The test with existing freshness rows fails with the old rule. The type and the check of `usage_daily_stats.metric` in `content.ts` name `totals_done`, as the migration does. T-162 changes that file first. The next free number of a migration is 0006, after `0005_release_notes` of T-162; the migration stands in `migration-names.ts`. It adds no column, so the factories stay as they are. The comment at the guard of 14 days says what it cannot do: it helps for one night only, and if the worker did not run for more than 14 days and nothing else was recorded, old data stays until something is recorded again. If a day was added up too early, the higher number stays: when some of its events were deleted already and others came later, the total is too low, because it is not the sum; DoD checklist complete

### T-115 — Freshness checks with exclusions
- Requirement: R-043
- Acceptance: R-043: "Freshness with its exclusions"; "Lateness from DevBoard's own budget"; "Checks while apps are failing"
- Tests first: tests/integration/freshness-metric.test.ts: "overlapping pauses count once"; "an open pause counts until now"; "outage_partial is left out like outage"; "freshness_passed_raw ignores every pause"; "budget delay fails the check"; "no check while the worker is stopped"; "20 of 200 failing counts in the limit, 21 does not"; "with 5 apps 1 failing app is within the limit"; "a failing app fails freshness_passed and not freshness_healthy_passed"; "a check that waits for a deletion writes no total"
- Design refs: architecture §6; openspec/changes/outage-and-lifecycle-rules §2, decided part; A-SP9 to A-SP11; ADR-0007
- Done when: Each tick writes `freshness_checks`, `freshness_passed`, `freshness_passed_raw`, `freshness_checks_in_limit` and `freshness_healthy_passed`. **Open question for the user, not decided:** a check without visible apps counts as passed in all five totals; DoD checklist complete

### T-116 — Documented metric queries
- Requirement: R-043
- Acceptance: R-043: "Each query gives the value of the fixture"
- Tests first: tests/integration/metric-queries.test.ts: one test per row of the metric table, run from the text of the document
- Design refs: PRD §6
- Done when: The test reads the SQL from the document; DoD checklist complete

### T-117 — Leak test over every table, index and schema
- Requirement: NR-013, R-008, R-039, R-006
- Acceptance: NR-013: "Nothing is left"; "Shared contributors"
- Tests first: "after a purge, a revoke and delete all, no table or index of any schema holds the marker"; "a new text column is searched without a change of the test"; "a seeded leak is found"
- Design refs: ADR-0007; SR-15
- Done when: Columns come from the catalogue, not from a list; DoD checklist complete

### T-118 — Full-size deletion and purge on the reference host
- Requirement: R-039, NR-004
- Acceptance: R-039: "A full instance"
- Tests first: "200 apps, 1,008,000 usage events and 1,008,000 run items are deleted in under 30 s"; "purge p95 under 500 ms at this size"
- Design refs: ADR-0007
- Done when: Time and hardware are in the PR. Over 15 s: build the TRUNCATE variant of ADR-0007 and run T-109 and T-117 again; DoD checklist complete

### T-121 — Encrypted backup, restore and re-purge
- Requirement: NR-022, NR-013, NR-024
- Acceptance: NR-022: "Restore with later purges"; "The later purges are not known"; ""Delete all data" happened after the backup"; "The backup is encrypted" · NR-024: "TLS to PostgreSQL"
- Tests first: tests/system/restore.test.ts: "a purge after the backup is repeated"; "sessions are gone"; "unknown purges stop and ask"; "a deletion after the backup stops and asks"; "a changed file is refused"; "no plain dump is written"; "backup connects with TLS 1.2 or higher"; "pnpm db:after-restore runs from the image"
- Design refs: ADR-0007, ADR-0008
- Done when: A restore of the load fixture takes less than 1 hour. Uses a local volume and a throwaway key. A purge event with the result `failed` may still have been committed, because the answer to its COMMIT was lost. The request log line with the same `requestId` holds the error: `rolled_back` means that nothing was deleted. So the repeat after a restore must not skip `failed` purges, but ask the owner about them. Run `ANALYZE` after a restore. Without statistics, and with 800,000 old items, the sync status took about 280 ms instead of about 5 ms in the review of T-099; DoD checklist complete

## M9 Hardening and release readiness

Every non-functional requirement has evidence.

### T-119 — Worker metrics and example alerts
- Requirement: NR-020, NR-023
- Acceptance: NR-023: "A stopped worker is noticed"
- Tests first: worker/metrics.test.ts: "labels come from fixed lists"; "each metric of architecture §8 exists"; tests/system/alerts.test.ts: "promtool rule tests, a missing target included"; tests/integration/worker-metrics.test.ts: "a sync against the fake changes every metric on /metrics of the real entry point"
- Design refs: architecture §8
- Done when: `promtool check rules` succeeds; DoD checklist complete

### T-166 — Limits for memory and processes of each service (F-17)
- Requirement: NR-020
- Acceptance: enabling task without a scenario of its own; its tests and "Done when" decide
- Tests first: tests/system/compose.test.ts: "each service has a limit for memory and for processes"; "an import of 100 repositories stays below the limits"; "the memory limit of web is at least its measured peak plus 209 MB"
- Design refs: ADR-0008; `document-gaps-m0` F-17
- Done when: The values come from the measurements of T-065 and are in the PR with them. Needed before the first release. The 209 MB are for the counters of the rate limiter: T-161 measured them for a flood that fills every counter, which is a theoretical case, against 23 MB with one request per client. Without this room such a flood would end `web`. The 512 MB of a parse are a limit for its heap only. The builder of T-163 measured up to 316 MB for the whole process with heap limits of 100 to 150 MB, so the limit of `worker` needs room above the heap; DoD checklist complete

### T-120 — Log test over every container, with Caddy's filter
- Requirement: NR-014, NR-023
- Acceptance: NR-014: "Every container"; "Caddy's error log"; "Browser output" · NR-023: "Events"
- Tests first: "no marker in proxy, web, worker, migrate, db and backup"; "Caddy's error entry has no URI, headers, query or referrer"; "the test fails without the filter"; "no marker in .next/static"; "NR-023: after all eight actions the log of web holds each event once, without personal data"
- Design refs: ADR-0008; SR-8
- Done when: Runs in CI on the production image; DoD checklist complete

### T-122 — E2E J1
- Requirement: R-001, R-002, R-003, R-004, R-005, R-007, R-008, R-038, R-039, NR-021, R-042, R-046
- Acceptance: R-001: "The owner signs in" · R-002: "Another account signs in" · R-003: "The installation is found" · R-004: "Default choices and live count" · R-005: "100 repositories" · R-007: "Hiding from every entry point"; "Undo" · R-008: "Purge" · R-038: "Sign out" · R-039: "Delete everything" · R-042: "Events of a full run" · R-046: "Two browsers" · NR-021: "Pull request checks"
- Tests first: "sign in, connect, choose, import, hide, purge, sign out, delete all"; "another account is refused"; "stores session_started, github_connected and import_completed with exactly their fields"; "two browsers: Sign out everywhere in one ends both"
- Design refs: plan §6
- Done when: Passes on three engines. Check for the events of this journey that they arrive, and that the queries of `docs/operations/metrics.md` which read them give a value; DoD checklist complete

### T-123 — E2E J2
- Requirement: R-010, R-012, R-013, R-014, R-016, R-042, NR-021
- Acceptance: R-010: "All fields at every width" · R-012: "A valid file" · R-013: "Default order and tie-break"; "The URL keeps the state" · R-014: "Opening" · R-016: "Fast filter" · R-042: "Events of a full run" · NR-021: "Pull request checks"
- Tests first: "find the app that needs attention and see why"; "search, sort and share the URL"; "stores overview_viewed with exactly its fields"
- Design refs: plan §6
- Done when: Passes on three engines. Check for the events of this journey that they arrive, and that the queries of `docs/operations/metrics.md` which read them give a value; DoD checklist complete

### T-124 — E2E J4 and J5
- Requirement: R-028, R-030, R-034, R-035, R-036, R-044, R-045, NR-021, R-042, R-027
- Acceptance: R-028: "Filters" · R-030: "The median" · R-034: "One app"; "All apps"; "One app fails" · R-035: "A signed delivery" · R-036: "Stale banner" · R-044: "Command palette"; "Shortcuts" · R-045: "Interval" · R-027: "The owner answers on GitHub" · R-042: "Events of a full run" · NR-021: "Pull request checks"
- Tests first: "filter the inbox, open an item, see it leave after an answer"; "refresh, fail, retry"; "a webhook updates one app"; "stores inbox_item_opened, sync_completed, sync_failed, rate_limit_sampled and rate_limit_hit"; "after J1, J2 and J4 to J5 each of the nine events is stored at least once with exactly its fields"
- Design refs: plan §6
- Done when: Passes on three engines. Check for the events of this journey that they arrive, and that the queries of `docs/operations/metrics.md` which read them give a value; DoD checklist complete

### T-130 — Two-hour soak with 50 apps
- Requirement: R-031, R-037, NR-005
- Acceptance: R-031: "Two-hour soak" · R-037: "The cap"
- Tests first: "no app is older than 15 minutes"; "use stays at or below 50%"; "prints the 304 ratio"
- Design refs: FR-23
- Done when: A scheduled CI job; the result is attached. No account or paid runner is needed; DoD checklist complete

### T-131 — Availability test: GitHub, worker and database down
- Requirement: NR-015, R-032, R-036, NR-004
- Acceptance: NR-015: "GitHub is down"; "The worker is down"; "The database is down" · NR-004: "No page waits for GitHub" · R-036: "The worker is stopped" · R-032: "The displayed age is the real one"
- Tests first: "pages work with GitHub down for 45 simulated minutes"; "readyz stays 200 without the worker"; "database down shows S8"
- Design refs: NFR-9
- Done when: All scenarios of NR-015 pass; DoD checklist complete

### T-134 — `pnpm github:register` with a local stand-in
- Requirement: R-003, NR-007
- Acceptance: NR-007: "Sealed key" · R-003: "The App was given write access"
- Tests first: tools/github-app/register.test.ts: "the manifest asks for four read permissions and no write"; "the App is private"; "the key is sealed and never printed"
- Design refs: ADR-0002
- Done when: Tested against the fake GitHub only; DoD checklist complete

### T-136 — Checks with the real GitHub (needs a person and a test GitHub App)
- Requirement: R-002, R-003, R-005, R-025, R-031, R-035
- Acceptance: R-002: "Another account signs in" · R-003: "The installation is found"; "A change waits for the owner"; "The permissions are read-only again" · R-005: "100 repositories" · R-025: "Backfill"; "Never a false zero" · R-031: "Two-hour soak" · R-035: "A signed delivery"
- Tests first: A written checklist: App creation, sign-in by a second account, the account picker behind the button of the refusal page, 304 after a token change, star-history answers, webhook delivery, private package, permissions of the App: raise one, look at the installation before and after the acceptance, lower it, check that the sync resumes at once; how far GraphQL is behind REST; the order of the list of releases; whether the author of a deleted account is `null` or the account `ghost`; the answer of the issues list when issues are switched off in the repository; the list of contributors of a repository with far more than 500 of them, and whether "500+" can ever show; a draft that is older than 10 newer releases and is published today: is it among the first 10 of the list; a public repository taken out of the installation: does `GET /repos/{owner}/{repo}` still answer; whether GraphQL leads a moved issue to its new place; the order of the reviews of a pull request; login and ID of a bot in GraphQL and in REST; at the first real sync: the fields `Commit.file(path:)`, `mode` and `isBinary` of GraphQL, and whether a missing path gives `null` and no error
- Design refs: plan §7
- Done when: **Needs the user:** a test GitHub App and account. Until then the fixtures of T-020 and T-021 stand in, and the result is "not run". **First of all** check `/stargazers/history` and its `Link` header, because T-089 builds on them. Then: does the one GraphQL query of the first sync (T-065, on a branch) cost 1 point? Is the `403` for the contributors of a very large repository the answer "too large"? Does the search with `creator` answer as T-092 expects? Does the webhook of an App that was made from a manifest send JSON? DevBoard answers `400` to a form; DoD checklist complete

### T-138 — Supply chain and image checks
- Requirement: NR-021
- Acceptance: NR-021: "Pull request checks"
- Tests first: tests/unit/supply-chain.test.ts: "install scripts are off except for the listed packages"; "base images are pinned by digest"; "the release job pushes nothing"; "a software bill of materials is an artefact of the build"; contract-complete.test.ts: "every operation of openapi.yaml has a handler, and the reverse"; "stubs:check M9 finds no stub"
- Design refs: SR-17; architecture §9
- Done when: 0 open critical or high findings, or each one listed with a decision by the user. Builds and scans the image; publishes nothing; DoD checklist complete

### T-132 — Clean-machine start
- Requirement: NR-020
- Acceptance: NR-020: "Clean machine"
- Tests first: "docker compose up from a copy of .env.example reaches /readyz over https://localhost and shows S0"
- Design refs: architecture §9
- Done when: Throwaway credentials made in the job; no sign-in; DoD checklist complete

### T-133 — README and operating guide
- Requirement: NR-020, NR-022, R-004, R-043
- Acceptance: R-004: "The personal-account limit is stated" · R-043: "Each query gives the value of the fixture"; "No hidden lateness" · NR-022: "The later purges are not known"; ""Delete all data" happened after the backup"
- Tests first: tests/unit/readme.test.ts: "states the personal-account limit"; "every command exists"; "lists the four permissions"; "names backup, restore and disk encryption duties"; "has the key inventory, the update time limits, the session policy and the command that ends all sessions"; "the freshness query prints the G3 value, the share left out, the strict and the raw value"; "the lost-laptop section names Sign out everywhere and the sessions page of GitHub"; "names the steps to change a database password"
- Design refs: NFR-13; constraint 7; asvs-l2.md, Gaps
- Done when: A person who did not write it can follow it (checked in QA). The steps for a new database password are: `\password` in `psql` inside the `db` container, then `.env`, then recreate the services. They were tried once. The README links `docs/operations/metrics.md` (R-043) and the example alerts in `ops/prometheus/`. For the operator, about migrations: if the connection breaks silently, PostgreSQL can keep the old session and its lock for a while. A migration that is repeated too soon then fails after 60 s, and is simply run again later. If the connection is lost during the COMMIT, the run can report a failure although the migration was applied; the next run finds it and skips it; DoD checklist complete

### T-142 — E2E J3
- Requirement: R-017, R-018, R-019, R-021, R-024, R-026, NR-010, NR-021
- Acceptance: R-017: "All fields"; "Tabs" · R-018: "Order of the sources" · R-019: "A workflow PRD"; "Hostile cell content" · R-021: "More than ten releases"; "Hostile notes" · R-024: "Counts match GitHub" · R-026: "Table view" · NR-010: "XSS fixture set" · NR-021: "Pull request checks"
- Tests first: "read roadmap, journeys, releases, community and trends"; "no script runs with hostile-content"
- Design refs: plan §6
- Done when: Passes on three engines; DoD checklist complete

### T-125 — Network capture
- Requirement: R-043, NR-012, R-023
- Acceptance: R-043: "Network capture of the server"; "Network capture of the browser"; "An unexpected host" · NR-012: "The fetch wrapper" · R-023: "A private repository"
- Tests first: "web and worker connect only to the four stand-ins"; "github.com only from web for the token exchange"; "no other DNS name"; "the browser loads only from the instance and avatars.githubusercontent.com"; "a seeded request to another host is found"
- Design refs: FR-30; ADR-0006
- Done when: Runs without a route to the internet; DoD checklist complete

### T-126 — Accessibility scan of all screens and states, focus test
- Requirement: NR-001, R-041
- Acceptance: NR-001: "Automated scan"; "Keyboard only"; "Focus is never covered"; "Reduced motion, zoom and text spacing" · R-041: "Contrast"
- Tests first: "S0 to S8 in every state and both themes"; "no covered focus stop at six widths and two densities"; "reduced motion"; "text spacing and 400% zoom"
- Design refs: accessibility.md
- Done when: 0 serious and 0 critical findings. In Firefox some links of the overview are partly outside the free area when Tab reaches them, by at most 13 px with the outline, also in a plain table (T-149). "Focus is never covered" will find it, and this task decides with the owner of the table what to do; DoD checklist complete

### T-127 — Engines, widths and languages
- Requirement: NR-019, NR-018
- Acceptance: NR-019: "Engines and widths" · NR-018: "Unicode"
- Tests first: "no overflow at six widths with long-content"; "Vietnamese, Arabic, CJK and emoji are unchanged"
- Design refs: NFR-11, NFR-12
- Done when: Passes on three engines; DoD checklist complete

### T-128 — Visual regression and layout shift
- Requirement: NR-025, NR-002, R-028
- Acceptance: NR-025: "Screenshots" · R-028: "Skeletons have the height of real items" · NR-002: "Budgets hold"
- Tests first: "screens, widths and themes of NR-025"; "CLS of /inbox, / and app detail below 0.1 while loading at five widths"
- Design refs: design-system.md §9; RF-6
- Done when: Reference images are reviewed against the design, not only recorded. In the spike of T-149 a row that grew gave a layout shift of 0.036 to 0.042 at 1440 px, but a card at 320 px gave 0.19 to 0.22, above the budget of 0.1. Those cards grew by 168 to 192 px. Measure with the changes that a sync really makes; DoD checklist complete

### T-129 — Lighthouse, bundle and load results
- Requirement: NR-002, NR-003, NR-004
- Acceptance: NR-002: "Budgets hold" · NR-004: "Load" · NR-003: "Budgets hold"
- Tests first: "budgets of constitution §3 on S2, S3 and S4"; "reads under 300 ms and writes under 500 ms with 200 apps"; "INP under 200 ms"; "the bundle budgets hold on every page of the build, also on the sign-in page"
- Design refs: constitution §3
- Done when: Measured numbers are in the PR; DoD checklist complete

### T-135 — ASVS Level 2 pass
- Requirement: NR-006
- Acceptance: NR-006: "The list is complete"
- Tests first: tests/unit/asvs.test.ts: "all 253 requirements have a result"; "each N/A has a reason"; "each pass names its evidence"
- Design refs: threat-model.md §4
- Done when: No failed requirement is critical or high; DoD checklist complete

### T-137 — Manual accessibility and device checks (needs a person)
- Requirement: NR-001, NR-019
- Acceptance: NR-001: "Keyboard only"; "Reduced motion, zoom and text spacing" · NR-019: "Engines and widths"
- Tests first: A written checklist: NVDA with Firefox, VoiceOver with Safari, keyboard only, zoom, real Safari and Edge, touch
- Design refs: accessibility.md §7
- Done when: **Needs a person.** Until then T-126 and T-127 stand in, and the result is "not run". On the overview with more than 100 apps, check whether "row 84 of 201" is read, and whether the table keys of NVDA and VoiceOver and swiping in TalkBack reach the next row that is not drawn yet (T-149); DoD checklist complete
