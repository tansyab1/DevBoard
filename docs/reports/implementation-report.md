# Implementation Report — DevBoard (in progress, milestone M0)

Only results that exist are recorded. "Open" means not done yet, "not run" means that the check has no result.

| Field | Value |
|---|---|
| Period | 2026-12-24 → open |
| Commit range | From `ce8eb55` (exclusive) on branch `build/devboard` → open. Commits name their task with `Refs:` |
| CI run | Not run. The workflow of T-003 exists, but nothing has been pushed, so no job has ever run on GitHub |

## 1. Task status
| Task | Requirement | Status | PR | RED evidence | GREEN evidence |
|---|---|---|---|---|---|
| T-001 | NR-021 | done | open, nothing pushed | `vitest run tests/unit/scaffold.test.ts` with a `package.json` that held only Vitest: `105 failed \| 3 passed (108)`, for example `drizzle-kit: expected undefined to be defined` and `ENOENT … .nvmrc`. Axe helper: `Failed to resolve import "./axe"`. Component setup: `ReferenceError: ResizeObserver is not defined`, `1 failed \| 3 passed (4)` | `scaffold.test.ts`: `108 passed (108)`. Helpers: `4 passed (4)`. `pnpm install --frozen-lockfile`, `pnpm check` (`112 passed (112)`) and `pnpm build` exit 0; the coordinator repeated all three |
| T-002 | NR-018, NR-021, NR-024, NR-025 | done | open, nothing pushed | `vitest run --project unit tools/eslint-rules` with empty rules: `113 failed \| 82 passed (195)`, for example `Should have 1 error but had 0` and `expected [] to deeply equal [ 'boundaries/dependencies' ]`. Two tests added later were never seen red. Fix after the merge: `3 failed \| 69 passed (72)` | `pnpm check` (308 passed) and `build` exit 0. Fix: `72 passed (72)`. Commits 58f1fef, 857a447 |
| T-004 | NR-025, R-041 | done | open, nothing pushed | Base styles: `ENOENT … app/globals.css`; with a file that held only imports `8 failed \| 1 passed (9)`. The token build had no natural RED, because T-001 already runs the approved build; against a scratch config without the dark feedback roles `2 failed \| 9 passed (11)`. The "invalid token file" cases were never seen red | `21 passed (21)`; `pnpm check` (133 passed), `tokens:build`, `tokens:check` (`FAILURES: 0`) and `build` exit 0. Commits 68897ea, b62d82b |
| T-010 | NR-020, NR-007 | done | open, nothing pushed | Against a stub that accepts everything: `142 failed \| 5 passed (147)` | `149 passed (149)`; `platform/config` 100% lines (97/97) and branches (66/66); `pnpm check` (261 passed) and `build` exit 0. Each row of "Wrong configuration" also stopped a real process with exit 1 and without the value. Commit a0c75bd |
| T-013 | NR-021 | done | open, nothing pushed | `27 failed \| 15 passed (42)` | `43 passed (43)`; helper 100% lines, 94.36% branches; `pnpm check` (155 passed), `api:lint` (5 known warnings), `api:types:check` (exit 1 on a changed copy) and `build` exit 0. Commit 330ef8e |
| T-003 | NR-021 | done | open, nothing pushed | `ci-workflow.test.ts` without the files `31 failed \| 5 passed (36)`; with the unmodified template `10 failed \| 26 passed (36)`. Several rules were red only through the missing file | `36 passed`; actionlint, `pnpm check` (561 passed), `build` and gitleaks exit 0. In a local trial, 79% diff coverage, a fake secret, a vulnerable package and an unpinned action each failed. No run on GitHub. Commit 79c8f6c |
| T-005 | NR-025 | done | open, nothing pushed | Base styles 11 failed; `cn` 15 failed; typography failed on the missing `fonts.css`, then each broken behaviour failed its test | `63 passed`; `pnpm check` (579 passed). Chromium and Firefox match design-system.md §3; not run in WebKit. Commit 78fcc46 |
| T-012 | NR-014, NR-023 | done | open, nothing pushed | Against pass-through stubs 116 of 126 unit tests and 5 of 6 integration tests failed | 135 unit and 6 integration tests passed; 100% lines and branches; `next start` exits with 1 on a wrong configuration. Of the standards, the author opened only security.md §8. Commit 886f47d |
| T-018 | NR-017, NR-024 | done | open, nothing pushed | Unit `47 failed \| 1 passed (48)`, integration `21 failed \| 15 passed (36)`. Those 15 and three later tests were never seen red | `db:check` 37 passed; `pnpm check` (580 passed); 94.8% lines, 88.0% branches, `address.ts` 100%. A broken `down.sql` and a broken `up.sql` each made `db:check` exit 1. Commit f0d00fa |
| T-020 | R-001, NR-021 | done | open, nothing pushed | `103 failed \| 1 passed (104)` | `104 passed`; `pnpm check` (629 passed); 98.66% lines, 93.55% branches. 17 answers are valid against the OpenAPI description of GitHub. Not compared with the real GitHub (T-136). Commit 5bd7a85 |
| T-139 | NR-021 | done | open, nothing pushed | `3 failed (3)` files, then `51 failed \| 16 passed (67)`. The 16 and one later test were never seen red | `68 passed`; `pnpm check` (593 passed); `features/` and `platform/metrics` 100%, `check.mjs` 94.33% lines and 88.88% branches. Commit 782be84 |
| T-147 | NR-011 | done | open, nothing pushed | Spike, a document only | Chrome 159: 0 violations on 10 page cases, and 16 with a static layout as control; `pnpm check` (525 passed). `docs/spikes/csp-proxy.md`. Commit 7861374 |
| T-006 | NR-001, NR-025 | done | open, nothing pushed | Against bare elements `25 failed \| 17 passed (42)`; the 17 were never seen red | `42 passed`; `components/ui` files 100% lines and branches; `pnpm check` (1539 passed) and `build` exit 0. Checked by hand in Chromium, both themes. Commit 6a6b1c8 |
| T-007 | NR-001, NR-025 | done | open, nothing pushed | Against the unmodified shadcn source `34 failed \| 51 passed (85)`; 6 of the 34 were mistakes in the tests. The 51 were red only through the missing files | `85 passed`; 100% lines and branches; `pnpm check` (1822 passed) and `build` exit 0. Chromium 161: axe 0 findings with the list closed. Commit 631ebab |
| T-008 | NR-001, NR-025 | done | open, nothing pushed | Against bare Radix `17 failed \| 50 passed (67)`; after the browser run `4 failed \| 39 passed (43)`, one of them first through its own stub. "Esc closes" and "focus stays inside" were red only through the missing files | `72 passed`; 100% lines and branches; `pnpm check` (1809 passed) and `build` exit 0. Chromium 161: axe 0 violations, 0 CSP violations. Commit a888fb7 |
| T-009 | NR-001, NR-025 | done | open, nothing pushed | Against the unmodified shadcn source `44 failed \| 39 passed (83)`; the 39 were never seen red | `83 passed`; 100% lines and branches; `pnpm check` (1656 passed) and `build` exit 0. Sticky header checked by hand in Chrome 159 and Firefox 162. Commit 2378ec2 |
| T-014 | NR-009, NR-023 | done | open, nothing pushed | Against skeletons `159 failed \| 8 passed (167)`; the 8 were never seen red. `Connection: close` on 413: test written after the code, then red with the line removed. Fixes of the security review: `50 failed \| 169 passed (219)` | `168 passed`, then `219 passed`. The kit files have 100% lines and branches. Two late tests, for emoji and for a missing path parameter, were never seen red. Commits 263366d, 3df9930, 0865853, ede25b1, fa60723, 476a721 |
| T-015 | NR-009, NR-023 | done | open, nothing pushed | Against permissive skeletons `64 failed \| 19 passed (83)`; the 19 were never seen red | `83 passed`; 100% lines and branches; `pnpm check` (1482 passed) and `build` exit 0. In a production build, 350 requests over two routes gave 300 answers and 50 times 429. Commit 81697c8 |
| T-016 | NR-018 | done | open, nothing pushed | Empty catalogue: `10 failed \| 2 passed (12)`. "No exclamation mark" was never seen red; "the type check refuses…" is proven by `tsc` | `21 passed`, six of them from T-005; `pnpm check` (992 passed) and `build` exit 0. 631 texts. Hydration only in jsdom. Commit 8c0dda8 |
| T-017 | R-036, NR-018 | done | open, nothing pushed | Against stubs `61 failed \| 1 passed (62)`; the one was never seen red. Width of the placeholder `1 failed \| 14 passed (15)` | `62 passed`; 100% lines and branches; `pnpm check` (1461 passed) and `build` exit 0. Chromium and Firefox in 4 time zones: 0 hydration errors. The R-036 text with the indicator needs T-036 and T-078. Commit 83e1e8f |
| T-019 | NR-015, NR-020 | done | open, nothing pushed | Without routes `7 failed (7)`; naive route `3 failed \| 4 passed (7)`, because a silent database hung for 120 s. The 4 were red only through the missing files. The rate limit test was never seen red | `health.test.ts` 10 passed; `pnpm check` (1704 passed), integration (68 passed) and `build` exit 0. Commits 4bb082d, 6aa4719; follow-ups 16f0e4c and f445a8e (T-018), 2441ba0 (T-014), see below |
| T-021 | NR-021, R-032 | done | open, nothing pushed | `65 failed \| 103 passed (168)`. Two files failed at import, so the five named tests had no RED of their own. Four GraphQL tests were written after the code | `227 passed`; 98.54% lines, 92.15% branches; `pnpm check` (1100 passed) and `build` exit 0. Not compared with the real services (T-136). Commit 84b0365 |
| T-032 | NR-012, NR-005 | done | open, nothing pushed | Against a stub `115 failed (115)`. One late test was never seen red for the right reason | `116 passed`; `outbound.ts` 100% lines and branches; 17 mutations of the rules all found; `pnpm check` (2187 passed) and `build` exit 0. No call went to a real service. Commit 417bf20; lint scope closed later, see below |
| T-033 | NR-023 | done | open, nothing pushed | Module missing, then `20 failed \| 2 passed (22)` against a stub. The two were never seen red at run time | `22 passed`; 100% lines and branches; `pnpm check` (999 passed) and `build` exit 0. The producers follow in their own tasks. Commit 65611fd |
| T-041 | NR-007 | done | open, nothing pushed | Lint `7 failed \| 57 passed (64)`; against stubs `46 failed \| 4 passed (50)`. The 4, three "allowed import" cases and one late test were never seen red | `115 passed`; 100% lines and branches; `pnpm check` (2132 passed) and `build` exit 0. The real command wrote files with mode 0600 and refused to overwrite. "Sealed key" is tested on functions, not on a process (T-038). Commit cf2abb4 |
| T-143 | NR-001, NR-025 | done | open, nothing pushed | Against the unmodified shadcn source `57 failed \| 19 passed (76)`; the 19 were never seen red. The initials covered a loaded picture, found in Chrome: `1 failed \| 43 passed (44)` | `76 passed`; 100% lines and branches; `pnpm check` (1573 passed) and `build` exit 0. Checked by hand in Chrome 159. Commit 93b1c0b |
| T-144 | NR-001, NR-025 | done | open, nothing pushed | Against stubs `80 failed \| 10 passed (90)`; the 10 were never seen red | `90 passed`; 8 mutations all found; 99% lines, 91.8% branches; `pnpm check` (1827 passed) and `build` exit 0. Chromium 161: axe 0 violations. Commit dab7155 |
| T-151 | NR-021 | done | open, nothing pushed | Against stubs `92 failed \| 1 passed (93)`, then `1 failed \| 93 passed (94)`. The one was never seen red | `94 passed`; `coverage:branches` and `coverage:critical` exit 0. `coverage:diff` not run: `diff-cover` is not installed. Commits 0368204, b347bfb |

**After the merge of the four branches (6b017b8), `pnpm check` was red:** the package list of T-002 lacked `@tailwindcss/postcss`, which a test of T-004 imports. The list missed ten development packages, because its test looked in one direction only. Commit 857a447 fixes the list and compares it with `devDependencies` in both directions.

**After the merge of these seven branches (d061025)**, the coordinator ran `pnpm check` (977 passed), `test:integration` (43 passed, twice) and `db:check` (37 passed). Install, `tokens:check`, `api:lint`, `api:types:check`, `build` and `audit` exited with 0. **Before that, one `test:integration` and one `db:check` run failed:** the start of the container passed the 120 s limit of the hook while other work loaded the machine (load 50 to 70 on 32 cores). A probe start took 64 s, the next two 1.3 s.

**Fixes after the merge**, test-first unless the row says otherwise:

| Commit | Task | Change | RED | GREEN |
|---|---|---|---|---|
| 8d8bf38 | T-002 | Lint refuses the package `cn` outside `lib/utils.ts` | `10 failed \| 62 passed (72)` | 214 lint tests passed |
| 75b4dff, e3fe2e8 | T-018 | `web` checks its database address at start and ends with 1. A real `next start` proves it, with a port that counts 0 connections | Unit `4 failed \| 5 passed (9)`, integration `3 failed \| 7 passed (10)`. The case "starts with checked TLS" was never seen red | 10 integration tests passed. The first version made Next.js trace the whole project; the second one does not |
| b2b5013, 1e0708e | T-018 | The test support removes its container after a slow or failed start, and says that Docker was slow | Unit `4 failed \| 2 passed (6)`; integration `2 failed (2)`, with containers left in state "Created". Later gaps: `1 failed \| 6 passed (7)` and `2 failed \| 1 passed (3)`, one of these two only because Docker was slow | 7 unit and 3 integration tests passed |
| b0981e5 | T-012 | Findings L2 to L4 of the security review | `29 failed \| 74 passed (103)` | `platform/logging` 181 passed, 100% lines and branches |
| 3348abd | T-018 | Finding L1 of the security review | `4 failed \| 37 passed (41)`: the migration ran for each of the four roles | `db:check` 41 passed |
| f2c9d47, 0295d0e, aacdfe8 | T-005 | Tailwind reads only interface code, without tests. The build warned about an invalid class that came from a test | `16 failed \| 13 passed (29)`; without `hooks/` in the list 2 of these tests fail | 62 passed. CSS 31,059 to 20,710 bytes (gzip 7,686 to 5,555), and no warning in the build. Two older tests had relied on the scan of tests and documents and now ask for their classes. 0295d0e did not repair the font test, aacdfe8 did |
| be99b86 | T-018 | The two hooks that start and remove a container have 300 s; every other limit is unchanged | A set-up at a load of 181 passed the 120 s of the hook | Two set-ups at 155 and 144 ended after 38 and 28 s. No test of its own |
| dcf31eb | T-151 | `.gitignore` hides only the root folder `coverage/` | `git check-ignore` named `tools/coverage/` | It no longer does, and Prettier and ESLint read the folder |

**Cause of the slow container start:** Docker, not our code. A plain `docker create` from the command line took 111 s, 21 s and 2 s. Measured inside the test support at a load of 140 to 180:

| Step | Time |
|---|---|
| Docker creates the container | 166, 33 and 23 s |
| Container and PostgreSQL start | 4 s |
| Roles, template and migrations | 0.1 to 0.3 s |
| Each database | 0.05 s |

Several runs failed for this reason during this work, always in a hook or in the one test that waits for Docker. After a slow or failed start the support removes its container, also one that was never started. **Remaining limit:** when Docker needs longer than the process lives, the container appears after the run. The next run removes it when it is more than 10 minutes old; this happened once here. Containers of a version before this fix carry no label of ours, so nothing removes their leftovers in state "Created".

**Security review of `platform/logging`, `platform/config`, `platform/db` and CI:** no critical, high or medium finding, and four low ones, all proven and all fixed (table above):
- L1: the first migration did not notice that `devboard_app` owned the database or `public`, or could create in them. It now refuses. A `REVOKE` by the owner role takes away a grant of the owner or a superuser, but not one that a third role gave (tried on PostgreSQL 18.7), so the migration checks the result.
- L2: secrets in free text (`client_secret=…`, `Cookie: …`), the field names `dsn`, `pwd`, `pass` and `auth`, and addresses with a space in the password.
- L3: names that end in a private word, such as `requestUrl`.
- L4: fields or a message of the wrong type.

Accepted limits: a token that is encoded or split inside free text is not recognised. The runtime role can change its own password and create large objects. The review used PostgreSQL 16 and a webpack build, not PostgreSQL 18 and Turbopack.

T-001: no failing test of their own came before `app/layout.tsx`, the start page and the empty `worker/main.ts`. The axe test covers the start page. The other two are only built.

**Follow-ups on merged work**, test-first unless the row says otherwise:

| Commit | Task | Change | RED | GREEN |
|---|---|---|---|---|
| 56bb8c8 | T-002 | `app/` may not import `messages/` | `1 failed \| 53 passed (54)` | 92 passed, with the client tests |
| 16f0e4c | T-018 | `web` compares migrations with a list and reads no folder, so the build no longer traces the whole project | 2 of 2 failed | 59 unit and 41 migration tests; no build warning |
| 2441ba0 | T-014 | Successful health probes log at `debug`; `/readyz` keeps its body on an error | 2 failed | 81 tests of the route kit |
| f445a8e | T-018 | The pool ends a connection that is held for 35 s; a connection lost in a transaction no longer ends the process | 2 failed, 1 uncaught error | 14 of 14 |
| 7e379bb | T-041 | `.gitignore` covers `*.pem` and `*.key.sealed`. No tracked file is hidden | Not ignored before; no test | `git check-ignore` names them |
| 9ed704a | T-041 | Lint: `web` and shared code ask `platform/config` only for `"web"`, `worker/` only for `"worker"`, `db/` only for `"migrate"`. Tools and tests are free | `18 failed \| 75 passed (93)` | 254 lint tests |
| 59825d0 | T-016 | Lint: only `i18n/catalogue.ts` and tests load `messages/en.json` | `1 failed \| 64 passed (65)` | 255 lint tests |
| 32c8434, 1664c90 | T-012 | Tests wait for the output of a process, not for one second (see the flaky test below) | With a start delayed by 3 s: `no address yet`, `1 failed \| 9 passed (10)`. Helper `4 failed (4)`; its fifth test was never seen red | With the same delay 10 passed. A server that dies fails the test at once, with its output |
| 61b1eac | T-032 | Lint allows `fetch` in `platform/http/` only in `outbound.ts` and `client.ts` | `2 failed \| 79 passed (81)` | 258 lint tests |

**Security review of 715f5b0** (T-014's kit): one high, three medium and several low findings. All are fixed, except the note on slow bodies, which T-022 has to cover.

| Severity | Finding | Fix |
|---|---|---|
| High | A body in tiny parts used far more memory than its limit | One bounded buffer. 5 MiB in 1-byte parts added 1,447 MB before and 79 MB after, measured once by hand (3df9930) |
| Medium | A route with an unknown `access` was not refused | It throws at load, and the owner check runs for all but `public` and `signature` (0865853) |
| Medium | A signature check that returned `false` could pass | Only `true` passes (0865853) |
| Medium | Refused webhooks were not recorded in one place | The kit records `webhook_refusal` once per refusal (0865853) |
| Low | Long field names in errors; unchecked problem answers in the client; handlers that return no usable answer; `app/` could import the catalogue | ede25b1, fa60723, 0865853, 56bb8c8 |

The reviewer did not run a real Next.js server or Caddy.

**Flaky test, fixed (32c8434):** `console-guard.test.ts` waited one second for the address of a new server. On the loaded machine it failed in the coordinator's run on 7b22558 (`no address yet`) and passed a few minutes later. `platform/http/outbound.test.ts:447` still waits one second, for a timer inside its own process.

T-025 and T-145 are in work and get their rows later. All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State of bedfb2d, which holds 7b22558 and the lint and test changes above, run locally on Node 24.24.0 with pnpm 10.34.5.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format, lint, typecheck, tokens, unit, component | `pnpm check` | pass | `Test Files 95 passed (95)`, `Tests 2368 passed (2368)`. No disable comment |
| Integration | part of `pnpm test:coverage` | pass | 68 of the 2436 tests |
| Migrations | `pnpm db:check` | pass | `Tests 41 passed (41)` |
| Coverage | `pnpm test:coverage` | pass, whole repository | `Tests 2436 passed (2436)`. Lines 98.71% (3,750 of 3,799), branches 93.81% (2,336 of 2,490) |
| Changed branches | `pnpm coverage:branches` | pass | 93.81%, minimum 80% |
| Critical code | `pnpm coverage:critical` | pass | 25 files, every line and branch. The other listed paths have no file yet |
| Leftover stubs | `pnpm stubs:check M0` | pass | No stub is left over for M0. M0 itself has not ended |
| Build | `pnpm build` | pass | No warning. Bundle sizes are not measured: `pnpm size` needs the limits of T-024 |
| Dependency audit | `pnpm audit --audit-level high` | pass | 1 moderate advisory (section 6) |
| Accessibility (axe) | `pnpm test:component` | pass | In jsdom, without contrast and landmark regions |
| Specification | `orchestrator.py check specification`, `orchestrator.py validate` | pass | Exit 0 |
| API contract | `pnpm api:lint`, `pnpm api:types:check` | pass at d061025 | Not repeated here |
| Secret scan | gitleaks | pass in T-003, not repeated | Exit 0 at 79c8f6c. Not run on the later commits; the CI job has not run yet |
| E2E | `pnpm test:e2e` | not run | No test yet (T-023, T-122 to T-124, T-142) |

**Runs of the coordinator on merged code:**

| Commit | `check` | `test:coverage` | `test:integration` | `db:check` | Other |
|---|---|---|---|---|---|
| 715f5b0 | 1399 | 1442 | 43 | 37 | Branches 92.65%, 16 critical files |
| 2bf1a34 | 1497 | 1551 | 54 | 41 | |
| Each later merge up to 3f0dbb0 | pass, 2204 at 3f0dbb0 | not run | not run | not run | `build` without warnings |
| 7b22558 | 2329 | 2397 | **67 of 68**, the flaky test above | 41 | Branches 93.79%, 25 critical files, `build` without warnings, `audit` without high findings |

**Not run:**
- Every CI job on GitHub, and `coverage:diff` on this branch (`diff-cover` is not installed here).
- WebKit, a screen reader and a touch device. The components were tried by hand in Chromium, some also in Firefox, mostly with a fallback font instead of Inter. No committed test repeats this (T-023).
- The comparison of the fake GitHub with the real services (T-136).
- `test:a11y`, `test:sim`, `test:system`, `test:visual`, `test:lighthouse`, `test:load`, `db:after-restore`, `github:register`: their files come with later tasks.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001, T-003, T-021 and T-151 have built the first part. "Pull request checks" still needs a run on GitHub, T-140, T-138 and the E2E tasks |
| NR-024 | partly | Refused addresses in `web` and `migrate`, checked TLS and the rights of the runtime role are tested. `worker` (T-038) and the installation (T-022, T-152) are open |
| NR-014, NR-023, NR-017 | partly | The logger, the console guard, the recorder of the eight security events, and the migrations with up, down, up are tested. The log test over all containers (T-120) and the schemas of later tasks are open |
| NR-011 | open | The spike shows that the design works; T-011 builds it |
| NR-009 | partly | Body limits, strict input and the rate limits are tested in the kit. Owner and CSRF checks (T-028) and the limits behind the real proxy (T-011, T-022) are open |
| NR-012 | partly | The outbound wrapper meets its table, "Redirects" and "Slow and hanging services". No caller uses it yet |
| NR-007 | partly | Sealing and opening the App key are tested on functions. The process test (T-038) is open |
| NR-018 | partly | The catalogue, dates and ages are tested. The screens are open |
| NR-015 | partly | `/healthz` and `/readyz` are tested. The installation (T-022) is open |
| NR-001, NR-025 | partly | 25 component files with state tests in both themes. The browser tests (T-023) and the screens are open |
| All other requirements | open | No task that proves them is done |

## 4. Design system conformance
- Hardcoded visual values found: none in a manual look at the two files under `app/`. Since T-002, lint checks TypeScript files. It does not check CSS files.
- Components built: Button, Badge, Input, Label (T-006); Select, RadioGroup, Switch, Toggle, ToggleGroup (T-007); Dialog, AlertDialog, Sheet, Popover (T-008); Table, Card, Alert, Breadcrumb (T-009); Kbd, Separator, Skeleton, Avatar (T-143); Form, Tabs, Collapsible, Progress (T-144); `DateTimeText`, `RelativeTime` (T-017).
- Additions that the design system does not list: `icon-xs` and `icon-lg` of Button, `SearchInput`, `DialogBody`, `SheetBody`, `AlertDialogBody`, `RelativeTime`. See section 7.
- Visual regression: not run (T-023, T-128).

## 5. Deviations from spec
No version of ADR-0001 was changed. "Approved by" names who accepted an item during the build. None of these is an approval by the user.

| Item | Deviation | Reason | Approved by |
|---|---|---|---|
| T-001, extra files | `.prettierignore` | Keeps Prettier away from workflow files, frozen design files and documents | Coordinator |
| T-001, extra files | `postcss.config.mjs` | Tailwind 4 needs it in Next.js, and no task lists it | Coordinator |
| T-001, extra files | `tests/helpers/component-setup.ts` and its test | Matchers, clean-up, and the two browser functions that jsdom lacks and Radix, cmdk and Recharts call. No later task may change `vitest.config.ts` | Coordinator |
| T-001, extra files | `tests/helpers/axe.test.tsx` | Test of the listed helper | Coordinator |
| T-001, extra files | `.gitignore`, 3 lines merged in | `app/theme.css` is generated (architecture §5); `.lighthouseci/` is test output | Coordinator |
| Class names | `cn` 0.5.2 instead of `clsx` and `tailwind-merge` | The current shadcn registry imports it in its components. MIT, published by the shadcn maintainer | Coordinator, who checked maintainer and provenance |
| Peer ranges | `eslint-plugin-import`, `eslint-plugin-jsx-a11y` and `eslint-plugin-react` declare ESLint up to 9; `openapi-typescript` declares TypeScript 5. Overridden in `pnpm-workspace.yaml` for ESLint 10 and TypeScript 6 | ADR-0001 pins the newer versions. `eslint-config-next` wraps the plugins for ESLint 10 and lint runs; types were generated and checked with TypeScript 6.0.3 in a scratch copy | open |
| T-002, boundary | `platform/github` may import `features/usage/application/index.ts`, and no other feature | The stub table has T-045 call `usage/record-event`, but its files are all in `platform/github/budget/`. Architecture §5 does not cover this | Working assumption, accepted by the coordinator; not an approval by the user |
| T-002, boundary | Files in `application/ports/` may import the `infrastructure` of their own feature | The index files are closed after T-139, and T-051 and T-113 declare no other file that could connect the adapter | Working assumption, accepted by the coordinator; not an approval by the user |
| T-002, stored HTML | `app/layout.tsx` may use `dangerouslySetInnerHTML`, only on `<script>` | The theme script of architecture §8 (T-035). ADR-0006 names a narrower list than the lint configuration: only `Prose` and the chart. To be corrected in the next architecture change | Working assumption, accepted by the coordinator; not an approval by the user |
| T-002, allowed list | The only arbitrary length is `1px`. Percent, viewport units, `fr` and `ch` are free; palette classes of Tailwind count as raw colours | NR-025 names an allowed list, and the design documents do not define one | Working assumption, accepted by the coordinator; not an approval by the user |
| T-002, extra rules | Lint also checks the job calls of ADR-0004 and the stored HTML of ADR-0006 | Both ADRs ask for a lint rule, and no other task owns the configuration | Working assumption, accepted by the coordinator; not an approval by the user |
| T-002, package lists | The packages that code may import are written out in `tools/eslint-rules/packages.mjs`, and tests compare them with `package.json` | A new package then needs a visible decision | Working assumption, accepted by the coordinator; not an approval by the user |
| T-006 | Extra file `tests/helpers/theme.tsx` | The state tests of all components share it | Coordinator, who asked for a helper |
| T-008 | `AlertDialogAction` does not close the dialog; an overlay without a title throws; below 768 px Cancel stands above the action | It must stay open while it runs and on failure; names are required; the visual order equals the Tab order | open |
| T-007 | Select always opens as a dropdown, and never over its trigger | One behaviour for all lists | open |
| T-009 | The frame of a focused row or card shows for the keyboard, not for a mouse click | `:focus-visible` instead of `focus-within` | open |
| T-143 | Avatar does not use Radix, but `next/image` with `unoptimized` | Radix loads every picture at once, so `loading="lazy"` had no effect | open |
| T-015 | "At most 2 waiting at once" is not built | The guard does not learn when a request ends; belongs to T-110 | open |
| T-016 | A test writes the type file `i18n/messages.gen.ts`: `pnpm exec vitest run --project unit i18n --update` after a change of the catalogue | `package.json` is closed | open |
| T-016, T-017 | Dates in `en-GB`. Before hydration the absolute date is invisible and only the age shows; without JavaScript it never appears | The examples of the approved texts; architecture §8 | Coordinator, for `en-GB` |
| T-017 | The clock of the page never goes back, and one timer runs every 60 s | A slow answer cannot make data look fresher; an age can be up to 60 s late | open |
| T-019 | Changes in `platform/db` and the route kit | The build traced the whole project, and a silent database blocked queries | Coordinator |
| T-021 | More files than listed, and changes in `server.ts` and its test of T-020 | The limit of 800 lines; five ports, and the `Host` check of the control port | Coordinator, for the `Host` check |
| T-032 | The wrapper refuses a `Request` object and ignores unknown settings | They could carry settings that nobody checked. oauth4webapi and Octokit work with it | open |
| T-032 | Extra file `outbound-libraries.test.ts` | The limit of 800 lines | open |
| T-041 | Changes in the lint boundaries | `web` must not open the seal | Coordinator, who asked for the rule |
| T-151 | A listed path without a file fails only when its task is `done` | Required by its named test | open |
| Size of commits | Most task commits are over the 400-line target of git-workflow.md, largely through tests | One commit per task | open |
| Standards | The authors of T-007 (all), T-009 and T-143 (security, api-design) did not open these standards | Said by the authors | open |

## 6. Known issues & risks
**Files without coverage.** `worker/main.ts` has no executable line yet; T-038 fills and tests it. `tools/eslint-rules/{boundaries,index}.mjs` and `instrumentation.ts` run in child processes in some tests, which coverage does not see. The entry blocks of the coverage and stub tools run in child processes too.

**Advisory, moderate:** GHSA-67mh-4wv8-2f99 in esbuild 0.18.20, through `drizzle-kit` > `@esbuild-kit/esm-loader` > `@esbuild-kit/core-utils`. It concerns esbuild's development server. `drizzle-kit` is a development dependency. No fix was applied.

**Install scripts are off.** No package may run one. Six have a script and are kept off by name in `pnpm-workspace.yaml`: `@parcel/watcher`, `@swc/core`, `cpu-features`, `esbuild`, `protobufjs`, `ssh2`. Only the script of `protobufjs` was read; for the others the evidence is that the checks above work without them. The install fails when another package brings a script.

**Licences for the user to look at.** Facts only; no judgement was made. Both packages are installed by `pnpm install --prod`, so an image that holds the production dependencies contains them. There is no image yet (T-022).

| Package | Licence | Pulled in by | In a production install |
|---|---|---|---|
| `@img/sharp-libvips-linux-x64` 1.3.5 | LGPL-3.0-or-later | `next` > `sharp` (an optional dependency of Next.js, for image optimisation) > `@img/sharp-linux-x64` | Yes, 19 MB of prebuilt binaries. On another platform or C library the matching sibling package is installed instead |
| `caniuse-lite` 1.0.30001835 | CC-BY-4.0 | `next` directly, and `next` > `styled-jsx` > `@babel/core` > `browserslist` | Yes, browser support data |

**Known limits of the merged code:**
- Without the proxy limits of T-011 and T-022, a slow or endless body holds a request open.
- Ten silent database connections can block the pool for up to 35 s.
- Every refused request writes one line, so a flood of requests also floods the log.
- With `TRUSTED_PROXY_HOPS=0`, one client can use up the reads of all, and the health checks then get 429.
- pnpm prints its command line. A private key given as an argument is refused, but it is already on the screen.
- At 400% zoom an AlertDialog opens scrolled to Cancel, so its title can be out of view. Two stacked dialogs are not tested.
- A wrong key and a changed sealed file give the same message, because AES-GCM cannot tell them apart.

**Script contracts for later tasks.** `package.json` is closed, so these file names and arguments are fixed:

| Task | Contract |
|---|---|
| T-022 | Start the worker with `pnpm start:worker` (it sets `--conditions=react-server`). Until T-038 the empty entry exits with 0, so `restart: unless-stopped` would loop. Set `NEXT_TELEMETRY_DISABLED=1` in the image, because only the package scripts set it |
| T-023 | `test:visual` is plain `playwright test --project=visual`; the pinned container comes from the Playwright config or from CI |
| T-024 | `pnpm test:load` runs `node tests/load/support/run.mjs`. That file starts k6 in its container for each load file and skips `fixture.ts` |
| T-050 | The parse thread is named `*.worker.ts` under `platform/`. The build puts it beside `dist/worker/main.js`, so the address ends in `.js` there and in `.ts` in development |
| T-145 | shadcn's `sonner` file imports `next-themes`, which is not installed because the theme is a cookie. Remove that import |

**Notes for later tasks**, from the finished tasks. IF-1 to IF-8 are the items of `openspec/changes/implementation-findings-m0/proposal.md`; the user has decided none of them:

| Task | Note |
|---|---|
| Every task that creates or replaces a stub | Mark a stub with `@stub T-xxx`, the task that replaces it. That task removes the mark |
| Every task with critical code | `tools/coverage/critical-paths.json` lists it by path. If you create a file elsewhere, change the list. Stubs at these paths need 100% too, and an `ignore` comment for coverage fails |
| Every task with a route | Use `z.strictObject()` or `z.looseObject()`; `z.object()` throws at load. `serverTime` comes from the database, never from `new Date()`. A new path of the contract needs a group in `ROUTE_GROUPS` (`rate-limit.ts`). The kit does not refuse U+0000 in free text, which PostgreSQL probably rejects. Route tests with the real guards must set the configuration, and use another client address per test |
| Every task with a security event | Use `recordSecurityEvent` from `platform/logging/security-events` with the ID of `requestIdFrom()`; any other text becomes `unknown`. Record `success` only after the commit |
| Every task with a migration (T-025, T-026, T-114, T-156) | Add its name to `platform/db/migration-names.ts` |
| Every UI task | Server components call `useTranslations()`. Client components need `<ClientMessages namespaces={[…]}>` above them; an inner one replaces the outer one. A `Button` with `loading` or `aria-disabled` cannot be rendered directly by a server component. Submit buttons need `type="submit"`. Put each control and its `Label` in a box of their own, or a disabled control dims its neighbour's label |
| Every page | It needs a `main` with `tabindex="-1"`, the last place to which an overlay returns the focus |
| Every form | `mode: "onTouched"` and `noValidate`; label, description, control, message in this order. `id` and `aria-*` go on `SelectTrigger`, `RadioGroup` or `Switch`. A `RadioGroup` needs `aria-labelledby`; check its focus after a failed submit |
| Component tests | `renderInTheme` and `focusOverrides` are in `tests/helpers/theme.tsx`. `TabsList` needs a stub of `IntersectionObserver`, as in `tabs.test.tsx`. Radix adds a hidden `select` to forms, so `getByRole("combobox", { hidden: true })` finds two. In RadioGroup tests hold the arrow key: `press(key, { delay: 30 })` |
| Users of `callApi` | `ApiError` means that the server answered with a problem, `NoAnswerError` that the result is unknown. The limit is 15 s; T-109 passes `timeoutMs: 45_000` (R-040) |
| Users of Alert, Card, Avatar, Skeleton | `Alert variant="destructive"` requires `announce`. `CardTitle` requires `headingLevel`. An Avatar alone needs `aria-label`, and the caller adds `?s=` for twice the size. A Skeleton `block` needs a height, and its region `aria-busy="true"` |
| T-011 | **Waits for the decision on IF-5 and IF-8.** Needs `images: { unoptimized: true }` and `skipTrailingSlashRedirect: true` in `next.config.ts`, a deviation from its file list. Never set `i18n` there. Export no `matcher`. Next.js answers `//x`, requests with a full URL and `TRACE` before `proxy.ts`; the `TRACE` test expects a status of 400 or higher (it is 500). The E2E test must load a page and the not-found page in a browser, because a static page is dead without a warning of the build. Exempt `/healthz` and `/readyz` from the `Host` check. **Body limit:** behind `proxy.ts` Next.js buffers up to 10 MB before the handler runs, so the limits of the kit come too late. Set `proxyClientMaxBodySize` above 5 MB, for the webhook; it cuts a longer body without an error |
| T-011, T-035 | Keep `style-src 'self' 'unsafe-inline'` without a nonce. Nothing was blocked in Chromium. A nonce would block the scroll lock of the overlays, and `style` attributes in server HTML |
| T-022 | **Body limit:** Caddy needs one above 5 MB for the webhook, and a limit for slow bodies. Without Caddy only the limit of Next.js protects (T-011). **Proxy:** `TRUSTED_PROXY_HOPS` must match the number of proxies, and `web` must not be reachable around them, or a forged address is trusted. A wrong number shows as early 429s. With 0, all clients and the health checks share one counter |
| T-022 | **Variables:** list them per service, so that `web` never holds `APP_ENCRYPTION_KEY`. New names also go into `.env.example` and `COMPOSE_ONLY` in `config.test.ts`. The loopback rule of architecture §8 has to be reconciled with a `web` container |
| T-022 | **Database:** the migration creates `devboard_app` with NOLOGIN; the operator gives it a login, best with `\password` in psql. The owner role needs CREATEROLE, or the role must exist, and it must own the database. Only `migrate` needs `db/migrations/` and starts in the folder that holds it; a standalone `web` build does not contain it. The health check needs more than 2 s. Run the `Host` test against the finished image |
| T-022 | **Fake GitHub:** `FAKE_GITHUB_HOST`, `FAKE_GITHUB_API_PORT`, `FAKE_GITHUB_WEB_PORT`, `FAKE_GITHUB_CONTROL_PORT`, `FAKE_GITHUB_NPM_PORT` (4013), `FAKE_GITHUB_PYPI_PORT` (4014), `FAKE_GITHUB_CONTROL_HOSTS` (the service name), `FAKE_GITHUB_WEB_URL`, `FAKE_GITHUB_APP_URL`, `FAKE_GITHUB_APP_KEY_FILE` |
| T-022, T-132 | The sealed key file has mode 0600. A worker with another user ID cannot read it, so set the owner or the mount |
| T-023 | jsdom cannot prove contrast, sizes and hit areas, the drawn focus, forced colours, reduced motion, scroll lock, sticky headers, 320 px, 400% zoom, or 0 CSP violations. Run Firefox and WebKit too, with Inter loaded. Axe reports `aria-hidden-focus` while a Select is open: read as a false positive, it needs a rule. Hear once with a screen reader that a form error is read once. `loadScenario({ at })` sets the dates of the data, not the clock; `setClock` far from real time breaks sign-in |
| T-023, T-073 | Keyboard focus in the overview table draws a frame around the row and one around the app name. Check whether that is one too many |
| T-025, T-026 | The runtime role gets its rights on new tables and sequences of `public` automatically. The schema `pgboss` needs grants of its own. The numbers are fixed: `0002_core` (T-025) and `0003_content` (T-026) |
| T-028 | Replace the guards `csrf` and `owner`, which refuse everything until then, and delete `guards/stubs.test.ts`. The health routes are public. Each route has an `access` property for the inventory |
| T-029 | GitHub reports a failed code exchange with status 200 and without `access_token`. Pass the outbound wrapper as `[oauth.customFetch]` with `accept: application/json`; `allowInsecureRequests` only for the fake. Use `z.looseObject` with `.catch(undefined)` for the callback. A refusal by GitHub is `github_error`; never pass on its text. `/auth/*` is limited only through `defineRoute` |
| T-034 | Owns the scroll padding of accessibility.md §2 in `app/globals.css`. Bars become static at a height of 400 px or less; for the table header target `[data-slot=table-header]` with `!important`. No `scrollbar-gutter: stable` on `html`, or the page shifts by 15 px under a dialog. One `ServerClockProvider` around the app, inside `ClientMessages` with `time`. `Breadcrumb` needs `aria-label` |
| T-034, T-061, T-104 and other lists with switches | Below 768 px leave 12 to 24 px between switches of different rows, or their 44 px areas overlap |
| T-035, T-108 | The theme script does not run on pages that fail or call `notFound()` before the first byte; a small client component sets the class again (csp-proxy.md §3). `global-error.tsx` replaces the root layout: it needs its own theme handling and its own small way to the text `errorPage.unexpected`, without the whole catalogue |
| T-036, T-099 | `FreshnessIndicator` uses `useServerNow()`, `ageText` and `isStale`. T-099 calls `useServerClock().observe(…)` for every answer, on mount, every 60 s and when the tab becomes visible |
| T-038 | Call `startLogging("worker")` first, then open the database and the key inside `startStep`: `checkDatabaseAddress("worker")` and `loadAppKey(getConfig("worker"))`, so that a wrong value ends the process with 1. Add the process test of NR-007: unsealed key in production, wrong key, changed file. `tsx` does not load `.env` |
| T-042, T-058 | **T-042 must not start before IF-1 is decided.** The check of ADR-0002 looks only at the token answer. According to the documentation of GitHub, that shows the requested permissions and not those of the App. `platform/github/` may not import `platform/seal`: take the key as a parameter. Give Octokit `{ request: { fetch: outbound } }`; its `RequestError` holds the address, so log it only through `platform/logging` |
| T-048 to T-053 | The import must keep to the approved 600 requests per minute (ADR-0005). The fake enforces only 900, so it does not notice a faster import. A field that `graphql-schema.ts` lacks is refused; add it there. Decide whether `timeout` counts as a network error for the retry of NR-005 |
| T-053 | Call `applyAppSettings(tx, { appId })` right after `storeDocuments` on every stored sync. A gap in the approved plan, see IF-2 |
| T-054 | Record `import_completed` through `usage/record-event` when an import run ends. A gap in the approved plan, see IF-3 |
| T-055 | `failureAt` and `failingGroup` are pure functions, so a simulation needs no server. `partial-outage` fails issue lists from the moment it loads: import first with `portfolio-50` |
| T-066, T-105, T-109 | Set `locked` on the dialog while pending and `loading`, not `disabled`, on the action. Close it on success, and move the focus to the alert on failure. `AlertDialogAction` does not close by itself. After a purge set the focus in `onCloseAutoFocus` |
| T-073 | Use `<Table container={false} lines="two">` with `<TableHeader sticky>`; no ancestor may set `overflow`. `scope="row"` for the app name, `flagged` for the warning bar. Virtualisation is not tested. Replace the literal product name in `app/(owner)/page.tsx` |
| T-077 | Sizes of the menu button: `icon-xs` in tables, `icon-sm` in the header of S3, `icon-lg` in cards and below 768 px |
| T-078 (S3) | Put the dates on a line of their own: in some time zones a wrapping row changes its height at hydration |
| T-078, T-104, inbox tasks | `t()` prints `lastCommit`, `webhooksReceiving`, `time.waitingName` and `time.since` in UTC first. Use `ageText` and `DateTimeText`, or wait for `useIsHydrated()`. Do not use `ageText` for medians: it gives "1 d" for 31 h |
| T-079 | `value` and `onValueChange` on `Tabs` carry the URL. `TabsList` needs an `aria-label`, and `--sticky-extra` set to `--shell-tab-list-height` |
| T-085 | Registry redirects are refused, so normalise PyPI names first. A full npm document may pass the limit of 10 MiB: ask for one version |
| T-101 | "1 min 20 s" comes from `time.short.minutesAndSeconds`, not from `ageText` |
| T-102 | Give `defineRoute` the options `signatureHeader`, `isConfigured` and `verifySignature`, which returns a boolean. The kit records the refusals; do not record them again. Use `rawBody` itself, not `rawBody.buffer` |
| T-104 (theme, budget) | One column of theme tiles on narrow screens. `Progress variant="budget"` with `aria-valuetext`; the visible sentence names the 50% cap |
| T-109 | The pool ends a connection after 35 s, including the wait for the lock. If RF-4 allows more than 30 s, change `CHECKOUT_TIMEOUT_MS` or use a connection of its own |
| T-110 | Build the limit of 2 waiting reads here, and record `rate_limit_hit` with the group `deletion_status`. The guard does not learn when a request ends |
| T-112, T-155 | Assert that `Clear-Site-Data` is present, because the contract does not mark it as required. T-155 records one event with the scope `all`, not a second one with `current` |
| T-121 | `db/after-restore.ts` is critical code, but its named test is a system test, which `test:coverage` does not run. Lint lets `db/` ask only for the configuration of `migrate` |
| T-133 | Document sealing, rotation (a new file name each time) and the deletion of the plain key |
| T-134 | `parseAppKey(pem)` and `createSealedAppKey(…)` of `@/platform/seal` keep the PEM off the disk |
| T-136 | Compare what the fake assumes: error codes and texts of GraphQL, permission for milestones, order of equal values, author of a deleted account, star pages, 404 bodies of the registries. A renamed repository is followed; use `redirect: "manual"` to see the 301 |
| T-138 | Add `release.yml` to the workflow test |
| T-140 | `stubs:check M<n>` means that M<n> has ended, so run it only then. IF-4 adds eight placeholder files to its list. Both coverage commands need the lcov file of the same job and `fetch-depth: 0`. The runner needs `openssl` |
| T-145, T-146 | Remove `outline-none` and `ring-[3px]` from shadcn components; use `shadow-1` to `shadow-3`, no `data-open:` classes, and `cn` from `@/lib/utils`. A new folder with interface code must be added to `@source` in `app/globals.css`. T-145: discard `next-themes`, see above. A menu trigger that opens on pointer-down needs `disabled`, because `loading` blocks only clicks. Reuse `OVERLAY_MOTION`, `OverlayScope`, `useIsNested` and `useOverlayFocus` of `dialog.tsx`. Check that a press on a toast does not close a dialog, and a `Kbd` in a tooltip |
| T-152 | A private authority goes into the address as `sslrootcert`; there is no new variable. The certificate must name the host |
| Worker tasks | A connection held longer than 35 s, such as the lock, must not come from the shared pool |

**For the user:**
- Turn on branch protection with `quality` and `security` as required checks. Only you can do this on GitHub.
- Dependabot opens pull requests that change `package.json`. A new package still needs the decision of ADR-0001.
- The digest that an error page of Next.js shows is not in the log, although architecture §8 promises a reference that can be found (IF-7).
- `openspec/changes/implementation-findings-m0/proposal.md` holds eight corrections, IF-1 to IF-8. T-011 waits for IF-5 and IF-8, T-042 for IF-1.
- **Review the wording of 198 new texts before the release.** They are not in any approved document. See section 8.
- Section 7 lists the gaps in the approved documents, for a later proposal.

## 7. Gaps in the approved documents
For a later change proposal. No approved document has been edited, and IF-1 to IF-8 are not repeated. "Built" says what the code does until then.

| # | Document | Gap or contradiction | Built |
|---|---|---|---|
| 1 | design-system.md §7, accessibility.md §2 | The Button table lacks `icon-xs` (24 px) and `icon-lg` (44 px), which accessibility.md needs | Both sizes exist |
| 2 | design-system.md §4 | No token for the scrim of overlays | `light-dark()` of `foreground` and `background` at 60% |
| 3 | design-system.md §5, §7 | No token for the 1.5 s of the skeleton pulse or a moving unknown progress. `milestone` of Progress, hover colours, disabled opacity and the padding of Button are not defined | Literal value; a pulsing third; `success` green when complete; own choices |
| 4 | design-system.md §7 | ToggleGroup: not said that one choice cannot be emptied, or how "on" looks. The invalid state is missing for RadioGroup, Switch and ToggleGroup | Cannot be emptied; a 2 px bar; the state exists |
| 5 | ux-spec §6 | Avatars show 1 to 2 initials, but two wide letters do not fit at 20 and 24 px | One initial below 32 px |
| 6 | architecture §8, ux-spec | Dates in "the browser's locale", but the examples are en-GB ("23 Dec 2026") | en-GB in every browser, with the browser's time zone |
| 7 | ux-spec S3 | "GitHub returned 502" needs a status number that the API does not carry | "GitHub returned an error" |
| 8 | API contract | No 429 for `/healthz` and `/readyz`, but the guard can send one. The limits table has no row for them or for `/github/setup` | They count as reads |
| 9 | API contract | `unavailable` (503) and `deletion_id_expired` (422) have no fixed status. A repeated parameter of the callback gives an undeclared 422 | These statuses |
| 10 | messages, NR-018 | No text for a date in the future | "just now" |
| 11 | messages, NR-018 | `time.long` has no text for less than one minute | "0 minutes" |
| 12 | architecture §8 | No limit for `/readyz`, no log level for probes, no limit for a silent database | 2 s, `debug`, 35 s |
| 13 | NR-012 | No size limit for answers, no number of redirects, nothing about names that resolve to private addresses, or about `NODE_TLS_REJECT_UNAUTHORIZED=0`, which turns the check off for the whole process | 10 MiB; 5, only GET and HEAD; nothing; nothing. The last could be refused in `platform/config` |
| 14 | NR-009 | Nothing about clients without a trusted address, IPv6 networks, or a full store | One shared counter; one per /64; at most 5,000 clients per group |
| 15 | NR-023, R-035 | The names of actions and codes are not given; a body over 5 MB has no event type of its own; an unknown result has no value | Own names; `webhook_refusal` with `too_large`; waits for RF-4 |
| 16 | ADR-0002 | The layout of the sealed file, the derivation of the key and the smallest RSA key are not given | `devboard-seal.v1…`, the 32 bytes used directly, 2048 bits. A change makes old files unreadable |
| 17 | architecture §8, NR-007 | `github-setup` requires `APP_URL`, which sealing does not need | Sealing fails without it |
| 18 | constitution §3 | Nothing about `ignore` comments in critical code | They fail |
| 19 | ux-spec | Tabs have a URL each, but it is not said whether they are links | Buttons, so no opening in a new browser tab |

## 8. New wording to review before the release
198 of the 631 texts in `messages/en.json` are new wording without approval. T-016 found them by comparing the catalogue with the design documents and the requirements. `{a,b}` stands for several keys.

| Namespace | Texts | Keys below it |
|---|---|---|
| `accessDenied` | 1 | `bodyWithoutLogin` |
| `appActions` | 2 | `link.{demo,package}` |
| `appDetail` | 49 | `community.{contributions,loadFailed,noContributors,noIssues,noPrs,openPrs,opened,recentIssues,recentPrs,state.closed}`, `config.{invalid,invalidAtLine,invalidLink,invalidStatus,tooLarge}`, `header.{howDerivedIntro,licence,noLicence,overrideHint,rules.{archived,building,idea,maintained,released},topics}`, `journeys.loadFailed`, `packages.{loadFailed,version}`, `releases.{noNotes,notesTooLarge,notesTooSlow,showLess,showLessName,showMoreName}`, `roadmap.{loadFailed,milestoneDue,milestoneNoDue,milestoneProgressName,tooLarge,tooSlow}`, `tabs.label`, `trends.{loadFailed,summaryFull,tableCaption,viewAs}`, `workflow.{loadFailed,status.{blocked,completed,in_progress}}` |
| `attention` | 5 | `nothing`, `reason.issue`, `rules.{issue_waiting,issue_waiting_over_48_hours,release_overdue}` |
| `common` | 1 | `notifications` |
| `errorPage` | 3 | `notFound.body`, `reference`, `unexpected.body` |
| `inbox` | 8 | `filters.{appsSelected,noApps,openWithCount,showResults}`, `loadMore`, `toast.{dismissFailed,restoreFailed,restored}` |
| `onboarding` | 18 | `connect.{statusFailed,whyIntro,whyPermissions.{contents,issues,metadata,pull_requests}}`, `import.{itemImported,recent,starting,statusFailed}`, `scope.{excludedArchived,excludedPurged,includeArchivedHelp,includeForksHelp,nothingToImport,previewFailed,startFailed}`, `stepper` |
| `overview` | 11 | `caption.{activity,name,release}`, `noMatch.{attention,filters,query,status}`, `row.{noCommits,syncFailedName}`, `toolbar.{sort,view}` |
| `palette` | 1 | `loading` |
| `problem` | 18 | `confirmation_mismatch`, `csrf_rejected`, `deletion_id_expired`, `internal_error`, `invalid_signature`, `malformed_json`, `no_visible_apps`, `not_connected`, `not_found`, `payload_too_large`, `rate_limited`, `result_unknown`, `rolled_back`, `unauthenticated`, `unavailable`, `unsupported_media_type`, `validation_failed`, `wrong_host` |
| `prose` | 1 | `imageWithoutAlt` |
| `responseTime` | 8 | `answered`, `chartSummary`, `chartValue`, `loadFailed`, `met`, `notMet`, `period`, `viewAs` |
| `settings` | 37 | `account.{connectionFailed,description,notInstalledHelp,scopeAll,scopeSelected,signOutFailed,signedInAs,status.{checking,connected,excess_permissions,not_installed,suspended},suspendedHelp}`, `appearance.{density,description}`, `apps.{description,loadFailed,nextPage,noMatch,page,pagination,previousPage,purgeNamed,readmitFailed,readmitNamed,readmitStarted}`, `danger.help`, `deleteDialog.{body,confirmation,items.{apps,sessions,settings,tokens},title}`, `loadFailed`, `sync.{description,webhooksFailed}` |
| `shell` | 5 | `changeTheme`, `closeNavigation`, `collapseNavigation`, `expandNavigation`, `showMoreBreadcrumbs` |
| `shortcuts` | 8 | `actions.{focusNotifications,focusSearch,goToInbox,goToSettings,openPalette,refreshApp,showShortcuts,toggleNavigation}` |
| `signIn` | 1 | `description` |
| `sync` | 12 | `excessPermissions`, `never`, `pausedForRateLimit`, `reason.{connection_error,github_error,internal_error,invalid_response,rate_limited,timeout,worker_stopped}`, `toast.{appFailed,refreshNotStarted}` |
| `syncCenter` | 5 | `description`, `filters`, `noMatch`, `showAll`, `showReason` |
| `time` | 4 | `justNow`, `old.{days,hours,weeks}` |

**Texts that depend on open decisions:**

| Decision | Keys |
|---|---|
| IF-1 | `sync.excessPermissions`, `settings.account.status.excess_permissions` |
| IF-7 | `errorPage.reference`, which does not promise that the reference is in the log |
| RF-1 | `sync.githubUnavailable`, `sync.reason.github_unavailable`, `sync.pausedForRateLimit` |
| RF-3 | `sync.reason.worker_stopped`, without a number of seconds |
| RF-4 | The texts of deletion and purge name no limit of 30 seconds |
| A-SP6, A-UX10, A-UX11 | Assumptions behind texts of R-009 and R-040 and of the design, not confirmed |
