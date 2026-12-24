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
| T-022 | NR-020, NR-024, NR-014 | done, **production waits for T-152** | open, nothing pushed | Without the files the suite failed. Against weakened settings `10 failed`, then `9 failed`, then `1 failed`. Three tests were red only through the missing files, and the rule for a missing digest was never seen red | `pnpm test:system` 22 passed; `pnpm check` (2329 passed) and `build` exit 0. A dummy secret was in no layer of the image. A production start stops at `migrate`, because the addresses have no TLS yet. Not tried: ports 80 and 443, a public certificate, `no-proxy.yaml` as a running stack. Commits 747191b, 0710169 |
| T-025 | NR-016, NR-017, NR-013 | done | open, nothing pushed | Tables in Drizzle, empty migration: `44 failed \| 3 passed (47)`. One of the three was never seen failing, one compares types only | `47 passed`; `db:check` 41, integration 115, `pnpm check` (2329 passed) and `build` exit 0. **The first `db:check` was red (40 of 41):** a test of T-018 expected no tables; fixed in 5525ee1. Commits b7d8334, 99c5d3c, 5525ee1, 2317e36 |
| T-026 | NR-016, NR-017, NR-013 | done | open, nothing pushed | `20 failed \| 1 passed (21)`; the one compares types only. IDs from GitHub in the planner samples: `2 failed` | `21 passed`; `db:check` 41, integration 195, `pnpm check` (2750 passed) and `build` exit 0. Two runs of `db:check` failed first, because Docker needed over 280 s. Commits 150cf7c, bb36816, 2317e36 |
| T-028 | NR-008, R-038, NR-023 | done | open, nothing pushed | Unit `34 failed \| 20 passed`, integration `31 failed \| 27 passed`. The route inventory had no real RED: about 60 examples that must fail prove it | `sessions` 39 and `csrf` 19 passed; `pnpm check` (2483 passed) and `build` exit 0; critical files 100%. 16 planted faults, one found only after a test was made stricter. The author could not run the whole integration suite, the coordinator did. Merged as one squashed commit, dc18b14; the review changed it later, see below |
| T-031 | NR-016, R-039 | done | open, nothing pushed | `25 failed \| 7 passed (32)`; two of the seven were never seen failing. The inventory test found both unlocked writes in `sessions.ts`. The four races with sessions were never seen failing | `instance-lock` 34 and `lock-inventory` 48 passed; `pnpm check` (2859 passed), integration 233, `db:check` 41, `build` exit 0; module 100%. Commits acb5eaf, ca57ae7 |
| T-036 | R-036, R-011, R-015, NR-010, NR-025 | done | open, nothing pushed | Against empty stubs `81 failed \| 29 passed (110)`; the axe tests were never seen red. Lint rule for marked HTML `8 failed \| 85 passed (93)` | `110 passed` and `93 passed`; 100% lines and branches; `pnpm check` (2596 passed) and `build` exit 0. Chromium 161, both themes, 320 and 1280 px: axe with contrast 0. Commits a6476a4, 04f5a95 |
| T-050 | NR-010 | done, **security review running** | open, nothing pushed | Against stubs `111 failed \| 46 passed (157)`. `allow-list.test.ts` and `build.test.ts` were never seen red | `210 passed`; 100% lines and branches; `pnpm check` (3021 passed) and `build` exit 0. Chromium 161: the 8 XSS files ran and loaded nothing. Not tried in the image or with the real `Prose`. Commit fb62282 |
| T-145 | NR-001, NR-025 | done | open, nothing pushed | Modules missing: `4 failed (4)` files, a weak RED. Then `3 failed \| 85 passed (88)` and `1 failed \| 88 passed (89)`. 17 behaviours broken on purpose: 15 found at once, one after a new test, one after the fault was corrected | `90 passed` with the dialog tests; `pnpm check` (2207 passed) and `build` exit 0. Chromium 161: axe 0 violations in the palette and the toasts; menu and tooltip report `region`. Commits 2b6461a, fdaceff |
| T-146 | NR-001, NR-025 | done | open, nothing pushed | Against stubs `55 failed \| 3 passed (58)`; the 3 were shown to fail by planted faults later. Three late tests have no RED | `61 passed`; 100% lines, 97.77% branches; `pnpm check` (2657 passed) and `build` exit 0. Chromium at five widths, both themes: axe 0. Contrast of chart text judged by eye. Commit 6aa6e37 |
| T-148 | NR-013 | done | open, nothing pushed | Spike, a document only. Control: raw `boss.work()` stored the error text in 4 rows | With a trial `defineJob()` the text was in no table; `pnpm check` (2811 passed). `docs/spikes/pg-boss.md`. Commit ed4ed0e |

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

**First security review of the route kit (715f5b0, T-014):** one high, three medium and several low findings. All are fixed. The note on slow bodies was settled with the second review.

| Severity | Finding | Fix |
|---|---|---|
| High | A body in tiny parts used far more memory than its limit | One bounded buffer. 5 MiB in 1-byte parts added 1,447 MB before and 79 MB after, measured once by hand (3df9930) |
| Medium | A route with an unknown `access` was not refused | It throws at load, and the owner check runs for all but `public` and `signature` (0865853) |
| Medium | A signature check that returned `false` could pass | Only `true` passes (0865853) |
| Medium | Refused webhooks were not recorded in one place | The kit records `webhook_refusal` once per refusal (0865853) |
| Low | Long field names in errors; unchecked problem answers in the client; handlers that return no usable answer; `app/` could import the catalogue | ede25b1, fa60723, 0865853, 56bb8c8 |

The reviewer did not run a real Next.js server or Caddy.

**Flaky test, fixed (32c8434):** `console-guard.test.ts` waited one second for the address of a new server. On the loaded machine it failed in the coordinator's run on 7b22558 (`no address yet`) and passed a few minutes later. `platform/http/outbound.test.ts:447` still waits one second, for a timer inside its own process.

**Security review of 8b25ab9 and the health routes at 7b22558 (the second):** no critical or high finding, one medium and seven low ones. Six low findings and the medium one are fixed. The report of the fixes numbers them in another way and says "all 8"; finding 8 of the review is open.

| Severity | Finding | Result |
|---|---|---|
| Medium | Webhook bodies that stall had no deadline and no limit (no webhook route exists yet) | Fixed: 10 s for every body, 8 webhook reads at once, the oldest gives way (c8c8f58). **Has no effect once `proxy.ts` exists, unless IF-5b is accepted** |
| Low 2 | Probes shared the counter of all reads | A counter of their own (2c4bfe2) |
| Low 3, 4 | `failureResponse` could lose the error or answer 2xx after a failure | The `internal_error` problem, and the error is logged once (36ec496) |
| Low 5, 6 | `blob:` addresses passed; the host of a network error was not tested | d27dff2 |
| Low 7 | `web` could ask for the configuration of `github-setup`, with the key | Lint rule 9ed704a (table above) |
| Low 8 | An IPv6 flood can fill the limiter and lock out new clients | **Open:** decision DG-4 |

Fixed as well: `NODE_TLS_REJECT_UNAUTHORIZED=0` stops the start (b38f8ed), and `seal-key` leaves no partial file (596195a). RED: `15 failed \| 139 passed` for the bodies, `22 failed \| 594 passed` for low 2 to 5 and TLS, `3 failed \| 50 passed` for the seal; low 6 only by a planted fault. GREEN: 154, 616 and 53 passed. On a real `next start`, 60 stalled bodies of 4.9 MB were all closed after 10.7 s, at 269 MB at most.

**Security review of dc18b14 (T-028, the third):** no critical finding, one high, two medium, four low. All are fixed. No independent review of the fixes has been run.

| Severity | Finding | Fix |
|---|---|---|
| High | Sessions of a previous owner counted again once a new owner signed in | The sign-in of another account deletes all sessions first (0907332). RED `5 failed \| 46 passed` |
| Medium | The route inventory accepted pages that show data, or run code, before the check | 5ed95cb. RED `52 failed`, with the low findings on the inventory |
| Medium | Pages had no rate limit: 1,000 requests gave 1,000 database queries | 300 a minute, with a counter of their own (ad555fd). RED `1 failed` twice |
| Low 1 | The root layout and the error views were hardly checked; `..` behind `@/` passed lint | 5ed95cb, 316f601 |
| Low 2 | Seven changes of the code that no test noticed | Tests only: fbc3f45, 5ed95cb. No natural RED; planted faults now fail |
| Low 3 | The name of a cookie could follow a non-breaking space | 842b0f4. RED `6 failed` |
| Low 4 | `proxy.ts`, `public/` and some folders were not in the inventory | 5ed95cb |

In the same series: 20753d9 ignores `.vitest/`, and 4e6ef13 takes the unused exception for raw HTML from the chart. GREEN: `sessions` and `csrf` 70, inventory 163 passed. `ad555fd` alone does not pass typecheck and lint; the next commit brings the missing helper. Open: many addresses at once (DG-4); `TRUSTED_PROXY_HOPS=0`, where a flood does lock the owner out; public pages are not checked for metadata or data access; the lint rule for `..` does not see `import()`.

**Security review of T-050: still running.** There is no result yet.

**Other fixes in this period:**

| Commit | Task | Change | RED | GREEN |
|---|---|---|---|---|
| 604ee20 | T-144 | The focus goes to a wrong field only once its error is linked. The fault had shown as one failed run of `form.test.tsx` | `1 failed \| 28 passed (29)`; in Chromium 7 of 200 submits too early, 115 of 200 with a slowed CPU | 29 passed; 0 of 800 |
| 2317e36 | T-025 | No planner samples of IDs from GitHub. **`0002_core` changed, so a local database made before must be created again** | `2 failed` | Integration 195 |
| 52c9f3d | T-001 | Unit and component tests have 20 s instead of 5 s. Two tests relied on the 5 s and now check their own limit | The three failures at 5188e65, see section 2 | 3145 passed |

**A mistake outside the worktree:** while fixing the second review, an agent edited six files in the main checkout (`define-route`, `body` and `problem` with their tests) and built there twice, because its tool runs in the main checkout. The coordinator restored the files. Nothing was committed. The RED run and the first server trial of the webhook limit come from there; the GREEN run was repeated in the worktree. The brief for implementers now warns about the tool.

T-029, T-037 and T-152 are in work and get their rows later. All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State of 23a7cda, run locally on Node 24.24.0 with pnpm 10.34.5. "At 5bb9915" means the same files: git shows no difference to 23a7cda. Those runs are by the author of the last fixes; the others are by the coordinator.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format, lint, typecheck, tokens, unit, component | `pnpm check` | pass | `Test Files 118 passed (118)`, `Tests 3145 passed (3145)` |
| Coverage, with integration | `pnpm test:coverage` | pass at 5bb9915, **second run** | `Tests 3396 passed (3396)`, 251 of them integration. Lines 98.92% (4,490 of 4,539), branches 94.48% (2,757 of 2,918). In the first run 9 integration files failed, because Docker needed over 280 s |
| Changed branches | `pnpm coverage:branches` | pass at 5bb9915 | 94.48%, minimum 80% |
| Critical code | `pnpm coverage:critical` | pass at 5bb9915 | 41 files, every line and branch. The other listed paths have no file yet |
| Build | `pnpm build` | pass | No warning. Bundle sizes are not measured: `pnpm size` needs the limits of T-024 |
| Migrations | `pnpm db:check` | pass at 5188e65 | `Tests 41 passed (41)`. Not repeated; no migration has changed since |
| Whole stack | `pnpm test:system` | pass at 5188e65 | `Tests 22 passed (22)`. Not repeated; the image and Compose files have not changed since, but `web` has |
| Tokens, API contract | `tokens:check`, `api:lint`, `api:types:check` | pass at 5188e65 | `FAILURES: 0`; 5 known warnings |
| Dependency audit | `pnpm audit --audit-level high` | pass at 5188e65 | 1 moderate advisory (section 6) |
| Leftover stubs, M0 | `pnpm stubs:check M0` | pass | Exit 0, with the ten new `done` marks. M0 itself has not ended |
| Leftover stubs, M1 | `pnpm stubs:check M1` | **exit 1, as expected** | M1 has not ended: ten slots of T-034 do not exist, and `record-event.ts` waits for T-113. The two guards of T-028 are no longer named |
| Specification | `orchestrator.py check specification`, `orchestrator.py validate` | pass | Exit 0 |
| Accessibility (axe) | part of `pnpm check` | pass | In jsdom, without contrast and landmark regions |
| Secret scan | gitleaks | pass in T-003, not repeated | Exit 0 at 79c8f6c. Not run on the later commits; the CI job has not run yet |
| E2E | `pnpm test:e2e` | not run | No test yet (T-023, T-122 to T-124, T-142) |

**Runs of the coordinator on merged code:**

| Commit | `check` | `test:coverage` | `test:integration` | `db:check` | Other |
|---|---|---|---|---|---|
| 715f5b0 | 1399 | 1442 | 43 | 37 | Branches 92.65%, 16 critical files |
| 2bf1a34 | 1497 | 1551 | 54 | 41 | |
| Each later merge up to 3f0dbb0 | pass, 2204 at 3f0dbb0 | not run | not run | not run | `build` without warnings |
| 7b22558 | 2329 | 2397 | **67 of 68**, the flaky test above | 41 | Branches 93.79%, 25 critical files, `build` without warnings, `audit` without high findings |
| 437ec6f | 2329 | 2444 | 115 | 41 | Branches 93.79%, 25 critical files |
| 7644680 | 2432 | 2547 | 115 | 41 | Branches 93.80%, 25 critical files |
| 5cc8864 | 2474 | 2589 | 115 | 41 | Branches 93.83%, 25 critical files |
| dc18b14 | 2750 | 2923 | 173 | 41 | Branches 94.08%, 31 critical files |
| 405b3c5 | 2811 | 3006 | 195 | 41 | Branches 94.26%, 31 critical files |
| 5188e65 | 3069 | **3 of 3302 failed** | 233 | 41 | `test:system` 22. `coverage:branches` and `coverage:critical` failed as well, because a failed run writes no coverage |
| 23a7cda | 3145 | not run, see 5bb9915 above | not run | not run | `build` without warnings |

**The three failures at 5188e65** each passed the limit of 5 s on a loaded machine: "filters 200 apps" (5182 ms), "the sheet closes on Esc…" (5318 ms) and "the limit is 1 MB of UTF-8…" (5043 ms). Alone they take 0.4 to 0.9 s. The limit is now 20 s (52c9f3d). The third can still fail, because the product itself gives up on a Markdown file after 5 s.

**Not run:**
- Every CI job on GitHub, and `coverage:diff` on this branch (`diff-cover` is not installed here).
- WebKit, a screen reader and a touch device. The components were tried by hand in Chromium, some also in Firefox, mostly with a fallback font instead of Inter. No committed test repeats this (T-023).
- The comparison of the fake GitHub with the real services (T-136).
- `test:a11y`, `test:sim`, `test:visual`, `test:lighthouse`, `test:load`, `db:after-restore`, `github:register`: their files come with later tasks.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001, T-003, T-021 and T-151 have built the first part. "Pull request checks" still needs a run on GitHub, T-140, T-138 and the E2E tasks |
| NR-020 | partly | Wrong settings stop each process, and the test stack starts. **A production start does not work before T-152** |
| NR-024 | partly | Refused addresses, checked TLS, the rights of the runtime role and "No open port" are tested. TLS of the stack (T-152, T-141) and `worker` (T-038) are open |
| NR-008 | partly | Sessions, their limits, the owner check, the CSRF check and the route inventory are tested. Sign-in (T-029) and sign-out (T-112, T-155) are open |
| NR-009 | partly | Body limits, strict input, the rate limits of routes and pages, and one trusted proxy are tested. `proxy.ts` (T-011) is open |
| NR-010 | partly | The pipeline passes "XSS fixture set" and "Images" for Markdown, and "Limits" without the YAML case. "A new pipeline version" (T-051) is open |
| NR-014, NR-023, NR-017 | partly | The logger, the console guard, the recorder of the eight security events, and the migrations with up, down, up are tested. The log test over all containers (T-120) and the schemas of later tasks are open |
| NR-013, NR-016 | partly | Tables, deletion by foreign keys, planner samples and the order of locks are tested. The jobs, the purge and the deletion itself are open |
| R-039 | partly | "Nothing writes data back" is proven for the lock, a heartbeat, a sign-in and the last use of a session. Each other writer proves its own case |
| R-036 | partly | The freshness indicator is tested as a component. The screens are open |
| NR-011 | open | The spike shows that the design works; T-011 builds it |
| NR-012 | partly | The outbound wrapper meets its table, "Redirects" and "Slow and hanging services". No caller uses it yet |
| NR-007 | partly | Sealing and opening the App key are tested on functions. The process test (T-038) is open |
| NR-018 | partly | The catalogue, dates and ages are tested. The screens are open |
| NR-015 | partly | `/healthz` and `/readyz` are tested, also through the proxy of the test stack. The error pages (T-108) are open |
| NR-001, NR-025 | partly | The 32 files in `components/ui/` and the shared compositions of T-036 have state tests in both themes. The browser tests (T-023) and the screens are open |
| All other requirements | open | No task that proves them is done |

## 4. Design system conformance
- Hardcoded visual values found: none in a manual look at the two files under `app/`. Since T-002, lint checks TypeScript files. It does not check CSS files.
- Components built: Button, Badge, Input, Label (T-006); Select, RadioGroup, Switch, Toggle, ToggleGroup (T-007); Dialog, AlertDialog, Sheet, Popover (T-008); Table, Card, Alert, Breadcrumb (T-009); Kbd, Separator, Skeleton, Avatar (T-143); Form, Tabs, Collapsible, Progress (T-144); DropdownMenu, Tooltip, Command, Sonner (T-145); Sidebar, ScrollArea, Chart (T-146); `DateTimeText`, `RelativeTime` (T-017); `EmptyState`, `FreshnessIndicator`, `StatusBadge`, `NeedsAttentionBadge`, `FirstTimeBadge`, `Prose` (T-036).
- Additions that the design system does not list: `icon-xs` and `icon-lg` of Button, `SearchInput`, `DialogBody`, `SheetBody`, `AlertDialogBody`, `RelativeTime`, and the icons for "Not synced yet", "Sync status unavailable" and the toasts. See section 7.
- Differences from the standards in T-036: `FreshnessIndicator` replaces the `data-slot` of `Badge` and recolours it through classes; four properties are booleans, as the approved design asks. 200% text and text spacing are not tested.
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
| T-022 | Extra files `ops/compose/no-proxy.yaml`, `tests/system/support/`. Without the proxy, `COMPOSE_FILE` must name that file too | Compose cannot open a port only when the proxy is off (F-14) | open |
| T-025, T-026 | More columns in `apps`; own primary keys and value lists where §6 names none; the runtime role gets fewer rights on some tables; the schema of pg-boss is in our migration | The documents are silent (A-25, and section 7) | open |
| T-028 | `415` only on routes with a body; a session needs the profile of `OWNER_GITHUB_ID`; `Max-Age` of 30 days; two extra support files for tests | B-3, B-4 | open |
| T-031 | A sign-in that waits for the deletion of all data keeps its new session | R-039 and ADR-0007 say so; the coordinator had first asked for the opposite | open |
| T-031 | `LockedTransaction` names the lock mode; changes in `sessions.ts` and two tests of T-028 | A session without the lock must not compile | Coordinator |
| T-036 | `SanitisedHtml` is in `lib/`, and lint allows marking HTML only in `platform/markdown/` and `documents.ts` | T-050 and T-051 may not import from `components/` | Coordinator |
| T-036 | A running import shows its text also with `iconOnly`; code and tables wrap instead of scrolling | ux-spec S1; no scrolling box needs the keyboard (DG-5) | open |
| T-050 | The memory of the parse is watched from outside and capped at 512 MB. **This is no guarantee** | Node ends the whole process when one large list reaches its own cap (F-23) | open |
| T-145 | Own countdown and focus return for toasts; `DismissableLayer.Branch` from `radix-ui/internal`, which Radix does not promise to keep; no submenus | Sonner and cmdk did not meet the design | open |
| T-146 | The sidebar stores nothing and has only the parts of the design; the picture of a chart is a Tab stop | F-18; the design asks for the tooltip on focus | open |
| Security fixes | Changes in files of T-010, T-014, T-015, T-032, T-041 and in tests of T-015 and T-002 | Findings of the reviews | Coordinator, who gave the task |
| Size of commits | Most task commits are over the 400-line target of git-workflow.md, largely through tests | One commit per task | open |
| Standards | The authors of T-007 (all), T-009 and T-143 (security, api-design) did not open these standards | Said by the authors | open |

**Working decisions of the coordinator.** They let the work go on. **None is an approval by the user**, and each can still be turned:

| Decision | Built in | Row of a proposal |
|---|---|---|
| When the database is down, the owner check answers `500`, not `401` | dc18b14 | B-1 |
| The last use of a session is saved at most once an hour | dc18b14 | B-2 |
| A page above the limit of requests answers `500`, because a page of Next.js cannot answer `429` | ad555fd | F-22 leaves this open |
| `worker` waits at most 5 s for the lock on `instance_state`, like `web` | acb5eaf | F-11 |
| The sign-in callback checks its own query, through the option `rawQuery` of the route kit | 84314d1, on the branch of T-029, **not merged** | C-2 names the problem, not this option |
| Unit and component tests have 20 s | 52c9f3d | None needed |

## 6. Known issues & risks
**Files without coverage.** `worker/main.ts` has no executable line yet; T-038 fills and tests it. `tools/eslint-rules/{boundaries,index}.mjs` and `instrumentation.ts` run in child processes in some tests, which coverage does not see. The entry blocks of the coverage and stub tools run in child processes too.

**Advisory, moderate:** GHSA-67mh-4wv8-2f99 in esbuild 0.18.20, through `drizzle-kit` > `@esbuild-kit/esm-loader` > `@esbuild-kit/core-utils`. It concerns esbuild's development server. `drizzle-kit` is a development dependency. No fix was applied.

**Install scripts are off.** No package may run one. Six have a script and are kept off by name in `pnpm-workspace.yaml`: `@parcel/watcher`, `@swc/core`, `cpu-features`, `esbuild`, `protobufjs`, `ssh2`. Only the script of `protobufjs` was read; for the others the evidence is that the checks above work without them. The install fails when another package brings a script.

**Licences for the user to look at.** Facts only; no judgement was made. Both packages are installed by `pnpm install --prod`. T-022 found the first one in the image (18 MB). Nothing has been published.

| Package | Licence | Pulled in by | In a production install |
|---|---|---|---|
| `@img/sharp-libvips-linux-x64` 1.3.5 | LGPL-3.0-or-later | `next` > `sharp` (an optional dependency of Next.js, for image optimisation) > `@img/sharp-linux-x64` | Yes, 19 MB of prebuilt binaries. On another platform or C library the matching sibling package is installed instead |
| `caniuse-lite` 1.0.30001835 | CC-BY-4.0 | `next` directly, and `next` > `styled-jsx` > `@babel/core` > `browserslist` | Yes, browser support data |

**Known limits of the merged code:**
- **Until T-152, a production start stops at `migrate`,** because the code asks for checked TLS to PostgreSQL.
- As soon as `proxy.ts` exists (T-011), Next.js holds every body before the limits of the kit apply. Only IF-5b prevents this.
- One Markdown file can in theory end the whole worker, and then again at each start, so that all syncs stop (F-23). No real Markdown did it in about 270 runs. Files well below 1 MB can reach the 5 s: 250 KB took up to 4.7 s on the loaded machine.
- No service has a limit for memory or processes (F-17).
- The worker container restarts again and again until T-038, because its empty entry ends with 0.
- The image holds the keys that Next.js writes for its preview mode at each build. The author of T-022 knows this from Next.js and did not look at the files (T-138).
- A page with the sidebar loads 246 KB of its 300 KB before any content.
- Alt+T does not reach the toasts while a dialog is open.
- Ten silent database connections can block the pool for up to 35 s.
- Every refused request writes one line, so a flood of requests also floods the log.
- With `TRUSTED_PROXY_HOPS=0`, one client can use up the reads and the sign-ins of all. The health checks have a counter of their own, which anybody can use up by calling them.
- pnpm prints its command line. A private key given as an argument is refused, but it is already on the screen.
- At 400% zoom an AlertDialog opens scrolled to Cancel, so its title can be out of view. Two stacked dialogs are not tested.
- A wrong key and a changed sealed file give the same message, because AES-GCM cannot tell them apart.

**Script contracts for later tasks.** `package.json` is closed, so these file names and arguments are fixed:

| Task | Contract |
|---|---|
| T-023 | `test:visual` is plain `playwright test --project=visual`; the pinned container comes from the Playwright config or from CI |
| T-024 | `pnpm test:load` runs `node tests/load/support/run.mjs`. That file starts k6 in its container for each load file and skips `fixture.ts` |

**Notes for later tasks**, from the finished tasks. IF-1 to IF-8 are items of `openspec/changes/implementation-findings-m0/proposal.md`, and the other letters are rows of `document-gaps-m0`. The user has decided none of them:

| Task | Note |
|---|---|
| Every task that creates or replaces a stub | Mark a stub with `@stub T-xxx`, the task that replaces it. That task removes the mark |
| Every task with critical code | `tools/coverage/critical-paths.json` lists it by path. If you create a file elsewhere, change the list. Stubs at these paths need 100% too, and an `ignore` comment for coverage fails |
| Every task with a route | Only `export const GET = defineRoute({ … })`, or the route inventory fails. Use `z.strictObject()` or `z.looseObject()`; `z.object()` throws at load. `serverTime` comes from the database, never from `new Date()`. A new path of the contract needs a group in `ROUTE_GROUPS` (`rate-limit.ts`). The kit does not refuse U+0000 in free text, which PostgreSQL rejects. Route tests with the real guards take their settings from `tests/integration/support/web.ts`, with another client address per test |
| Every task that writes | Every insert, and every update or delete without `.where(…)`, goes through `writeWithLock()` of `platform/db/instance-lock.ts`, or the inventory test fails. Order: lock, apps by ID, runs and items, people by ID, other children, jobs last. Never call GitHub inside. Prove both orders with `deletionFirst` and `writerFirst` (`tests/support/deletion-race.ts`), because the inventory does not see a wrong mode or order. An error after the callback has ended comes from the commit: the result is unknown |
| Every page of the owner | Start the page, each layout and `generateMetadata()` with `await requireOwnerPage()`, imported under its own name. A layout alone protects nothing. `metadata` and `viewport` hold only fixed values. With a `loading.tsx` above it, a redirect and an outage answer 200 |
| Every task with a security event | Use `recordSecurityEvent` from `platform/logging/security-events` with the ID of `requestIdFrom()`; any other text becomes `unknown`. Record `success` only after the commit |
| Every task with a migration (T-114, T-156) | Add its name to `platform/db/migration-names.ts`; use `tests/integration/support/schema.ts`. A new `bigint` column fails a test until somebody decides whether it holds an ID from GitHub (statistics 0). For the approved plain `DESC` write `.desc().nullsFirst()` |
| Every UI task | Server components call `useTranslations()`. Client components need `<ClientMessages namespaces={[…]}>` above them; an inner one replaces the outer one. A `Button` with `loading` or `aria-disabled` cannot be rendered directly by a server component. Submit buttons need `type="submit"`. A menu trigger needs `disabled`, because `loading` blocks only clicks. Import `toast` from `@/components/ui/sonner`, never from `sonner`; no lint rule checks it. Put each control and its `Label` in a box of their own, or a disabled control dims its neighbour's label |
| Every page | It needs a `main` with `tabindex="-1"`, the last place to which an overlay returns the focus |
| Every form | `mode: "onTouched"` and `noValidate`; label, description, control, message in this order. `id` and `aria-*` go on `SelectTrigger`, `RadioGroup` or `Switch`. A `RadioGroup` needs `aria-labelledby`; check its focus after a failed submit |
| Component tests | `renderInTheme` and `focusOverrides` are in `tests/helpers/theme.tsx`. `TabsList` needs a stub of `IntersectionObserver`, as in `tabs.test.tsx`. Radix adds a hidden `select` to forms, so `getByRole("combobox", { hidden: true })` finds two. In RadioGroup tests hold the arrow key: `press(key, { delay: 30 })` |
| Users of `callApi` | `ApiError` means that the server answered with a problem, `NoAnswerError` that the result is unknown. The limit is 15 s; T-109 passes `timeoutMs: 45_000` (R-040) |
| Users of Alert, Card, Avatar, Skeleton | `Alert variant="destructive"` requires `announce`. `CardTitle` requires `headingLevel`. An Avatar alone needs `aria-label`, and the caller adds `?s=` for twice the size. A Skeleton `block` needs a height, and its region `aria-busy="true"` |
| T-011 | **Waits for the decision on IF-5 and IF-8.** Needs `images: { unoptimized: true }` and `skipTrailingSlashRedirect: true` in `next.config.ts`, a deviation from its file list. Never set `i18n` there. **`proxy.ts` must not see the webhook, and other bodies need 128 KB, as IF-5b describes.** The older notes "no `matcher`" and "`proxyClientMaxBodySize` above 5 MB" are wrong with IF-5b. Next.js answers `//x`, full URLs and `TRACE` before `proxy.ts`; the `TRACE` test expects a status of 400 or higher (it is 500). The E2E test must load a page and the not-found page in a browser, because a static page is dead without a warning of the build. Exempt `/healthz` and `/readyz` from the `Host` check. New imports of `app/layout.tsx` go into `PUBLIC_SHELLS` of the route inventory (also T-035) |
| T-011, T-035 | Keep `style-src 'self' 'unsafe-inline'` without a nonce. Nothing was blocked in Chromium. A nonce would block the scroll lock of the overlays, and `style` attributes in server HTML |
| T-132, T-133 | Secret files must be readable for user 1000, the two files with database addresses also for 999. The sealed key has mode 0600, so set its owner. The root certificate of Caddy is `/data/caddy/pki/authorities/local/root.crt` in `proxy`. `TRUSTED_PROXY_HOPS` must match the number of proxies; a wrong number shows as early 429s. The operating guide needs `COMPOSE_FILE` without the proxy (F-14) and how to change a database password (F-16) |
| New folders and files at the root | `.dockerignore` lets in only listed names, so add yours there |
| T-023 | Use the class `Stack` of `tests/system/support/stack.ts`; `docker compose port web 4012` gives the control port of the fake GitHub. jsdom cannot prove contrast, sizes and hit areas, the drawn focus, forced colours, reduced motion, scroll lock, sticky headers, 320 px, 400% zoom, toasts over the focus, the focus of a failed form on a slow CPU, or 0 CSP violations. Run Firefox and WebKit too, with Inter loaded. Axe reports `aria-hidden-focus` while a Select is open: read as a false positive, it needs a rule. It cannot measure the contrast of chart text. Hear once with a screen reader that a form error, and a toast that comes back, is read once. `loadScenario({ at })` sets the dates of the data, not the clock; `setClock` far from real time breaks sign-in |
| T-023, T-073 | Keyboard focus in the overview table draws a frame around the row and one around the app name. Check whether that is one too many |
| T-029 | **Do not write `owner_profile`:** `createSession(tx, owner, previousToken?)` does it and ends the sessions of another account. This replaces the first note of T-028. Compare the ID with `OWNER_GITHUB_ID` before, or a stranger ends the owner's sessions. Call it inside `signInWithLock()`, only from `sign-in.ts`. The contract of the callback has no 422 and no 500: every failure goes back to `/sign-in` (C-2). GitHub reports a failed code exchange with status 200 and without `access_token`. Pass the outbound wrapper as `[oauth.customFetch]` with `accept: application/json`; `allowInsecureRequests` only for the fake. A refusal by GitHub is `github_error`; never pass on its text. `/auth/*` is limited only through `defineRoute`. T-113 is not done, so `session_started` is not stored yet |
| T-030 | `/sign-in` must not send people back only because a cookie exists, or an expired one causes a loop. A layout in `app/(public)/` goes into `PUBLIC_SHELLS`. The inventory does not check public pages for data |
| T-034 | Owns the scroll padding of accessibility.md §2 in `app/globals.css`; add `--toast-inset` to it and define `--bottom-bar`. Bars become static at a height of 400 px or less; for the table header target `[data-slot=table-header]` with `!important`. No `scrollbar-gutter: stable` on `html`, or the page shifts by 15 px under a dialog. One `ServerClockProvider` around the app, inside `ClientMessages` with `sync` and `time`. One `<Toaster>`, outside `main` and outside any stacking context. `Breadcrumb` needs `aria-label` |
| T-034 (sidebar) | Put `Sidebar` and `SidebarInset` in a flex row and use `useIsMobile` for `BottomTabBar`. Pass `defaultOpen` and write the cookie in `onOpenChange` (F-18). Tests need a stub of `matchMedia`. Add the owner check to `app/(owner)/page.tsx` and remove it from `WAITING_FOR_CHECK` in the inventory. The sidebar page already loads 246 of 300 KB |
| T-034, T-061, T-104 and other lists with switches | Below 768 px leave 12 to 24 px between switches of different rows, or their 44 px areas overlap |
| T-035, T-108 | The theme script does not run on pages that fail or call `notFound()` before the first byte; a small client component sets the class again (csp-proxy.md §3). `global-error.tsx` replaces the root layout: it needs its own theme handling and its own small way to the text `errorPage.unexpected`, without the whole catalogue |
| T-037 | Read `docs/spikes/pg-boss.md` §8. Own adapter that passes on only codes, own deadline per job, retry limit 0, payloads of IDs, numbers and codes only. Give `db` to `send`, or the job survives a rollback, and call `start()` before the first send. The sending function takes a `LockedTransaction`. Test that no payload can hold an ID from GitHub, because `pgboss.job` keeps samples. A waiting job must be updated in the same transaction, and this needs a test (F-4). Take the pool as a parameter (F-7). `migrate: false`; turn off `persistWarnings`, `persistQueueStats` and `registerInstance`; no partitioned queues |
| T-038 | Call `startLogging("worker")` first, then open the database and the key inside `startStep`: `checkDatabaseAddress("worker")` and `loadAppKey(getConfig("worker"))`, so that a wrong value ends the process with 1. Add the process test of NR-007: unsealed key in production, wrong key, changed file, and `NODE_TLS_REJECT_UNAUTHORIZED=0`. `tsx` does not load `.env`. Exit after 28 s in any case and close `active` jobs. **`compose.yaml` has no `stop_grace_period: 30s` yet, so Docker kills after 10 s (F-6).** Add the health check on port 9464, remove `restart: on-failure` from `compose.test.yaml`, and change the start test, which expects an ended worker. Keep parallel Markdown parses low: each may use over 512 MB |
| T-040 | Call `createQueue()` and `updateQueue()` at every start. Set `burstWhenBatchFull` and `maintenanceIntervalSeconds: 3600`. pg-boss needs longer limits than our pool, which the approved text does not allow yet: **its own 4 connections wait for F-7**. The runtime role cannot remove a queue or a schedule; a migration must |
| T-042, T-058 | **T-042 must not start before IF-1 is decided.** The check of ADR-0002 looks only at the token answer. According to the documentation of GitHub, that shows the requested permissions and not those of the App. `platform/github/` may not import `platform/seal`: take the key as a parameter. Give Octokit `{ request: { fetch: outbound } }`; its `RequestError` holds the address, so log it only through `platform/logging` |
| T-048 to T-053 | The import must keep to the approved 600 requests per minute (ADR-0005). The fake enforces only 900, so it does not notice a faster import. A field that `graphql-schema.ts` lacks is refused; add it there. Decide whether `timeout` counts as a network error for the retry of NR-005 |
| T-049, T-052, T-053 | The place of the sync cursor waits for E-1 (`apps.last_synced_at` minus 10 minutes). Do not use the newest `last_activity_at`. GitHub cannot filter pull requests by date |
| T-051 | Only `documents.ts` may mark HTML as `SanitisedHtml`. `ref` is the commit SHA. Refuse files over 1 MB before the download. The source can hold U+0000, which PostgreSQL refuses. Render one document at a time. Only `worker` may call the pipeline. `renderer_version` is empty while nothing is rendered |
| T-052, T-084 | `releases` has no `renderer_version` and no warning code (E-2). T-026 is merged, so an accepted E-2 needs a new small task before T-052. For release notes `ref` is the tag and `path` is empty |
| T-053 | Call `applyAppSettings(tx, { appId })` right after `storeDocuments` on every stored sync. A gap in the approved plan, see IF-2 |
| T-054 | Record `import_completed` through `usage/record-event` when an import run ends (IF-3). Nothing in the database prevents two active runs, so build a guard. `null` from `send` means that a job already waits |
| T-055 | `failureAt` and `failingGroup` are pure functions, so a simulation needs no server. `partial-outage` fails issue lists from the moment it loads: import first with `portfolio-50` |
| T-058, T-066 | Delete people only after their items and contributor rows, or PostgreSQL refuses. A chain of renames can hit the unique name of an app. Jobs with the internal app ID stay up to about 25 hours after a purge (F-9) |
| T-059 | `/github/setup` without a session has no answer in the contract (E-5) |
| T-066, T-105, T-109 | Set `locked` on the dialog while pending and `loading`, not `disabled`, on the action. Close it on success, and move the focus to the alert on failure. `AlertDialogAction` does not close by itself. After a purge set the focus in `onCloseAutoFocus` |
| T-073 | Use `<Table container={false} lines="two">` with `<TableHeader sticky>`; no ancestor may set `overflow`. `scope="row"` for the app name, `flagged` for the warning bar. Virtualisation is not tested. Replace the literal product name in `app/(owner)/page.tsx` |
| T-077 | Sizes of the menu button: `icon-xs` in tables, `icon-sm` in the header of S3, `icon-lg` in cards and below 768 px |
| T-073, cards | `StatusBadge` and `NeedsAttentionBadge` need the messages `status`, `attention` and `overview`. Use `showReason` on a card. `iconOnly` of `FreshnessIndicator` requires `onOpen`; the caller switches it at 768 px |
| T-078 (S3) | Put the dates on a line of their own: in some time zones a wrapping row changes its height at hydration. `FreshnessIndicator` holds no date, so put `DateTimeText` beside it. Use `showSource` on `StatusBadge` |
| T-078, T-104, inbox tasks | `t()` prints `lastCommit`, `webhooksReceiving`, `time.waitingName` and `time.since` in UTC first. Use `ageText` and `DateTimeText`, or wait for `useIsHydrated()`. Do not use `ageText` for medians: it gives "1 d" for 31 h |
| T-079 | `value` and `onValueChange` on `Tabs` carry the URL. `TabsList` needs an `aria-label`, and `--sticky-extra` set to `--shell-tab-list-height` |
| T-081, T-084 and later panels | `EmptyState` needs a title and a sentence, but seven texts are one text (E-3). `Prose` needs `appDetail` and `common` in a client component. No text exists for the code `failed` of the pipeline (F-25) |
| T-085 | Registry redirects are refused, so normalise PyPI names first. A full npm document may pass the limit of 10 MiB: ask for one version |
| T-088, T-089 | Both must set the retry limit of their queue, because the default becomes 0 (F-5) |
| T-091 and the response time | One entry per day, `null` for a missing day. `status` and `message` carry loading, empty and error. Component tests must mock `clientWidth` and `clientHeight`. A page with charts loads about 388 KB in all |
| T-092, T-094 | Sort by `coalesce(ready_at, opened_at), id` with exactly the condition of the index `activity_items_waiting` |
| T-099 | Call `useServerClock().observe(…)` for every answer, on mount, every 60 s and when the tab becomes visible |
| T-101 | "1 min 20 s" comes from `time.short.minutesAndSeconds`, not from `ageText` |
| T-102 | Give `defineRoute` the options `signatureHeader`, `isConfigured` and `verifySignature`, which returns a boolean. The kit records the refusals; do not record them again. Declare 400 and 429 for a slow body and for a read that gives way. Use `rawBody` itself, not `rawBody.buffer`. Repeat the trial with 60 stalled bodies on the real route. `webhook_deliveries` has no index on `received_at` (also T-114) |
| T-104 (theme, budget) | One column of theme tiles on narrow screens. `Progress variant="budget"` with `aria-valuetext`; the visible sentence names the 50% cap |
| T-108 | `EmptyState` with `headingLevel={1}`, and the focus on that `h1`. `error.digest === "RATE_LIMITED"` marks a page above the limit. `error`, `not-found` and `global-error` may import only `react`, `next/link`, `next-intl`, `lucide-react` and `@/components`, `@/hooks`, `@/lib`, and not use `fetch`, `process` or `globalThis` |
| T-109 | Use `deleteWithLock(…, { timeLeftMs })`: `SET LOCAL transaction_timeout` alone does not move a running limit (F-12). Delete the job rows until none is left, because one `DELETE` left some in 8 of 300 runs (F-8). The pool ends a connection after 35 s, including the wait for the lock. If RF-4 allows more than 30 s, change `CHECKOUT_TIMEOUT_MS` or use a connection of its own |
| T-110 | Build the limit of 2 waiting reads here, and record `rate_limit_hit` with the group `deletion_status`. The guard does not learn when a request ends. It needs a new read in `instance-lock.ts` that `plan.md` does not allow yet (F-10) |
| T-112, T-155 | T-112: `endSession(db, token)` and `endedSessionCookie(appUrl)`. T-155: `endAllSessions(tx)` inside `deleteWithLock()`. Assert that `Clear-Site-Data` is present, because the contract does not mark it as required. T-155 records one event with the scope `all`, not a second one with `current` |
| T-113 | Put the app ID in the column `app_id`; the database refuses it in `fields` |
| T-114 | Delete raw events in batches by `ctid`. The peak of the budget is a share from 0 to 1. Delete expired sessions; nothing does it yet. pg-boss cleans up its own jobs |
| T-121 | `db/after-restore.ts` is critical code, but its named test is a system test, which `test:coverage` does not run. Lint lets `db/` ask only for the configuration of `migrate`. Bundle the file in the Dockerfile as is done for `migrate`, because the image has no source |
| T-133 | Document sealing, rotation (a new file name each time) and the deletion of the plain key |
| T-134 | `parseAppKey(pem)` and `createSealedAppKey(…)` of `@/platform/seal` keep the PEM off the disk |
| T-136 | Compare what the fake assumes: error codes and texts of GraphQL, permission for milestones, order of equal values, author of a deleted account, star pages, 404 bodies of the registries. A renamed repository is followed; use `redirect: "manual"` to see the 301 |
| T-138 | Add `release.yml` to the workflow test. Look at the preview keys of Next.js in the image |
| T-140 | `stubs:check M<n>` means that M<n> has ended, so run it only then. IF-4 adds eight placeholder files to its list. Both coverage commands need the lcov file of the same job and `fetch-depth: 0`. The runner needs `openssl` |
| Icons, robots, a sitemap, files in `public/` | List them in `PUBLIC_METADATA` or `PUBLIC_FILES` of `tests/support/route-inventory.ts` |
| T-152 | A private authority goes into the address as `sslrootcert`, mounted into `web` and `migrate`; there is no new variable. The certificate must name the host. Set `ssl` in the command of `db` and `hostssl` in `pg_hba.conf`; `addresses.sh` accepts parameters. Caddy already signs `localhost`. The addresses in `tests/system/support/stack.ts` say `sslmode=disable`. **The rules for `421` and `TRACE` in the Caddyfile belong to IF-5a: do not build them before the decision** |
| T-158 | End a pause no earlier than its start, or the database refuses it |
| Worker tasks | A connection held longer than 35 s, such as the lock of the worker, must not come from the shared pool. A write that waits over 5 s for a deletion fails and is repeated as a job |

**For the user:**
- Turn on branch protection with `quality` and `security` as required checks. Only you can do this on GitHub.
- Dependabot opens pull requests that change `package.json`. A new package still needs the decision of ADR-0001.
- The digest that an error page of Next.js shows is not in the log, although architecture §8 promises a reference that can be found (IF-7).
- **Review the wording of 198 new texts before the release.** They are not in any approved document. See section 8.
- Section 7 links the gaps in the approved documents to their proposal.

**Undecided by you.** Nothing below is approved. "Waits" names tasks that cannot start or cannot be finished as planned:

| Item | About | Waits |
|---|---|---|
| IF-1 | Write access of the GitHub App | T-042, T-058 |
| IF-2 | Settings of `.devboard.yml` | T-053, T-080 |
| IF-3 | End of an import | T-054, T-060 |
| IF-4 | Eight placeholder files in a list | None |
| IF-5, IF-8 | Check of the web address, bodies held in memory, files of T-011 | T-011; the Caddy rules in T-152; the stall test in T-102 |
| IF-6 | Theme script in ADR-0006 | None; T-035 builds on it |
| IF-7 | Reference of an error page in the log | That part of T-108 |
| Group A, rows B | 25 and 7 details as they are built | None |
| Rows E | Technical rules for later tasks | T-049, T-052 and T-053 (E-1), T-052 and T-084 (E-2), T-081 (E-3, E-4), T-059 (E-5) |
| Rows F | 26 technical corrections | T-040, only its own connections (F-7); T-110 (F-10); a new task for F-23. The others may start |
| DG-1, DG-4 | Form of dates; separate counters for IPv4 and IPv6 | None. DG-4 before the first release |
| DG-2 | "GitHub returned an error" | None; T-078 and T-101 use the built text |
| DG-3 | Progress of automatic syncs | T-100, T-101; T-054 should know it |
| DG-5 | Wide tables on a phone | None. T-050 is done without it, so a yes needs a new small task |
| RF-1 | Sync while something fails | T-044, T-046, T-047, T-053, T-055, T-150, T-153, T-156, T-157 |
| RF-2 | Days without totals | T-114 |
| RF-3 | Short gaps of the worker | T-039, T-056 |
| RF-4 | Deadline of "Delete all data" | T-109, T-110 |

RF-1 to RF-4 are in `openspec/changes/outage-and-lifecycle-rules/proposal.md`. Tasks that depend on a waiting task wait as well (`specs/tasks.md`).

## 7. Gaps in the approved documents
No approved document has been edited. The gaps, what the code does and the proposed texts are in [`document-gaps-m0`](../../openspec/changes/document-gaps-m0/proposal.md). Everything there is pending.

| Gap of the earlier list here | Row |
|---|---|
| 1 to 5, design system | A-1 to A-8 |
| 6, dates in the browser's locale | DG-1 |
| 7, "GitHub returned 502" | DG-2 |
| 8, 9, statuses and limits of the API | A-16, A-17, C-2 |
| 10, 11, texts of ages | A-14, A-15 |
| 12, 13, times and outbound calls | A-18, A-20, A-21 |
| 14, unknown and many clients | DG-4 |
| 15, security events | A-19, and RF-4 for an unknown result |
| 16 to 18, sealed key, `APP_URL`, `ignore` comments | A-22 to A-24 |
| 19, tabs with a URL | C-3 |

| Found by | Rows |
|---|---|
| T-022 | F-14 to F-17 |
| T-025, T-026 | A-25, DG-3, E-1, E-2, F-13 |
| T-028 | B-1 to B-4, E-5, E-6, C-5 |
| T-031 | F-10 to F-12 |
| T-036 | B-5 to B-7, E-3, E-4, DG-5 |
| T-050 | F-23 to F-26 |
| T-145, T-146 | A-9 to A-13, F-18 to F-21 |
| T-148 | F-1 to F-9 |

**Rows that the code has overtaken.** The proposal has to be corrected here before you decide:
- **E-6** is built in `createSession()` (0907332), not only planned for T-029.
- **F-20:** the lint exception is gone (4e6ef13); only ADR-0006 still names it. The proposed text of IF-6 repeats it.
- **F-22** says that a page counts "in the same counter" as reads. Built is a counter of its own with the same limit, and `500` above it (ad555fd).
- **E-2 and DG-5** name a cheap moment that has passed, because T-026 and T-050 are merged.
- **IF-5b** gives Caddy 10 s for a whole body. T-022 built 60 s, and one size limit of 5.4 MB for all paths.

**Gaps that no proposal covers:**

| Found by | Gap | Built |
|---|---|---|
| T-026 | Architecture §6 names no key for `releases`, `milestones` and `usage_events`, and no values for the state of a package or an item, or for the names of daily numbers | Own choices; `usage_events` has no key |
| T-025 | Nothing says how two active sync runs are prevented | Nothing in the database (T-054) |
| T-050 | Threat T28 lists an external icon for links in repository content. `Prose` adds none | A hidden text such as "(opens GitHub)" |
| T-050 | Nothing says what happens to a relative link that leaves the repository, to task lists, or to heading levels above `h3` | Link dropped; "☑" or "☐" with a hidden word; the highest level becomes `h3` |
| T-146 | "App screen JS < 300 KB" does not say whether parts loaded on demand count | Not measured in CI yet (T-024). With charts, 264 KB at first and about 388 KB in all |
| T-145 | No text for the name of the list of results in the palette | `palette.title` could serve (T-106) |
| Second review | IF-5b names 8 webhook reads at a time, but not which one ends when a ninth comes | The oldest |
| T-029, in work | C-2 says that the callback must not use the query check of the kit, but not how | `rawQuery`, not merged (section 5) |

## 8. New wording to review before the release
198 of the 631 texts in `messages/en.json` are new wording without approval. T-016 found them by comparing the catalogue with the design documents and the requirements. `{a,b}` stands for several keys. A few new words are not in that file, because they are stored in the HTML of Markdown files: "(opens GitHub)", "(opens external site)", "Done:", "To do:", "Footnotes" and "Back to reference 1" (`platform/markdown/`, F-26).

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
