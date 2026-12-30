# Implementation Report — DevBoard (in progress, 114 of 173 tasks done)

Only results that exist are recorded. "Open" means not done yet, "not run" means that the check has no result.

| Field | Value |
|---|---|
| Period | 2026-12-24 → open |
| Commit range | From `ce8eb55` (exclusive) on branch `build/devboard` → open. Commits name their task with `Refs:`. The commit IDs in this report are the local ones. On GitHub they differ, because the address of the author was replaced before the push |
| CI run | Not run. `build/devboard` has been pushed since 2026-12-29, but the workflow of T-003 and T-140 starts only for a pull request and for `main` |

## 1. Task status
| Task | Requirement | Status | PR | RED evidence | GREEN evidence |
|---|---|---|---|---|---|
| T-001 | NR-021 | done | open | `vitest run tests/unit/scaffold.test.ts` with a `package.json` that held only Vitest: `105 failed \| 3 passed (108)`, for example `drizzle-kit: expected undefined to be defined` and `ENOENT … .nvmrc`. Axe helper: `Failed to resolve import "./axe"`. Component setup: `ReferenceError: ResizeObserver is not defined`, `1 failed \| 3 passed (4)` | `scaffold.test.ts`: `108 passed (108)`. Helpers: `4 passed (4)`. `pnpm install --frozen-lockfile`, `pnpm check` (`112 passed (112)`) and `pnpm build` exit 0; the coordinator repeated all three |
| T-002 | NR-018, NR-021, NR-024, NR-025 | done | open | `vitest run --project unit tools/eslint-rules` with empty rules: `113 failed \| 82 passed (195)`, for example `Should have 1 error but had 0` and `expected [] to deeply equal [ 'boundaries/dependencies' ]`. Two tests added later were never seen red. Fix after the merge: `3 failed \| 69 passed (72)` | `pnpm check` (308 passed) and `build` exit 0. Fix: `72 passed (72)`. Commits 58f1fef, 857a447 |
| T-004 | NR-025, R-041 | done | open | Base styles: `ENOENT … app/globals.css`; with a file that held only imports `8 failed \| 1 passed (9)`. The token build had no natural RED, because T-001 already runs the approved build; against a scratch config without the dark feedback roles `2 failed \| 9 passed (11)`. The "invalid token file" cases were never seen red | `21 passed (21)`; `pnpm check` (133 passed), `tokens:build`, `tokens:check` (`FAILURES: 0`) and `build` exit 0. Commits 68897ea, b62d82b |
| T-010 | NR-020, NR-007 | done | open | Against a stub that accepts everything: `142 failed \| 5 passed (147)` | `149 passed (149)`; `platform/config` 100% lines (97/97) and branches (66/66); `pnpm check` (261 passed) and `build` exit 0. Each row of "Wrong configuration" also stopped a real process with exit 1 and without the value. Commit a0c75bd |
| T-013 | NR-021 | done | open | `27 failed \| 15 passed (42)` | `43 passed (43)`; helper 100% lines, 94.36% branches; `pnpm check` (155 passed), `api:lint` (5 known warnings), `api:types:check` (exit 1 on a changed copy) and `build` exit 0. Commit 330ef8e |
| T-003 | NR-021 | done | open | `ci-workflow.test.ts` without the files `31 failed \| 5 passed (36)`; with the unmodified template `10 failed \| 26 passed (36)`. Several rules were red only through the missing file | `36 passed`; actionlint, `pnpm check` (561 passed), `build` and gitleaks exit 0. In a local trial, 79% diff coverage, a fake secret, a vulnerable package and an unpinned action each failed. No run on GitHub. Commit 79c8f6c |
| T-005 | NR-025 | done | open | Base styles 11 failed; `cn` 15 failed; typography failed on the missing `fonts.css`, then each broken behaviour failed its test | `63 passed`; `pnpm check` (579 passed). Chromium and Firefox match design-system.md §3; not run in WebKit. Commit 78fcc46 |
| T-011 | NR-011, NR-009 | done; the real webhook route came with T-102 | open | The commits give no RED run | Part of the full run on 3630337 (section 2). `security-headers.test.ts` 52, `define-route-signature.test.ts` 20. The tests of `host-check.test.ts` run against a production build. The review planted 28 faults and 27 were found; the missed one has a test now. Commits 511aa21, 13dcf82, 0f16b9a, 21e6729, d272396, merged in 3630337 with c20616b from the review |
| T-012 | NR-014, NR-023 | done | open | Against pass-through stubs 116 of 126 unit tests and 5 of 6 integration tests failed | 135 unit and 6 integration tests passed; 100% lines and branches; `next start` exits with 1 on a wrong configuration. Of the standards, the author opened only security.md §8. Commit 886f47d |
| T-018 | NR-017, NR-024 | done | open | Unit `47 failed \| 1 passed (48)`, integration `21 failed \| 15 passed (36)`. Those 15 and three later tests were never seen red | `db:check` 37 passed; `pnpm check` (580 passed); 94.8% lines, 88.0% branches, `address.ts` 100%. A broken `down.sql` and a broken `up.sql` each made `db:check` exit 1. Commit f0d00fa |
| T-020 | R-001, NR-021 | done | open | `103 failed \| 1 passed (104)` | `104 passed`; `pnpm check` (629 passed); 98.66% lines, 93.55% branches. 17 answers are valid against the OpenAPI description of GitHub. Not compared with the real GitHub (T-136). Commit 5bd7a85 |
| T-139 | NR-021 | done | open | `3 failed (3)` files, then `51 failed \| 16 passed (67)`. The 16 and one later test were never seen red | `68 passed`; `pnpm check` (593 passed); `features/` and `platform/metrics` 100%, `check.mjs` 94.33% lines and 88.88% branches. Commit 782be84 |
| T-147 | NR-011 | done | open | Spike, a document only | Chrome 159: 0 violations on 10 page cases, and 16 with a static layout as control; `pnpm check` (525 passed). `docs/spikes/csp-proxy.md`. Commit 7861374 |
| T-006 | NR-001, NR-025 | done | open | Against bare elements `25 failed \| 17 passed (42)`; the 17 were never seen red | `42 passed`; `components/ui` files 100% lines and branches; `pnpm check` (1539 passed) and `build` exit 0. Checked by hand in Chromium, both themes. Commit 6a6b1c8 |
| T-007 | NR-001, NR-025 | done | open | Against the unmodified shadcn source `34 failed \| 51 passed (85)`; 6 of the 34 were mistakes in the tests. The 51 were red only through the missing files | `85 passed`; 100% lines and branches; `pnpm check` (1822 passed) and `build` exit 0. Chromium 161: axe 0 findings with the list closed. Commit 631ebab |
| T-008 | NR-001, NR-025 | done | open | Against bare Radix `17 failed \| 50 passed (67)`; after the browser run `4 failed \| 39 passed (43)`, one of them first through its own stub. "Esc closes" and "focus stays inside" were red only through the missing files | `72 passed`; 100% lines and branches; `pnpm check` (1809 passed) and `build` exit 0. Chromium 161: axe 0 violations, 0 CSP violations. Commit a888fb7 |
| T-009 | NR-001, NR-025 | done | open | Against the unmodified shadcn source `44 failed \| 39 passed (83)`; the 39 were never seen red | `83 passed`; 100% lines and branches; `pnpm check` (1656 passed) and `build` exit 0. Sticky header checked by hand in Chrome 159 and Firefox 162. Commit 2378ec2 |
| T-014 | NR-009, NR-023 | done | open | Against skeletons `159 failed \| 8 passed (167)`; the 8 were never seen red. `Connection: close` on 413: test written after the code, then red with the line removed. Fixes of the security review: `50 failed \| 169 passed (219)` | `168 passed`, then `219 passed`. The kit files have 100% lines and branches. Two late tests, for emoji and for a missing path parameter, were never seen red. Commits 263366d, 3df9930, 0865853, ede25b1, fa60723, 476a721 |
| T-015 | NR-009, NR-023 | done | open | Against permissive skeletons `64 failed \| 19 passed (83)`; the 19 were never seen red | `83 passed`; 100% lines and branches; `pnpm check` (1482 passed) and `build` exit 0. In a production build, 350 requests over two routes gave 300 answers and 50 times 429. Commit 81697c8 |
| T-016 | NR-018 | done | open | Empty catalogue: `10 failed \| 2 passed (12)`. "No exclamation mark" was never seen red; "the type check refuses…" is proven by `tsc` | `21 passed`, six of them from T-005; `pnpm check` (992 passed) and `build` exit 0. 631 texts. Hydration only in jsdom. Commit 8c0dda8 |
| T-017 | R-036, NR-018 | done | open | Against stubs `61 failed \| 1 passed (62)`; the one was never seen red. Width of the placeholder `1 failed \| 14 passed (15)` | `62 passed`; 100% lines and branches; `pnpm check` (1461 passed) and `build` exit 0. Chromium and Firefox in 4 time zones: 0 hydration errors. The R-036 text with the indicator needs T-036 and T-078. Commit 83e1e8f |
| T-019 | NR-015, NR-020 | done | open | Without routes `7 failed (7)`; naive route `3 failed \| 4 passed (7)`, because a silent database hung for 120 s. The 4 were red only through the missing files. The rate limit test was never seen red | `health.test.ts` 10 passed; `pnpm check` (1704 passed), integration (68 passed) and `build` exit 0. Commits 4bb082d, 6aa4719; follow-ups 16f0e4c and f445a8e (T-018), 2441ba0 (T-014), see below |
| T-021 | NR-021, R-032 | done | open | `65 failed \| 103 passed (168)`. Two files failed at import, so the five named tests had no RED of their own. Four GraphQL tests were written after the code | `227 passed`; 98.54% lines, 92.15% branches; `pnpm check` (1100 passed) and `build` exit 0. Not compared with the real services (T-136). Commit 84b0365 |
| T-032 | NR-012, NR-005 | done | open | Against a stub `115 failed (115)`. One late test was never seen red for the right reason | `116 passed`; `outbound.ts` 100% lines and branches; 17 mutations of the rules all found; `pnpm check` (2187 passed) and `build` exit 0. No call went to a real service. Commit 417bf20; lint scope closed later, see below |
| T-033 | NR-023 | done | open | Module missing, then `20 failed \| 2 passed (22)` against a stub. The two were never seen red at run time | `22 passed`; 100% lines and branches; `pnpm check` (999 passed) and `build` exit 0. The producers follow in their own tasks. Commit 65611fd |
| T-041 | NR-007 | done | open | Lint `7 failed \| 57 passed (64)`; against stubs `46 failed \| 4 passed (50)`. The 4, three "allowed import" cases and one late test were never seen red | `115 passed`; 100% lines and branches; `pnpm check` (2132 passed) and `build` exit 0. The real command wrote files with mode 0600 and refused to overwrite. "Sealed key" is tested on functions, not on a process (T-038). Commit cf2abb4 |
| T-042 | R-003, NR-007 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on 3630337 (section 2). `tokens.test.ts` 33, `app-jwt.test.ts` 2. Nothing calls `drop()` yet: giving back the tokens is T-169. Commits 5cb17ad, c76fbca, a285db9, merged in 7ebe975; changed twice after reviews, see below. Later fix 6198487, merged in 9492a4e: replaced tokens stay known some minutes past their end, so that `drop()` names them too |
| T-043 | R-031, NR-005, NR-016 | done, **nothing uses it before T-153** | open | Reported by the builder: 92 failed, 8 passed; in the round after the review 43 of 73 failed | Part of the full run on cfe73ba (section 2). Commits 10bd9df, 3a9d217, merged in 1be4cd5. Changed by two reviews: 410c9d0, e07e982, 1b694b2, f155cb9, merged in 1e9798e |
| T-044 | R-032 | done, **sends and stores nothing before T-153** | open | Reported by the builder: 30 failed, 1 passed; after the review 17 failed, 32 passed | Part of the full run on cfe73ba (section 2). Commit 47d4435, merged in 8a328b4. Changed after its reviews: 1890572 (d40e521), 08d712c (7cf1e17), a7d4ddf (187c602) |
| T-143 | NR-001, NR-025 | done | open | Against the unmodified shadcn source `57 failed \| 19 passed (76)`; the 19 were never seen red. The initials covered a loaded picture, found in Chrome: `1 failed \| 43 passed (44)` | `76 passed`; 100% lines and branches; `pnpm check` (1573 passed) and `build` exit 0. Checked by hand in Chrome 159. Commit 93b1c0b |
| T-144 | NR-001, NR-025 | done | open | Against stubs `80 failed \| 10 passed (90)`; the 10 were never seen red | `90 passed`; 8 mutations all found; 99% lines, 91.8% branches; `pnpm check` (1827 passed) and `build` exit 0. Chromium 161: axe 0 violations. Commit dab7155 |
| T-151 | NR-021 | done | open | Against stubs `92 failed \| 1 passed (93)`, then `1 failed \| 93 passed (94)`. The one was never seen red | `94 passed`; `coverage:branches` and `coverage:critical` exit 0. `coverage:diff` not run: `diff-cover` is not installed. Commits 0368204, b347bfb |
| T-022 | NR-020, NR-024, NR-014 | done | open | Without the files the suite failed. Against weakened settings `10 failed`, then `9 failed`, then `1 failed`. Three tests were red only through the missing files, and the rule for a missing digest was never seen red | `pnpm test:system` 22 passed; `pnpm check` (2329 passed) and `build` exit 0. A dummy secret was in no layer of the image. At that time a production start stopped at `migrate`, because the addresses had no TLS; T-152 changed this. Not tried: ports 80 and 443, a public certificate, `no-proxy.yaml` as a running stack. Commits 747191b, 0710169 |
| T-025 | NR-016, NR-017, NR-013 | done | open | Tables in Drizzle, empty migration: `44 failed \| 3 passed (47)`. One of the three was never seen failing, one compares types only | `47 passed`; `db:check` 41, integration 115, `pnpm check` (2329 passed) and `build` exit 0. **The first `db:check` was red (40 of 41):** a test of T-018 expected no tables; fixed in 5525ee1. Commits b7d8334, 99c5d3c, 5525ee1, 2317e36 |
| T-026 | NR-016, NR-017, NR-013 | done | open | `20 failed \| 1 passed (21)`; the one compares types only. IDs from GitHub in the planner samples: `2 failed` | `21 passed`; `db:check` 41, integration 195, `pnpm check` (2750 passed) and `build` exit 0. Two runs of `db:check` failed first, because Docker needed over 280 s. Commits 150cf7c, bb36816, 2317e36 |
| T-028 | NR-008, R-038, NR-023 | done | open | Unit `34 failed \| 20 passed`, integration `31 failed \| 27 passed`. The route inventory had no real RED: about 60 examples that must fail prove it | `sessions` 39 and `csrf` 19 passed; `pnpm check` (2483 passed) and `build` exit 0; critical files 100%. 16 planted faults, one found only after a test was made stricter. The author could not run the whole integration suite, the coordinator did. Merged as one squashed commit, dc18b14; the review changed it later, see below |
| T-031 | NR-016, R-039 | done | open | `25 failed \| 7 passed (32)`; two of the seven were never seen failing. The inventory test found both unlocked writes in `sessions.ts`. The four races with sessions were never seen failing | `instance-lock` 34 and `lock-inventory` 48 passed; `pnpm check` (2859 passed), integration 233, `db:check` 41, `build` exit 0; module 100%. Commits acb5eaf, ca57ae7 |
| T-036 | R-036, R-011, R-015, NR-010, NR-025 | done | open | Against empty stubs `81 failed \| 29 passed (110)`; the axe tests were never seen red. Lint rule for marked HTML `8 failed \| 85 passed (93)` | `110 passed` and `93 passed`; 100% lines and branches; `pnpm check` (2596 passed) and `build` exit 0. Chromium 161, both themes, 320 and 1280 px: axe with contrast 0. Commits a6476a4, 04f5a95 |
| T-050 | NR-010 | done | open | Against stubs `111 failed \| 46 passed (157)`. `allow-list.test.ts` and `build.test.ts` were never seen red | `210 passed`; 100% lines and branches; `pnpm check` (3021 passed) and `build` exit 0. Chromium 161: the 8 XSS files ran and loaded nothing. Not tried in the image or with the real `Prose`. Commit fb62282 |
| T-145 | NR-001, NR-025 | done | open | Modules missing: `4 failed (4)` files, a weak RED. Then `3 failed \| 85 passed (88)` and `1 failed \| 88 passed (89)`. 17 behaviours broken on purpose: 15 found at once, one after a new test, one after the fault was corrected | `90 passed` with the dialog tests; `pnpm check` (2207 passed) and `build` exit 0. Chromium 161: axe 0 violations in the palette and the toasts; menu and tooltip report `region`. Commits 2b6461a, fdaceff |
| T-146 | NR-001, NR-025 | done | open | Against stubs `55 failed \| 3 passed (58)`; the 3 were shown to fail by planted faults later. Three late tests have no RED | `61 passed`; 100% lines, 97.77% branches; `pnpm check` (2657 passed) and `build` exit 0. Chromium at five widths, both themes: axe 0. Contrast of chart text judged by eye. Commit 6aa6e37 |
| T-148 | NR-013 | done | open | Spike, a document only. Control: raw `boss.work()` stored the error text in 4 rows | With a trial `defineJob()` the text was in no table; `pnpm check` (2811 passed). `docs/spikes/pg-boss.md`. Commit ed4ed0e |
| T-023 | NR-001, NR-019, NR-025 | done | open | Against empty functions 12 of 12 failed. Weakened on purpose: visual 4 of 4 and 1 of 4, stack 2 of 4, no repeated navigation 1. Two stack tests were never seen red | In the pinned container, three engines: e2e 26 passed, 4 skipped; a11y 7; visual 4. `test:system` 39, `pnpm check` (3402 passed) and `build` exit 0. The seeded covered focus stop, axe violation and CSP violation are found, and without them the harness is silent. WebKit starts only in the container, not on this machine. Commit 8f57b3a, merged in 7c8273e; fixed later, see below |
| T-024 | NR-002, NR-003, NR-004 | done | open | Budgets `7 failed (7)`, front `3 failed (3)`, load files `10 failed (10)` against a stub written after the code. "The median decides…", "no path leads to another host" and the container parts were never seen red | 22 tests; `pnpm size`, `test:lighthouse` and `test:load --prove` exit 0; `pnpm check` (3734 passed) and `build` exit 0. 200 KB added to `/` gave 348.81 of 300 kB and exit 1. One of three proof runs failed first, and the rule was loosened (section 5). Coverage not measured. Commit 23467b6, merged in 91a7edd |
| T-027 | NR-004, NR-021 | done | open | Against stubs `26 failed \| 2 passed (28)`. The 7 integration tests were never seen red | `28 passed` and integration `7 passed`; the fixture loads in 3 to 14 s (limit 60 s); 99.4% lines, 94.5% branches, measured before the last change; `pnpm check` (3261 passed) and `build` exit 0. Commit e78de27, merged in 4b591bb |
| T-029 | R-001, R-002, R-039, NR-008, NR-009, NR-023 | done | open | `rawQuery` 4 failed. Sign-in `75 failed \| 1 passed (76)`, usage event `19 failed \| 59 passed (78)`. Some domain code was written before its tests; planted faults stand in | `78 passed`; 18 planted faults found, two only after a new test; run with coverage 2917 passed; own files 100%; `pnpm check` (3286 passed) and `build` exit 0. Never tried with the real GitHub. Commits 84314d1, f39a4f1, 1a37239, 2fa0703, merged in 1c0da17 |
| T-030 | R-001, R-002, NR-003, R-046 | done, **link "What is DevBoard?" not built** | open | Against empty pages `45 failed \| 16 passed (61)` | `62 passed`; 100% lines and branches; `pnpm check` (3395 passed, the first run failed on hook time limits) and `build` exit 0. Chromium: axe 0 violations in 36 runs, no overflow. `/sign-in` 149.66 of 150 kB, since T-034 138.81. Not run in Firefox and WebKit. Commit ce32f13, merged in 015ec34 |
| T-034 | R-044, NR-001, NR-019 | done | open | `54 failed \| 13 passed (67)`; integration `8 failed \| 2 passed (10)`, one of them partly for a wrong reason. Two later parts had no RED of their own | `pnpm check` (3703 passed), integration `10 passed` and `build` exit 0; 100% of the components; 13 planted faults, 12 found at once. Chromium: axe 0 in 18 runs, 0 covered focus stops. **The focus runs came before the last two style changes.** Not run in Firefox and WebKit. Commit 6cac88a, merged in 9715c82 |
| T-035 | R-041, R-045 | done, **theme tiles with icons instead of previews** | open | Against stubs `59 failed \| 10 passed (69)`. The E2E tests had no RED before the code; with the class of the server and the script removed, 4 of 4 dark flash tests failed | `pnpm check` (3960 passed), integration 35 and `build` exit 0; new code 100% lines, 86.7% branches. E2E in three engines: 50 of 51, the one failure in the sign-in of the harness; on merged code all passed (section 2). Only a cookie sets the density so far, and no table uses it. Commits de7afa3, 23c7031, merged in 9b98ca4 |
| T-037 | NR-013, NR-016 | done | open | On plain pg-boss: integration `28 failed \| 6 passed (34)`, unit `10 failed \| 28 passed (38)`. `fields.ts`, `define-job.ts` and later tests had no RED | `78 passed` (33 integration, 45 unit); 100% lines, 98.7% branches; 7 mutations all found; `pnpm check` (3116 passed) and `build` exit 0. Three runs ended because Docker was slow. Commit 0cf9224, merged in effcb73 |
| T-038 | R-033, NR-020 | done | open | Against a naive worker: integration `27 failed \| 8 passed (35)`, unit `14 failed \| 9 passed (23)`. The TLS test, `context.test.ts` and the system test were never seen red | `59 passed`; `worker/` 100% lines and branches; `test:system` 40, `pnpm check` (3356 passed) and `build` exit 0. Two real processes took over from each other after an ended connection, `SIGKILL` and a restart. Commits df6c193, 253e055, merged in 5106b81 |
| T-039 | R-033 | done | open | Reported by the builder: 6 failed, 1 passed | Part of the full run on cfe73ba (section 2). The proof is `tests/integration/worker-stop.test.ts`. Commit cc1e46d, merged in 77ae737 |
| T-040 | R-033, NR-016 | done | open | Unit `8 failed (8)`, integration `5 failed \| 2 passed (7)`, lint 3 failed, and the health test failed. "Every queue exists with its policy" and "…queues no tick" were never seen red | 8 unit, 7 integration and 104 lint tests passed; run with coverage 3987 passed; `test:system` 43, `pnpm check` (3528 passed) and `build` exit 0. Commits 43559c6, 63fb65f, e8decda, merged in aef12f2 |
| T-069 | R-011 | done | open | Against a stub `40 failed \| 1 passed (41)`; the one compares types only | `41 passed`; 100% lines and branches; `pnpm check` (3261 passed) and `build` exit 0. Commit 554e988, merged in 4b591bb |
| T-070 | R-013, R-015 | done | open | Against a stub `48 failed \| 9 passed (57)`; the 9 are a type test and "off" cases. "Answered by the owner" was never seen red | `57 passed`; 100% lines and branches; 21 planted faults found; `pnpm check` (3459 passed) and `build` exit 0. Commit 290d59e, merged in 1d0ac5c |
| T-093 | R-028, NR-002 | done | open | Against stubs `27 failed \| 1 passed (28)`. Heights `2 failed \| 5 passed (7)`: median 133 and 111 px against 160 | 28 component and 7 browser tests passed; 100% lines and branches; `pnpm check` (3740 passed, the first run failed on lint in tests) and `build` exit 0. Chromium only. **The skeletons are 124 and 80 px, not 160 and 96** (section 7). Commit 1270fbb, merged in 1d352e3 |
| T-112 | R-038, NR-023 | done, **no sign-out below 768 px before T-154** | open | Unit and component `20 failed \| 1 passed (21)`, integration `9 failed \| 6 passed (15)`, one axe finding. The six, `route.test.ts` and the E2E tests had no RED of their own | 16 planted faults found; run with coverage 4418 passed; own files 100%; `pnpm check` (3913 passed) and `build` exit 0. E2E and axe in three engines: 20 passed, after earlier failed runs; on the host 1 of 6 failed through a change of the network. The return from the back/forward cache is proved with a real cache only in Chromium. Commit 90032a9, merged in f892c5e; changed later, see below |
| T-113 | R-042, R-039 | done | open | Unit `83 failed \| 3 passed (86)`, port and route each `9 failed \| 3 passed (12)`. Several tests were never seen red, among them the rate limit and the event of a deleted app | 87 unit and 24 integration tests passed; own files 100%; `pnpm check` (3231 passed), integration 275 and `build` exit 0. Commits 12199de, a8be3e9, merged in 4658516 |
| T-134 | R-003, NR-007 | done, **against the stand-in only** | open | Against stubs `81 failed (81)` | `322 passed` in both tool folders; the command 100% lines and branches; `pnpm check` (3593 passed) and `build` exit 0. Chromium and Firefox completed the flow. Changed by three security reviews, see below. Commits e54c468, 87b1e9b, merged in c84eee2 |
| T-140 | NR-021, NR-017 | done, **never run on GitHub** | open | `14 failed \| 41 passed (55)` against the old workflow. Five tests, two of them checks of the test itself, were never red against it; two of these failed with a planted fault | `55 passed`; actionlint exit 0; ten faults planted in the workflow and six in what the jobs run all found. The commands of `quality`, `contract`, `browser` and `system` exit 0 in a clean clone. Commit 75db5cb, merged in 85e4837; made stricter later, see below |
| T-141 | NR-024 | done | open | `2 failed (2)`: `worker` with TLS off, and with the real authority in place of another one. Not tried with `web` | `test:system` 43. One of its two tests failed later on merged code; its rule was wrong and is fixed (6bae3cc, see below). Commit ad05de7, merged in aef12f2 |
| T-152 | NR-011, NR-024 | done | open | Old configuration `14 failed \| 3 passed (17)`; `ssl=off`: the stack does not start; weakened `7 failed \| 10 passed (17)`; without the lock 1 failed. The refusal of TLS 1.1 by the proxy and the control test were never seen red | `17 passed`; `test:system` 39, `pnpm check` (3069 passed) and `build` exit 0. A fresh clone with production settings answered `/readyz` 200 through the proxy. Not tried: ports 80 and 443, a public certificate, a restart of the host. Commits 042dd78, 460f917, merged in c5d5527 |
| T-155 | R-046, NR-008, NR-023 | done, **no button before T-154** | open | Against a skeleton that only answers 204 `15 failed \| 6 passed (21)`. The six, one later race test and the E2E test had no RED | `22 passed`; 11 planted faults all found; run with coverage 4693 passed; critical files 100%; `pnpm check` (4165 passed, the first run failed on lint in a test) and `build` exit 0. E2E in three engines, whole suite: 111 passed, 18 skipped. The end of the notice after 60 seconds is tested by its expiry time, not by waiting. Commits 1a5cfb4, 9007158, 11f5414, merged in b1ccff5; changed later, see below |
| T-156 | R-032, R-031, NR-017 | done, **nothing writes the columns yet (T-157)** | open | The commits give no RED run | Part of the full run on 3630337 (section 2). Commits 316aac3, 40d7b04, merged in b43462d |
| T-158 | R-033, NR-016 | done | open | Against the stub `21 failed \| 2 passed (23)`; the 2 were never seen red | `23 passed`; `worker/` 100% lines and branches; checks as for T-040. Commit f617066, merged in aef12f2 |
| T-159 | R-046, R-039, NR-016 | done | open | The tests were committed before the fix (d56a6f5): three writers that take turns kept "Sign out everywhere" waiting until its limit of 5 s, and the route answered 500. The commit gives no count | Part of the full run on 3630337 (section 2). Commits d56a6f5, 037d2b8, e9b36d4, merged in 7781fdb; tests added after the review (c00050d, 0d55a5b, be1663a), merged in 1f9f64b |
| T-160 | NR-009, NR-011 | done; the finding of the security review is fixed at the proxy (90d84b3) and in `web` (bc351d0) | open | Reported by the builder: 4 failed, 6 passed. The fault: Caddy answered a foreign host with an empty 200, and `TRACE` reached `web` | Part of the full run on 83538c0 (section 2), tested in `test:system`. Commits 08649fd, 4f9edae, merged in cfe73ba; fixes merged in 83ceb8d and 83aa429 |
| T-161 | NR-009 | done | open | The commits give no RED run. The fault: a flood over more than 5,000 IPv6 networks made every new IPv4 client share one counter | Part of the full run on 3630337 (section 2). `rate-limit.test.ts` 67. Commit 14a9fb0, merged in b115bf6 |
| T-162 | R-021, NR-010, NR-017 | done, **nothing writes the columns yet (T-052)** | open | Reported by the builder: 3 of 3 failed | Part of the full run on cfe73ba (section 2). Migration `0005_release_notes`; both columns are empty for existing releases. Commit c9fb8cd, merged in 315c7e0 |
| T-165 | NR-016, NR-020 | done | open | The commits give no RED run. The fault: Docker killed `worker` after 10 s, although its jobs get 25 | Part of the full run on 3630337 (section 2); the stop is tested in `test:system` with a real container that needs its whole time. Commits a58710f, 1fabe92, merged in 2ab805f. Later fix 3715a6a, merged in 9d404e1: PostgreSQL ends the statements of pg-boss when their worker has died |
| T-170 | NR-001, NR-019 | done | open | Reported by the builder: 5 of the first 6 new harness tests failed, and the test of the tooltip in 3 of 3 runs. Causes: axe started in the last frames of the fade-out of a tooltip, and Chromium cut connections when a Docker network came or went. The settled colours are right | Part of the full run on cfe73ba (section 2). Commits cc23019, fc7c536, merged in 1d8e41e. Reported by the builder, on fc7c536 before the merge: `playwright test --project=a11y inbox-item-height --repeat-each=20` gave 160 passed, the test at line 186 in 20 of 20 runs. The log is not in the repository |
| T-171 | R-002, NR-003 | done, **never tried with the real GitHub (T-136)** | open | Reported by the builder: three listed tests or cases failed on the old code. The others guard existing behaviour and were proven with planted faults | Part of the full run on cfe73ba (section 2). `/access-denied` 174.08 kB. Commits b03172e, 5e80bb3, f1642a0, merged in 784d5ef |
| T-045 | R-037, NR-005, R-042, R-032 | done, **nothing uses it before T-153** | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Commits 6d2edaa, 833fd00, merged in c25bc39. Changed after its review: ce8436b, 929b8ed (19fadbd), 3249d95 (39e173f) |
| T-046 | R-032, R-036 | done, **nothing uses it before the sync tasks** | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Commits 6b40a10, 97ad992, merged in b6d4766 |
| T-048 | R-010, R-018, R-021, R-024, R-027 | done, **against the fake GitHub and documented answers only** | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Commits 75c4a40, 1bc7354, merged in 1f9fd6e. Changed after its reviews: b3ca87e, 007d0d7 (2feb847), 71cf9f4 (83538c0) |
| T-049 | R-027, R-030, NR-016 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Commit 4f98e20, merged in 254138e. Later: daa58ec (3a0dfb5), and 42a05a3 (83538c0) for the first response of the owner behind a review |
| T-163 | NR-010, R-018 | done | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Tested in `test:system` with the production image too. Commits 04c624c, 1215c5e, 2ee3456, 3016389, merged in a35a982. Changed after its review: 34e23bc, 302d76d, 79c401a (c087004), cfd64bb (a244e80) |
| T-172 | R-010, R-011, R-018 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on 83538c0 (section 2). Commit fc89db4, merged in ab77689 |
| T-168 | NR-021 | done | open | `1 failed \| 17 passed (18)`: exactly the eight stubs were missing in the table | `18 passed`; `pnpm check` (4991 passed). It changes only `specs/tasks.md` and a unit test, so `pnpm check` covers it and it did not wait for a full run. Commit fac9ea8, merged in 21cb11d |
| T-047 | R-031, R-032, R-045, R-042, R-003 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 243d387, 27860b0, aecbc2a, merged in 833cddb; 053cbde (9d5f182); 2d08341 (ef6166e). **Changed after the run:** 707b764, in c6bdfaf |
| T-051 | R-018, R-019, R-020, NR-010, R-021 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 4b406a3, 466d3d3 (060e28d); 1ff3fa7, dc84d17, 8ee2e4e (f985666); e3163b2, eb980c6 (ddfd67b); afcca39 (29f27bd). Symbolic links and binary files are not shown as text. Of `package.json` only `name` and `private` are stored, and of `pyproject.toml` only the project name; over 256 KB it gets `failed` |
| T-052 | NR-016, R-007, R-008, R-021 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 61e9550 (b466843), 1dbff5a (c944040) |
| T-053 | R-031, R-034, NR-015, R-042, R-032, R-018, R-012, R-003, NR-016, R-036 | done, **against the fake GitHub only** | open | Reported by the builder: `app-sync*` against the stubs 78 failed, 8 passed; `repository.test.ts` 4 failed, 39 passed. The tests in aac4c98 were written after the code | Part of the full run on ee6028b (section 2). A refresh with 500 open items took 2.4 s through the real handler, as the builder reports. Commits a66f872, bebf714, aac4c98, 605e5b1, 9f3ef86, 9292905, d304931, merged in ef6166e. **Changed after the run:** 5a36795, 42d08c1, cc0c101, dfe424c, in c6bdfaf |
| T-054 | R-005, R-034, R-042 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 4c7126b (b36764a), 4a6460c, 2e141f2 (b319a09) |
| T-071 | R-010, R-013, NR-004, R-032, R-036 | done | open | Not quite test first: the implementation was drafted before the tests, and RED was run against stubs, as its builder reports | Part of the full run on ee6028b (section 2). The p95 was measured by the reviewer with the load fixture: 22 ms after `ANALYZE`, 63 ms without, limit 300 ms, on this computer only. The real load test is T-065 and T-129. Commits f74f859 (33ffe3f), 548bb07 (30d178c) |
| T-072 | R-014 | done, **in jsdom; T-123 opens it in browsers** | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 8d26669 (5cc7e42), 5e3df7b (30d178c) |
| T-085 | R-022, NR-012 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 387acba, 686a87f (ddfd67b), e986616 (29f27bd) |
| T-100 | R-034, R-032 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Its three parts that need the real sync are tested in T-053. Commits 0273603 (b319a09), bddfade (a492a53), f65581a (bb798a2) |
| T-103 | R-045, R-037, NR-016, R-039 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commit 2300e69 (bb798a2) |
| T-114 | R-042, NR-013 | done | open | Reported by the builder: 40 failed, 9 passed against an empty handler | Part of the full run on ee6028b (section 2). Commits eae1549, 6422f7c, b06ac05 (8223ec0), 54c0798 |
| T-115 | R-043 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 2f40c5f, 9cae2f7, 0034576, 9ddeefc (10af38d) |
| T-116 | R-043 | done, **one of the events has no producer yet** | open | The commits give no RED run | Part of the full run on ee6028b (section 2). All 9 queries for the 8 metrics are read from the document and run. Commits 9593090, 0f03635 (779845e) |
| T-119 | NR-020, NR-023 | done, **no real Prometheus has read the worker yet** | open | Reported by the builder: 7 of 8 unit tests and 4 of 4 alert tests failed before the code. The integration test was written after it | Part of the full run on ee6028b (section 2). `promtool check rules` is part of `test:system`. Commits ed05de9, 12697cb, 9d3f94f, 8ffda76, 9964876 (efeea09). **Changed after the run:** 0d5b6a4, 4b97d8d (c3cbfe6) |
| T-149 | R-010 | done | open | A spike without committed code | Part of the full run on ee6028b (section 2). The note `docs/spikes/overview-table.md` says which way T-073 takes. Commit b1a410c (6364d0b) |
| T-153 | R-032, R-037, NR-005 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits ba96547, a0a7a48, e21c2f6 (bb024bf); d2bddda (060e28d); ad00f71 (ebcb95e); 62822e1 (3a2c971) |
| T-157 | R-032, R-031, NR-016, R-003 | done | open | For 9c89927: 1 failed, 22 passed, as the builder reports. The other commits give no RED run | Part of the full run on ee6028b (section 2). Commits 1f0848e, 3538b29 (0f0b983), 9c89927 (ef6166e) |
| T-164 | NR-019, NR-025, NR-010 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). `RENDERER_VERSION` is 3. Commits 2f14466, c1a9da4 |
| T-167 | NR-018, R-004, R-018, R-019, R-021, R-024, R-034 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commit 51f2181 |
| T-169 | R-039, NR-005 | done, **against the fake GitHub only**; T-109 and T-136 use the real endpoint | open | The commits give no RED run | Part of the full run on ee6028b (section 2). Commits 4a7a65c, 8c156be (d7ec7bc), 3357998, c8f1126 (df70e0f) |
| T-173 | NR-025, R-001, R-044, NR-001, NR-003 | done | open | The commits give no RED run | Part of the full run on ee6028b (section 2). `/sign-in` 139.58 of 150 kB. The files of the browser tab are the same bytes as in `design/logo/`. Commit b7744e4 |
| T-056 | R-033, NR-016 | done | open | None: the code existed already. Its proof are 21 planted faults, 20 of them caught, as the builder reports | Part of the full run on 9031c21 (section 2). Two real processes of the built worker, with a real PostgreSQL and the fake GitHub. The builder ran the file 20 times in a row, all passed. Commit 1f547f9 (bdc59c2) |
| T-064 | R-007 | done, **the API only**; the buttons and messages are T-077 and T-105 | open | The commits give no RED run | Part of the full run on 9031c21 (section 2). Commits f8745a4, da52f2f, 81b0cc9 (c6bdfaf) |
| T-073 | R-010, NR-004, NR-001, R-042 | done, **the wide and the compact table only**; the cards are T-075, the empty and the failed state T-074 | open | Reported by the builder: new test files failed on import; the tests of the score, the table and the styles of the shell failed on their assertions | Part of the full run on 9031c21 (section 2). The browser tests of the table run in three engines. `/` 264.46 of 300 kB. Commits 91cf70f, 3029386, c35b289, f972f79, 39057b6, 4f2489c (9031c21) |
| T-058 | R-006, R-003, NR-013, R-042, R-004, R-032 | done, **with an assumption that is question 17** | open | The first version of the code came before its tests. With the stub put back, the tests were seen red, as the builder reports | Part of the full run on 698ddac (section 2). Every planted fault was caught in the end. Commits 90a0cc2, 56ca77c, e4cd2be, 6f49c5f, 64a53d4 (ca51721), a861319 (1592199); test data 80df225, 0b8435b (5043ceb) |
| T-059 | R-003, NR-008 | done, **against the fake GitHub only** | open | The commits give no RED run | Part of the full run on 698ddac (section 2). The review planted 13 faults, all caught. Commits 61a1f72, 6c81ea8 (1a9fd9f) |
| T-061 | R-003, R-004 | done, **the steps Scope and Import are T-062 and T-063** | open | Against empty components 45 of 47 failed | Part of the full run on 698ddac (section 2). Its browser tests run in three engines. Commit 81e9562 (e11b737) |
| T-066 | R-008, NR-013, NR-004, NR-023 | done, **the API only**; the dialog is T-105 | open | The commits give no RED run | Part of the full run on 698ddac (section 2). p95 of a purge 40 ms there. The repeat of a failed clean-up came with T-058. Commits 50e7397, 08b3711, 86b5ab1, ef3f107, 1e547c5 (06efda0) |
| T-076 | R-013, R-016 | done, **with a heading and counts that are questions 20 and 21** | open | The commits give no RED run | Part of the full run on 698ddac (section 2). The review ran it in three engines and planted 17 faults; the two that survived have a test now. Commits b5a4a04, dc3b336, 1092d5e, dff2287, 08fe476, 7f9c3eb, 83f1e79, 50f62c4 (96f3cea), 5fc3107, 48bf01e, f5ce49f, 051218e, 502062d, 0338097 (2fd55fb) |
| T-077 | R-007 | done, **the cards are T-075**; the sync center, the inbox and the strip do not exist yet | open | The commits give no RED run. For the later fix of the list: 6 failed | Part of the full run on 698ddac (section 2). The review planted 13 faults, all caught. Commits 79f81fd (2111fbf), d9679d3, f58d2a7, 7be54e8 (cd93ce0), f09e7ff (5043ceb), d489b92 (534a71c), 2e8cc8f (40ea1c8) |
| T-078 | R-017, R-036, R-007, R-034 | done, **without "Retry" of a failed sync, which is T-101** | open | `Failed to resolve import ./header`; for the first findings of the review 5 of 19 new tests failed | Part of the full run on 698ddac (section 2). Its browser tests run in three engines. Commits 89846a1, f486cf3, 5025c0b, c1c74ff, 68860de, 355bd80, 65d6642, dfa9749, 36252ae, dfe8545, 48db50a, d289427, 5af55e4, e954dd3 (cd93ce0) |
| T-088 | R-024, R-026 | done, **the package versions are T-086, and question 25 is open** | open | 36 failed, 12 passed | Part of the full run on 698ddac (section 2). The review planted 14 faults, all caught. Commits 08a700e, ea317b7, 14d4d02, 1bb3434 (114c7a9), 9fb4424 (baa56c5) |
| T-099 | R-036, R-005, R-034, R-032, R-003 | done, **the indicator opens nothing before T-101**, and question 26 is open | open | The component tests failed. The integration tests failed only because the module was missing | Part of the full run on 698ddac (section 2). 41 planted faults, all caught, as the builder reports. Commits 22928fc, f0ed1ba, 2651e6f, b6131ee, 5d25b70, 2ecc671, 7480346 (6e2da33), 9750c64 (856dd3d) |
| T-102 | R-035, NR-009, NR-023 | done, **live deliveries are T-136** | open | Against a stub that accepts everything 58 of 60 failed | Part of the full run on 698ddac (section 2). A real worker process, and a production build for three of the tests. Commits d418ce4 (e556a62), 64c98db (9b5e5e7) |
| T-106 | R-044, R-007 | done, **the inbox that it leads to is T-095** | open | The 4 tests of the slot failed; the other file failed on import | Part of the full run on 698ddac (section 2). Its browser tests run in three engines. Commits 280ed06 (9aba0b9), 4aae260, 3605ce5 (cd93ce0) |

**Built and merged, but not done:**
- **T-104** (67518ed, 5eaf9ec, in 47be1fc) was in the full run on ee6028b, but it does not meet its "Done when": two of its scenarios of R-045 ask for the link "Setup guide", and there is no guide (question 10 in section 6). Nothing else is missing, as far as its review and this run show.
- **T-060** (5bc36b3, 64d5c22, 3a3e9fa, 683eb0d, in 1592199, and 96417c6 in 652597b) was in the full run on 698ddac. Its scenario "100 repositories" of R-005 asks for less than 2 minutes, and the merged code took 126 and 127 s against the fake GitHub. A faster import, 82 to 89 s, is on a branch (T-065) and in review. Nothing else is missing, as far as its review and this run show: the page is T-063. The code came before its tests; against stubs that were put back, 41 failed and 46 passed. 33 of 34 planted faults were caught, and the last one showed code that was not needed.
- **T-067** (43cebcb, d605a3f, in 782b503) was in the full run on 698ddac. R-008 asks that a purged repository is imported again "also if it is a fork or archived". As built, such a repository stays out if the saved choices leave it out, and the named test "removal imports the repository, also a fork" does not exist. A solution is on a branch and waits for question 24.
- **T-068** (5bad709, in d41dff7) was in the full run on 698ddac too. Its 16 tests force the races, and 24 of 25 planted faults were caught, as its builder reports; the last one is no race and is caught elsewhere. What is missing is an independent review.

**Not merged:** T-062, T-065, T-074, T-075, T-079, T-080, T-086, T-089, T-092 and T-108 have branches of their own, finished or in work. So have two proposals that wait for an answer: `readmitted_repositories` (question 24) and more tries for contributors (question 25). T-150 stopped at its limit, as its text asks: 16 of 143 simulated cases failed with the rules of today, and in a larger second round 16 of 158. In a third round, with the recommendations of 14 and 16, 1 of 160 failed, the cell of question 15. Finished tasks with later fixes, mostly of tests: T-023 (f8fffef), T-038 (f2c5536), T-056 (493acde, e5c0894), T-073 (a80415a, fe49942, d1f06d3), T-104, merged but not done (db15c22), T-116 (19284d5), T-119 (3a02092) and T-170 (30dd47c, a1519a9, c3bd499, 0dd2412, and for Lighthouse 52a78e5, 3e4d446, 437ccd5, 937aff0).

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

**Security review of dc18b14 (T-028, the third):** no critical finding, one high, two medium, four low. All are fixed. The fourth review tried the fixes of the high finding, both medium ones and low 3 again, and they held.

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

**Security review of T-050 (fb62282, Markdown):** no critical or high finding, two medium, eight low. In Chromium, 20,082 documents ran no script and loaded nothing. 22 of 58 planted faults had survived the tests. Fixed in a4f3946 to 553442d, merged in 9569f5f.

| Severity | Finding | Result |
|---|---|---|
| Medium 1 | Nothing visible showed that a link leaves DevBoard, or where to | Icon after each web link; the real host follows a text that names another one; an address with a user name or password becomes text (4240933, 554b8b8) |
| Medium 2 | Nothing limited how many parses run at once (8 used 1.77 GB) | A queue, one document at a time per process (a4f3946). **Open:** the memory limit of `worker` (F-17) |
| Low 1 | The thread keeps no secrets from the parser, and its answer was not checked | The answer is checked (5879a21). **Open:** a process of its own (F-23) |
| Low 2 | Small hostile files can use the whole 5 s | **Open**, unchanged. A real changelog of 500 KB was `too_slow` too |
| Low 3, 4, 6 | Line breaks in image text; links without visible text; an `id` twice | 4240933 |
| Low 5 | The end of repository text is not marked | A line beside it (554b8b8) |
| Low 7 | Links to DevBoard's own addresses are kept | **Open**, unchanged: no GET route may have a side effect |
| Low 8 | The memory cap is no guarantee | Said in the code, with tests of the limits. **Open:** F-23 |

RED: queue 1 failed, answer 9, links 27, `Prose` 2. The tests for the surviving faults were proved by breaking the code. GREEN: `pnpm check` 3233, with coverage 3484, `platform/markdown` 100%. Tried in Chromium 161 and Firefox 162, not in WebKit or with a screen reader.

**Fourth security review (1c0da17: T-028, T-029, T-031, T-037, T-113):** no critical or high finding, one medium, four low. No way was found to sign in as a stranger. Fixes merged in 550b2da.

| Severity | Finding | Result | RED |
|---|---|---|---|
| Medium (a) | Without the setting, all clients behind Caddy shared one limit, so anybody could lock the owner out of the sign-in | `compose.yaml` trusts one proxy, `no-proxy.yaml` none (7b9c9e6). **Open:** behind a proxy of the host, all clients still share one limit | 4 of 5 failed |
| Medium (b) | A foreign web page could use up the sign-ins of the owner's own address | `/auth/*` counts only opened pages (f9bf0f3). **Open:** a foreign page can still open windows again and again | 33 of 44 failed |
| Low 1 | A usage event with a slow body could land in the data after a deletion | The session is checked again (1e42335). **Open:** each later route of this kind needs the same | 1 of 25 failed |
| Low 2 | A failed callback ended a newer attempt | The attempt stays unless the `state` is right (012fc2f) | 10 of 93 failed |
| Low 3 | The lock inventory missed `executeSql` | 9ee5162 | 4 of 55 failed |
| Low 4 | Two faults that no test noticed | Tests only (62745ae) | Planted faults fail |
| Note | GitHub's refresh token may outlive the sign-in | **Open:** needs a change of ADR-0003, see "For the user" | none |

Fixed as well: the clean-up after a failed set-up (0e203ca), and the start error for a wrong App key, which the log had cut (159ea15). GREEN: `pnpm check` 3725, with coverage 4175, `test:system` 40. Two commits name a wrong task: 9ee5162 says T-019 and belongs to T-031; 159ea15 says T-013 and belongs to T-041.

**Fifth security review (7c8273e: T-023, T-030, T-038, T-134, T-152):** no critical or medium finding, one high, four low, and 6 of 48 planted faults that survived. Fixes merged in 256aa22.

| Severity | Finding | Result | RED |
|---|---|---|---|
| High | Another program on the computer could put its own GitHub App in place during `github:register` | A random key in the address, and the owner must type `save` and the own login (31c44e5). The way through `ssh -L` was closed after the next review | 2 of 2 failed |
| Low 1 | A late answer of GitHub can reach another program | A warning (31c44e5). **Open:** nothing stops the owner from pressing the button | none |
| Low 2 | A database certificate from the future was never replaced | 946e67a. It was too strict; changed after the next review | 2 of 2 failed |
| Low 3 | Half-sent requests blocked the health port for 30 s | They end after about 6 s (b05bf0b). **Open:** it can be repeated | Held for 30.0 s |
| Low 4 | The secret path of the test browsers was in the process list | d76aeca. **Open:** it is still in the environment of the container | Path found |
| Planted faults | Address of the listener, `client_id`, `same-site`, order at the stop, two limits of the health port | Tests (1898cd7, a07ace0, b05bf0b) | Each fails a test |

Fixed as well: what other sites load from the API and the pages is refused before it is counted (946c8e1, 1e934d7, b08b4ae; 12 unit tests and 1 integration test failed before). **Not covered:** `GET /api/v1/instance/deletion/{deletionId}` (section 7), `same-site` requests, and windows opened by a foreign page. GREEN: `pnpm check` 3860, with coverage 4341, `test:system` 45, e2e 27 passed and 6 skipped. The new address was not tried in a real browser, nor a real `ssh -L`.

**Sixth security review (b08b4ae, the fixes above):** no critical finding, one high, four low, and three planted faults that survived. The review advised against the merge, but the code was already in 256aa22. Fixes merged in 0cd1ef1.

| Severity | Finding | Result | RED |
|---|---|---|---|
| High | The printed `ssh -L` line also listened on `::1`. When another program held the port on `127.0.0.1`, ssh went on, and that program got the key of the address and could reach the secrets of the new App | The line names `127.0.0.1` on both sides (1118b8e). With a real ssh, ssh now ends when the port is taken. **Open:** once ssh has ended, any program can take the port; only the text guards against this | 1 of 66 failed |
| Low 1 | A clock slightly behind made `db` replace a good authority, and `web` and `worker` then failed until a restart | The authority is kept when it becomes valid within 2 hours (3cb007c). The server certificate had the same tolerance at first and has none now (ad41ab7): the next health check replaces it. **Open:** while the authority is not valid yet, clients refuse new connections | Failed with "new authority"; for ad41ab7 the scenario ran against the old script by hand |
| Low 2 | "Try again" could lead an owner to confirm a foreign App | The text says that the App is not theirs if they typed their own login correctly (1beac14) | 1 of 67 failed |
| Low 3 | The cookie of the registration is not bound to its port | Named among the remaining risks in the code (9a2346e). **Open:** the gap itself | none, a comment |
| Low 4 | Opened windows and `same-site` requests still use up the limits | **Open**, unchanged | none |
| Planted faults | A longer login that starts with the shown one, the warning after Ctrl+C, the option `ExitOnForwardFailure` | Tests (cfcea5d, 1118b8e) | Each fails exactly one test |

In the same series: 6bae3cc (T-141) corrects the red system test of 256aa22. `pg_isready` does ask for TLS, but PostgreSQL shows each connection as without TLS until it has logged in. The test now leaves out only connections from `127.0.0.1` that never log in; five planted cases on a real stack were judged correctly. 6da0293 moves a test because of the limit of 800 lines; the commits 1118b8e to cfcea5d alone do not pass lint. GREEN: `pnpm check` 3984, with coverage 4475 (after two runs that failed because Docker was slow), `test:system` 59, all at 6bae3cc; `pnpm check` 4094 and `tls.test.ts` 25 at ad41ab7.

**Seventh security review (9b98ca4 and 75db5cb):** no critical, high or medium finding, four low, and planted faults that survived. Fixes merged in b8bf6dc.

| Severity | Finding | Result | RED |
|---|---|---|---|
| Low 1 | The front of the Lighthouse stack passed requests of any caller on with the session of the owner | 421 for another host, 403 for a foreign origin, and a test that it listens only on `127.0.0.1` (5f639f8) | 15 of 19 failed |
| Low 2 | The headers of the client choose the nonce of the scripts: `x-nonce`, and `content-security-policy`, which Next.js reads itself | **Open** until T-011. It affects only the answer to the sender | none |
| Low 3 | The row of the inbox took pictures and links from any address | Pictures only from the host of ADR-0006, links only to `https://github.com` (5a42048). **Open:** the check where the addresses are stored | 38 of 67 failed |
| Low 4 | The database image of the integration tests had no digest | 85675cf. **Open:** Dependabot updates neither this digest nor that of `compose.yaml` | 1 of 1 failed |
| Planted faults | Eight ways to weaken `ci.yml` unnoticed, one of which could upload a trace with the session of the test stack | Each step, job and variable is compared as a whole, and no trace is uploaded (1d63d84). **Open:** a pull request can still change the rule itself or the scripts of `package.json`, so it needs a look | 28 planted faults not found |
| Uncertain | After the end of a session, "Back" could show a page from the cache of the Next.js router | **Open.** T-112 leaves by a full page load, and its test shows nothing of the owner after "Back". Look again when pages hold data | none |

In the same series: 62a825c repairs the sign-in helper of the browser tests, and 4e40241 (T-112) records one sign-out event for each ended session; two sign-outs at the same moment gave two (RED `2 failed` of 76). At 1d63d84 alone the typecheck fails; 62a825c repairs it. GREEN: `pnpm check` 4162 in the second run (the first failed on the 5 s limit of a Markdown test under load), with coverage 4668, e2e 108 passed and 18 skipped, a11y 16; `test:lighthouse` exit 0 in the second run (the first found its port taken).

**Eighth security review (T-112, T-155 and earlier fixes):** no critical or high finding, one medium, four low, and 6 of 44 planted faults that survived. No way was found for a session to outlive a sign-out that was reported as done, or for another site to sign the owner out. Fixes merged in 564c2de.

| Severity | Finding | Result | RED |
|---|---|---|---|
| Medium | Writes that overlap can pass a waiting "Sign out everywhere" again and again. It then ends after 5 s with 500, and all sessions stay. "Delete all data" uses the same lock (`deleteWithLock()`, T-031). Hardly likely today, more likely with the sync and the webhooks | Decision DG-6, accepted on 2026-12-29. New writers queue behind a waiting deletion (037d2b8, T-159) | Proved with three writers: 500 after 5,011 ms |
| Low 1 | A new sign-in in the same browser can win the lock. The answer is then 401 and no session ends, but on `/sign-in` the owner could think that every device is signed out | The server stays as it is. **Open** until T-154, which goes to `/` after a 401 | none |
| Low 2 | Within 60 s after a new sign-in, `/sign-in?signedOut=all` still said that every session had ended | A successful sign-in ends the notice cookie (5b98755) | 4 failed |
| Low 3 | Other tabs keep the data of the owner on the screen after a sign-out, until they navigate or reload | **Open**, unchanged. Suggested: `BroadcastChannel` | none |
| Low 4 | Without a trusted proxy (`TRUSTED_PROXY_HOPS=0`) all clients share one limit, so anybody who reaches `web` can block both sign-outs with 60 requests a minute | **Open**, unchanged. `compose.yaml` sets 1 | none |
| Planted faults | The full address of pictures and links, `<bdi>` around the name in the owner menu, a request without a host at the front of Lighthouse, the exact commit of each action | Tests (4f87ede, 7b15abd, 806c6d0, bf6fc4f) | bf6fc4f: 5 failed. The other three only by a planted fault, because the code was right |
| Planted faults | The filter for pictures on the server, and a cookie of the browser that the front passes on | No change. An existing test of `sign-out.test.ts` does find the first; the second has no effect, because the cookie is overwritten | 1 failed with the first fault |

GREEN at bf6fc4f: `pnpm check` 4175, with coverage 4704, critical code 65 files, `build` exit 0. **The review did not check:** `ops/postgres/certificates.sh` by running it or with planted faults (it only read the tolerance for certificates), browser tests, the back/forward cache, a page without JavaScript, `npm audit`, ESLint, a scan for secrets, and the full test suite.

**What the eighth review covered.** It names parts, not commits. By these parts it looked at T-112 with 4e40241, T-155, and the fixes 5f639f8 (front of Lighthouse), 5a42048 (addresses), 1d63d84 (workflow rules) and 1118b8e (`ssh -L`). It only read the tolerance for certificates (3cb007c, ad41ab7).

**Reviews of 2026-12-29:**

| Subject | Findings | Result |
|---|---|---|
| T-027, T-141 and the fixes of the eighth review | None | The reviewer ran no container tests |
| T-042 | 1 medium: the tokens could not be dropped. 4 low | Fixed in 72cd534, merged in a3563c1 |
| T-042, second look at 72cd534 | 2 low | Fixed in cc3e316, merged in aa67f71. cc3e316 was reviewed later that day |
| T-159 | 1 medium: a gap in the tests | Fixed in c00050d |
| T-159 | Low: `/readyz` with a full pool | Refuted by a measurement, 503 after 2,013 ms. A test covers it now (0d55a5b, be1663a) |
| T-159 | Low: reads can wait while a deletion waits, 3.4 s in a trial | Accepted, see section 6 |
| T-159 | Low, not yet possible: `boss.send` in `platform/jobs/send.ts`, line 39, can need a second connection when its cache is empty | **Open** until `web` starts to send jobs, see section 6 |
| T-011 | 3 low, and 1 of 28 planted faults that survived | Two fixed in c20616b, among them the error page of the build, which every cache could keep for a year. The third is the address of the webhook before its route exists; it is part of T-102. The planted fault has a test now |
| Texts of the accepted proposals (c5dff5c to a52a908) | 6 medium, 7 low | Fixed in the documents, or decided by the user since |
| T-156, T-161, T-165, T-039, cc3e316, and five older commits | None of medium or higher. 2 low | Fixed in 3715a6a and 6198487 |
| T-043 | 2 medium, 7 low | Fixed in 410c9d0 and e07e982, except L7, which is a note for T-169 |
| T-043, second review | Two tests that clashed with the breaker, and low points | Fixed in f155cb9 |
| T-044 | 4 medium, and low points | Three of the medium fixed in 1890572. The fourth was a question to the user. The questions of this task, H to K, were answered on 2026-12-29 |
| T-044, second look | 3 medium | One fixed in 08d712c, one partly there and partly a note for T-153, one a note for T-153. An instruction of the coordinator for the kind of a pause contradicted rule 5 of R-032; corrected in a7d4ddf |
| T-171 | None of medium or higher | Merged |
| T-160 | 1 high: a request with `Upgrade: websocket` to an address without a route is never answered. 1 low: other spellings of the webhook path get its large body limit | Fixed at the proxy in 90d84b3 and in `web` itself in bc351d0, merged in 83ceb8d and 83aa429. Part of the full run on 83538c0 |
| f155cb9, 08d712c, a7d4ddf, 6198487, 3715a6a | No confirmed defect. 32 of 33 planted faults were caught, four of them only by a run that hangs. Missed: nothing notices when `withoutApp` in `gateway.ts` drops `expectedAt` | T-153 gets the missing test, and one for a pause that might never end (section 6). Not checked: a public name, a real certificate authority, PostgreSQL itself |
| T-046, T-048 | T-046: none of critical or high. T-048: 2 high. 53 of 59 planted faults were caught | Both fixed in b3ca87e and 007d0d7, merged in 2feb847. The notes for later tasks are in `specs/tasks.md` (T-047, T-052, T-053, T-058, T-136) |
| T-045 | 2 high: a clock that runs ahead, and token requests during a pause | Fixed in ce8436b, merged in 19fadbd. A `403` for a limit to a token request followed in 3249d95, merged in 39e173f. `GET /rate_limit` costs nothing now, and giving a token back needs no reserve |
| T-163 | None of critical or high. 2 medium, 2 low, on what the parse process can reach. 20 of 22 planted faults were caught | All fixed in 34e23bc, 302d76d and 79c401a, merged in c087004. ADR-0006, architecture §10 and T13 describe the result |
| T-048 (second look), T-049 | None of critical or high. 49 of 54 planted faults were caught | Changes in 71cf9f4 and 42a05a3 |
| T-172, 71cf9f4, 42a05a3 | None of critical, high or medium. 1 low, about the limit of pages of a list | Fixed in ef68939, merged in 060e28d |
| T-114 | 2 medium, 4 low | Fixed in b06ac05, merged in 8223ec0 |
| T-114, recheck of b06ac05 | Approved. None of critical, high or medium. 1 low: a race between adding up a day and deleting its events | Fixed in 54c0798: one statement does both |
| T-052 (61e9550) | None of critical or high. 2 medium: results are discarded after the clock was set back, and tests are missing for some updated columns. 4 low | Both medium and one low are fixed in 1dbff5a. Notes for later tasks are in `specs/tasks.md` (T-053, T-058) |
| T-153 with decision H, and 39f95ff, up to e21c2f6 | 1 high: with one app that fails already and two healthy ones, a pause stays open although `GET /rate_limit` answers. This contradicts R-032 rules 3 and 4. 1 medium, 2 low. All earlier findings of T-045 are closed | The texts stay. The code is changed in ad00f71, merged in ebcb95e. The last finding, about a test, is closed in 62822e1, merged in 3a2c971 |
| T-047 | Accepted | Changed after it in 053cbde: the tick stores the first row of the budget, without which no healthy app was ever queued; it follows a new interval; and an app whose last attempt lies in the future goes first |
| T-085 | Accepted | Changed in e986616: old npm names with capitals are looked up as they are written |
| T-157 | Accepted | — |
| T-054 | None of critical or high reported. 3 medium | Fixed in 2e141f2 and 4a6460c, merged in b319a09 |
| T-100, T-103, T-115, T-169 | Accepted, as the coordinator reports | The open questions 8, 9 and 11 and three known limits come from them (section 6) |
| T-071, T-072 | None of critical or high. Medium only: tests are missing, one calculation stands in two places, and two readings | Changed in 548bb07 and 5e3df7b, merged in 30d178c: the missing tests, and one shared calculation. Notes for T-073, T-080 and T-083 are in `specs/tasks.md` |
| T-051, all of it | None of critical or high. 1 medium: `workflow/state.json` and `pyproject.toml` are stored whole. Otherwise low or only suspected | The first belongs to T-083, the second is fixed in e3163b2, eb980c6 and afcca39. Notes for T-053 and T-065 are in `specs/tasks.md` |
| T-164, T-173, T-167, T-168 | Approved. None of critical or high. 2 low for T-164. This review used no browser | Both low are left as they are for now (known limits below) |
| T-053, correctness (1d0d033, d304931) | Approved. None of critical or high. 1 medium: the tick can start two syncs of one app. 5 low. 19 of 21 planted faults were caught | The medium one is fixed in 707b764, as far as the known limits below say. Two failures of one incident count once (5a36795), and a discarded failure is not told (42d08c1). The recheck of dfe424c found nothing that blocks |
| T-053, security (1d0d033) | It may be merged. None of critical, high or medium. 2 low, 1 note. All 24 planted faults were caught | The first low one, results of another repository that has got the name, is fixed in 9292905. The second, very large repositories, goes to T-065. The note is the limit about T-058 below |
| T-064 (c443812) | None of critical or high. 1 medium: a refresh during a hide still took the app. 2 low. 10 of 10 planted faults were caught | The medium one and one low one are fixed in 81b0cc9, which the recheck of dfe424c covers. The other low one, a second sync, is a known limit |
| T-104 (67518ed) | Approved. None of critical or high. 4 medium, 6 low. It ran in jsdom, not in a browser. All 8 planted faults were caught | 5eaf9ec keeps the focus while a request fails, leaves for the sign-in when the session has ended, and drops an old "Retry". The text for a failed request of DevBoard's own is question 12, the "Setup guide" question 10. 5eaf9ec is reviewed and accepted, without a new finding |
| T-116 (0f03635) | Accepted. None of critical or high. 1 medium: the wording of "Habit". 3 low | The text and two gaps of the tests are repaired in 19284d5. The third low one, events that nothing stores yet, belongs to T-122 to T-124. The meaning of "Habit" is question 13 |
| T-119 (12697cb), with a recheck of 9964876 | Security: nothing found. 1 medium: a gap in the measurements starts the waiting time of an alert again. 3 low | Fixed in 8ffda76 and 9964876. The recheck found 1 low; 4b97d8d proves that this case ends by itself, and 0d5b6a4 closes a real gap of the same kind in the migrations. Both are reviewed and accepted; a wrong time in a comment is corrected in 3a02092 |
| T-073, three rounds (91cf70f and 3029386; 39057b6; 4f2489c) | First: 1 high, an open breakdown closed and lost its focus while a long list scrolled. Second: 1 high, the page jumped when an app changed its place, and 1 medium, the focus was lost when the code for long lists came late. Third: approved, only low. 9 of 11 planted faults were caught in the last round | All high and medium ones are fixed, the last in 4f2489c. The low ones are known limits (section 6) or gaps of tests |
| T-066 (ef3f107) | 1 high: after a lost answer to the COMMIT, the people of the purged app were never cleaned up. 1 medium: no task repeated a failed clean-up. 2 low. All 9 planted faults were caught | The high one is fixed in 1e547c5. The medium one is a duty of T-058 now. The low ones are notes in T-121 and T-058. The recheck of 1e547c5 approved it |
| a1519a9 and c3bd499, the network of the browser container | Accepted. 2 low: traffic that does not use the proxy was not noticed, and one test did not ask for refused addresses | 0dd2412 gives the container no network at all, so such traffic cannot leave it |
| 0dd2412, 52a78e5, 3e4d446, the network of the container and Lighthouse | Accepted. 1 low: Lighthouse repeats a failed load without a word | Fixed in 437ccd5: after a first server error, every try fails |
| T-058, correctness (6f49c5f) and security (6f49c5f) | 1 high: one `404` for the installation deleted every app, also after a new installation. 1 medium, for T-060. 5 low | 64a53d4 looks a second time and searches for a new installation. The recheck approved it with 1 low, an App that comes back during the wait; fixed in a861319, which the review of T-060 covers. That a new installation keeps the data is question 17 |
| T-059 (61a1f72) | 1 medium: a suspended App got the wrong link. 2 low, which are question 18 | The medium one is fixed in 6c81ea8 |
| T-060 (683eb0d) | Approved. None of critical, high or medium. 2 low: a comment on the total, and no contributors in the first snapshot of an app | The comment is corrected in 96417c6. The other one is a known limit |
| T-061 (81e9562) | Approved. None of critical, high or medium. 6 low | Fixes are on the branch of T-062 |
| T-067 (d605a3f) | It may be merged. No fault in security or correctness; the review says that question 24 is stated clearly. 1 low | The low one is a note in T-105 |
| T-076 (50f62c4) | Accepted. None of critical, high or medium. 4 low | Two have a test now (f5ce49f and the follow-up in 2fd55fb), two are accepted in comments |
| T-077 (a80415a, 79f81fd) | Approved. None of critical, high or medium. 5 low | T-074 has to move the focus to its heading. The others are left |
| T-078, two rounds (c1c74ff; 48db50a) | First: 1 high, the message said "hidden" although nothing was hidden. 1 medium, words broken into letters at large text. Second: 1 medium, an app could vanish from the list after a hide that failed. It may be merged; 3 low | All of the first round are fixed in 48db50a. The medium one of the second round is fixed in 5af55e4, without another look |
| T-088 (1bb3434) | Approved. None of critical, high or medium. 2 low | The retries of the daily snapshot wait a minute now (9fb4424). The other one is question 25 |
| T-099, three rounds (5d25b70; 2ecc671; 7480346) | First: 1 high, "Syncing…" hid the age almost always. Second: 1 medium, a run of the owner could hide it without an end. Third: approved, 2 low | Fixed in 2ecc671 and 7480346. The rule behind it is question 26 |
| T-102 (d418ce4) | It may be merged. None of critical, high or medium. 3 low | One is fixed in 64c98db. A burst of large deliveries, and the wording of threat T10, are left |
| T-106 (c0a48d7) | None of critical or high. 1 medium: one of its tests fails together with T-078. 3 low | The medium one is fixed in d289427, the first low one in 4aae260. The way back to a hidden app, found with T-078, is closed in 3605ce5 |

**No independent review** has covered T-162, the first part of T-170 (cc23019, fc7c536, 30dd47c), T-068 (5bad709), and these later fixes: 437ccd5 and 937aff0 (Lighthouse), 493acde and e5c0894 (T-056), fe49942 and d1f06d3 (T-073), the commits of 2fd55fb after f5ce49f (T-076), 2e8cc8f (T-077), 5af55e4 (T-078), 9fb4424 (T-088), 9750c64 (T-099), 64c98db (T-102), 4aae260 and 3605ce5 (T-106), db15c22 (T-104) and f8fffef (T-023), as far as known. The coordinator has read some of them. The five older commits of the table are 62a825c (sign-in helper), 85675cf (digest of the test database), 1beac14, 9a2346e and cfcea5d (other changes of `github:register`). The seventh review names parts, not tasks. By the files it names, it looked at T-024, T-034, T-035, T-040, T-069, T-070, T-093, T-140 and T-158. For T-069 and T-070 it only read the code.

**Fixes of the test tools:**

| Commit | Task | Change | RED | GREEN |
|---|---|---|---|---|
| bdf4664 | T-023 | Chromium ends its connections when the network of the machine changes (`ERR_NETWORK_CHANGED`), and an immediate repeat ran into its error page. The helper now waits until the network is quiet, 40 s at most | 4 of 5 new tests failed; under real changes 21 of 107 navigations | 5 passed; 0 of 64; e2e 28 passed, 14 skipped |
| 71e2fd6 | T-001 | Tests and hooks of unit and component tests have 60 s (before 20 s and 10 s), because key files wait for the disk | A hook of 15 s failed at 10 s; this test is not committed | `pnpm check` 3820 |
| 62a825c | T-023 | After a 429 the sign-in helper waits 61 s, once. The proof "signed in once" reads only the shared sign-in, so other tests may sign in themselves. A test has 180 s (before 60 s) | 7 of 9 failed; the proof was red at f892c5e | 45 of 45 in three engines |

**Open:** a `fetch` or a script inside a page can still be cut when the network changes. `sign-out.spec.ts` repeats for that reason. The final run of T-035 was cut once in the sign-in; the full runs on merged code since then were not, as far as known.

**Other fixes in this period:**

| Commit | Task | Change | RED | GREEN |
|---|---|---|---|---|
| 604ee20 | T-144 | The focus goes to a wrong field only once its error is linked. The fault had shown as one failed run of `form.test.tsx` | `1 failed \| 28 passed (29)`; in Chromium 7 of 200 submits too early, 115 of 200 with a slowed CPU | 29 passed; 0 of 800 |
| 2317e36 | T-025 | No planner samples of IDs from GitHub. **`0002_core` changed, so a local database made before must be created again** | `2 failed` | Integration 195 |
| 52c9f3d | T-001 | Unit and component tests have 20 s instead of 5 s (since 71e2fd6 60 s, see above). Two tests relied on the 5 s and now check their own limit | The three failures at 5188e65, see section 2 | 3145 passed |

**A mistake outside the worktree:** while fixing the second review, an agent edited six files in the main checkout (`define-route`, `body` and `problem` with their tests) and built there twice, because its tool runs in the main checkout. The coordinator restored the files. Nothing was committed. The RED run and the first server trial of the webhook limit come from there; the GREEN run was repeated in the worktree. The brief for implementers now warns about the tool.

All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State of 698ddac, in a checkout of its own, run locally by the coordinator in the night to 2026-12-30 on Node 24 with pnpm 10, all in one run (the twelfth) except where a row says otherwise. **After this run came only db15c22 (T-104, merged in 4de4585);** no full run contains it.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format, lint, typecheck, tokens, unit, component | `pnpm check` | pass | `Test Files 225 passed (225)`, `Tests 5788 passed (5788)` |
| Integration | `pnpm test:integration` | pass | `Test Files 69 passed (69)`, `Tests 1887 passed (1887)` |
| Coverage, with integration | `pnpm test:coverage` | pass | `Test Files 294 passed (294)`, `Tests 7675 passed (7675)`. Lines 99.57% (10,324 of 10,368), branches 97.43% (6,043 of 6,202) |
| Changed branches | `pnpm coverage:branches` | pass | 97.43%, minimum 80% |
| Changed lines | `pnpm coverage:diff` | **not run** | `diff-cover: not found`. It is not installed on this machine |
| Critical code | `pnpm coverage:critical` | pass | 91 files, every line and branch. Listed files of later tasks do not exist yet |
| Build | `pnpm build` | pass | No warning |
| Migrations | `pnpm db:check` | pass | `Tests 43 passed (43)` |
| Whole stack | `pnpm test:system` | pass | `Test Files 5 passed (5)`, `Tests 87 passed (87)` |
| E2E | `pnpm test:e2e`, browsers in the container | pass | 397 passed, 38 skipped, in three engines. All 38 are in `harness.spec.ts`: tests that only one engine or the container can show. The rest tests the harness, the sign-in, the theme, both sign-outs, the top bar, the table and the toolbar of the overview, hiding an app, the header of its page, the command palette and the step Connect, not a journey |
| Accessibility (axe) | `pnpm test:a11y`, and part of `pnpm check` | pass | 61 passed in Chromium. In jsdom without contrast and landmark regions. T-170 has repaired the test that was not stable |
| Visual regression | `pnpm test:visual` | pass | 4 passed, on a seeded page and not on the product |
| Bundle size | `pnpm size` | pass | JS, gzip: `/sign-in` 139.81 of 150 kB, **`/` 280.69**, `/settings/sync` 271.59, `/apps/[owner]/[repo]` 267.77, `/onboarding` 263.65, `/settings/appearance` 261.95, the other pages of the settings 258.24 and `/access-denied` 157.08 of 300 kB. It counts the first load only: with more than 100 apps, `/` loads about 14 kB more, as the builder of T-073 reports |
| Tokens, API contract | `tokens:check`, `api:lint`, `api:types:check` | pass | `FAILURES: 0`; 3 warnings of the contract, about redirects without a `2XX` answer |
| Dependency audit | `pnpm audit --audit-level high` | pass | No high or critical advisory. The moderate one is in section 6 |
| Web vitals | `pnpm test:lighthouse` | pass at 23467b6; not in the full run | `/` with the empty shell of that time, median of 5: performance and accessibility 100, LCP 0.91 s, TBT 14 ms, CLS 0. One of the five had a TBT of 2,099 ms. The author of 5f639f8 ran it again on a branch that holds T-034, T-035 and T-112: exit 0, no values reported. The author of 52a78e5 ran it at abcc1cd, before T-073: exit 0, performance and accessibility 100, LCP 758 to 792 ms. **No valid measurement exists for the page of today:** a trial with 50 apps ran on a loaded machine and before the toolbar, and ended with exit 1 because of `ERR_NETWORK_CHANGED` |
| Load | `pnpm test:load` | **exit 1, as expected**, at 23467b6 | No load test exists yet (T-065, T-129). The proof of the harness passed |
| Leftover stubs, M0 | `pnpm stubs:check M0` | pass | Exit 0 |
| Leftover stubs, M1 | `pnpm stubs:check M1` | pass | Exit 0. All tasks of M0 and M1 are done, so CI runs it with `M1` |
| Specification | `orchestrator.py check specification`, `orchestrator.py validate` | pass | Exit 0 |
| Secret scan | gitleaks | pass in T-003 and T-140 | Exit 0 at 79c8f6c, no leaks at 75db5cb. Not run on the later commits; the CI job has not run yet |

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
| 23a7cda | 3145 | 3396 at 5bb9915, the same files, by the author of the fixes. In the first run 9 integration files failed, because Docker was slow | not run | not run | `build` without warnings |
| effcb73 | 3192 | 3476 | 284 | 41 | Branches 94.59%, 41 critical files |
| 4658516 | 3278 | 3586 | 308 | 41 | Branches 94.61%, 41 critical files |
| 1c0da17 | 3333 | 3719 | 386 | 41 | Branches 94.74%, 48 critical files |
| c5d5527 | 3333 | 3719 | 386 | 41 | `test:system` 39. Branches 94.74%, 48 critical files |
| 4b591bb | 3402 | 3795 | **13 of 14 files failed**, Docker was slow | 41 | The coverage run after it includes the same tests and passed. Branches 94.78%, 48 critical files |
| 9569f5f | 3490 | 3883 | 393 | 41 | Branches 94.85%, 49 critical files |
| 5106b81 | 3513 | 3942 | 429 | 41 | `test:system` 40. Branches 94.90%, 49 critical files |
| 1d0ac5c | 3570 | 3999 | 429 | 41 | Branches 94.99%, 49 critical files |
| 015ec34 | 3632 | 4061 | 429 passed, **but 2 of 16 files failed** while removing containers, Docker was slow | 41 | Both files passed in the coverage run after it. Branches 95.05%, 49 critical files |
| 7c8273e | 3712 | 4141 | 429 | 41 | `test:system` 40, e2e 26 (4 skipped), a11y 7, visual 4. Branches 95.17%, 49 critical files |
| aef12f2 | 3727 | 4186 | 459 | 41 | `test:system` 43, e2e 26 (4 skipped), a11y 7. Branches 95.17%, 56 critical files |
| 550b2da | **5 of 3820 failed**, 3820 in the repeat | 4300 | 480 | 41 | `test:system` 43, a11y 7, **e2e 4 failed, twice**. Branches 95.19%, 56 critical files |
| 256aa22 | 3981 | 4472 | 491 | 41 | **`test:system` 1 of 45 failed**, e2e 29 (16 skipped), a11y 14, visual 4. Branches 95.35%, 60 critical files |
| 9b98ca4 | 4050 | 4541 | **19 of 21 files failed**, Docker needed more than 280 s | 41 | The coverage run after it includes the same tests and passed. e2e 80 (16 skipped), a11y 14, visual 4. Branches 95.27%, 60 critical files |
| c473f74 | 4069 | not run | 491 | not run | |
| f892c5e | 4091 | **failed twice**, Docker was slow: first 2 of 185 files, although all 4597 tests passed; then 20 of 185 files | 506 | 41 | **e2e 3 failed**, 95 passed, 16 skipped. a11y 16, visual 4. `coverage:branches` and `coverage:critical` failed as well, because a failed run writes no coverage |
| b8bf6dc | 4165 | 4671 | 506 | 41 | **Every check green in one run.** `test:system` 62, e2e 108 (18 skipped), a11y 16, visual 4. Branches 95.32%, 63 critical files |
| b1ccff5 | 4165 | 4693 | 528 | 41 | Every check green at the first attempt. `test:system` 62, e2e 111 (18 skipped), a11y 16, visual 4. Branches 95.32%, 65 critical files |
| 564c2de | 4175 | 4704 | 529 | 41 | Every check green at the first attempt. `test:system` 62, e2e 111 (18 skipped), a11y 16, visual 4. Branches 95.32%, 65 critical files |
| 3630337 | 4278 | 4843 | 565 | 41 | Every check green at the first attempt. `test:system` 65, e2e 111 (18 skipped), a11y 16, visual 4. Branches 95.43%, 69 critical files |
| cfe73ba | 4534 | 5127 | 593 | 41 | Every check that ran was green; `coverage:diff` did not run. `test:system` 71, e2e 122 (28 skipped), a11y 17, visual 4. Branches 95.73%, 69 critical files |
| 83538c0 | 4947 | 5559 | 612 | 41 | Every check that ran was green; `coverage:diff` did not run. `test:system` 83, e2e 122 (28 skipped), a11y 17, visual 4. Branches 96.40%, 69 critical files |
| 3a2c971 | 5239 | pass, number not reported | 919 | pass | **e2e 1 failed**, 121 passed, 28 skipped. `test:system` 83, a11y 27, visual 4. Coverage of branches and critical files, build, size (`/` 259.85 of 300 kB), API checks and audit passed; `coverage:diff` did not run |
| cb25011 | 5252 | 6317 | 1065 | 41 | **e2e 1 failed**, 124 passed, 34 skipped, all of them in `harness.spec.ts`. `test:system` 83, a11y 27, visual 4. Branches 96.81%, 86 critical files. Build, size (`/` 259.85 of 300 kB), API checks, tokens, stubs of M0 and M1, and audit passed; `coverage:diff` did not run |
| 16c7027 | 5308 | **1 of 6485 failed** | **1 of 1177 failed**, the same test | 41 | `test:system` 83, e2e 134 (34 skipped), a11y 38, visual 4. `coverage:branches` and `coverage:critical` failed as well, because a failed run writes no coverage; `coverage:diff` did not run. Build, size, API checks, tokens, stubs and audit passed |
| ee6028b | 5321 | 6608 | 1287 | 41 | **Every check that ran was green;** `coverage:diff` did not run. `test:system` 87, e2e 134 (34 skipped), a11y 38, visual 4. Branches 97.01%, 86 critical files |
| 9031c21 | 5413 | 6813 | 1400 | 43 | **Every check that ran was green;** `coverage:diff` did not run. `test:system` 87, e2e 191 (34 skipped), a11y 42, visual 4. Branches 97.15%, 88 critical files. Build, size, API checks, tokens, stubs of M0 and M1, and audit passed |
| 97cb7f9 | 5477 | 7102 | 1625 | 43 | **e2e 3 failed**, 203 passed, 34 skipped. `test:system` 87, a11y 42, visual 4. Branches 97.26%, 91 critical files |
| 5468477 | — | — | — | — | **Stopped by the coordinator, no result.** Only the installation, the tokens, the stubs, the API checks and the audit had ended |
| 40ea1c8 | 5710 | 7567 | 1857 | 43 | **e2e 1 failed**, 345 passed, 38 skipped. `test:system` 87, a11y 57, visual 4. Branches 97.40%, 91 critical files |
| 698ddac | 5788 | 7675 | 1887 | 43 | **Every check that ran was green;** `coverage:diff` ended with exit 1, because `diff-cover` is not installed, so it did not run. `test:system` 87, e2e 397 (38 skipped), a11y 61, visual 4. Branches 97.43%, 91 critical files. Build, size, API checks, tokens, stubs of M0 and M1, and audit passed |

The logs do not name their commit. For the runs from effcb73 to 015ec34, and for b1ccff5 and 564c2de, it comes from the time of the run and of the merge.

**The e2e failure at 3a2c971,** as the coordinator reports: `theme.spec.ts:205`, a page without JavaScript, in Chromium. The cause is not proven. The reading so far: containers that started gave `ERR_NETWORK_CHANGED`, and `tests/e2e/support/navigation.ts` takes a script that switched-off JavaScript blocks for one that failed to load. The helper was changed in 30dd47c. In the run on cb25011 this test passed.

**The e2e failure at cb25011:** `sign-out.spec.ts:104`, "Back shows nothing of the owner", in Chromium. The recording shows `net::ERR_NETWORK_CHANGED` for `GET /` during the first "Back", before the sign-out. So the test did not reach what it checks, and it says nothing about the sign-out. The cause: the browser container shares the network of the computer, so containers that start or stop end its connections. Fixed in a1519a9: the browsers now have a network of their own and reach this computer only through a proxy in the process of the test. The run on 16c7027 was hit by the same cause (below).

**The failure at 16c7027:** `host-check.test.ts`, "a production page runs without a CSP violation", in both runs that contain it: `net::ERR_NETWORK_CHANGED` at `/sign-in`. This test started its own Chromium on the network of the computer, so it lost the page when a container started or stopped, as at cb25011. It says nothing about the CSP. Fixed in c3bd499: it uses the browser container too. As the builder reports, 2 of 4 runs of 20 repeats failed before the fix, and 60 of 60 repeats passed after it, while networks and containers came and went.

**After the run on ee6028b**, and first in the full run on 9031c21, came 0d5b6a4 and 4b97d8d (T-119), 707b764 (T-047), 5a36795, 42d08c1, cc0c101 and dfe424c (T-053), and T-064. cc0c101 repairs a test of T-053 that fails by chance in about 4% of the runs, as its builder reports.

**The three failures at 97cb7f9,** all in WebKit:
- `hide-app.spec.ts:37` at 768 and 1440 px. The test loaded the page again before the request of "Undo" had an answer, and the reload ended it. It waits for the answer now (d489b92).
- `overview-table.spec.ts:388`. The test measured before WebKit had scrolled. Behind it was a real fault, for a reader with Safari: if the late part of a long list came right after a focus, the page never scrolled to it. Both are fixed (fe49942, d1f06d3).

**The failure at 40ea1c8:** `sign-out.spec.ts:157`, "another tab loses access at its next request", in Chromium. The browser itself had asked its autofill service (`content-autofill.googleapis.com`), and the guard of the tests counts every refused address as a fault of DevBoard. Since f8fffef it does not count this one address if the browser asks. It still counts it if a page asks.

**The three e2e failures at f892c5e,** fixed in 62a825c:
- "The owner is signed in through GitHub, once for all tests" failed in Firefox (13 instead of 7) and in WebKit (19 instead of 7), because the sign-out tests sign in themselves and were in the same count.
- "A violation of the policy is seen in every engine" passed its limit of 60 s in Firefox. Afterwards it passed 12 of 12 times, so it was probably only slow. The limit is now 180 s.

**The failures at 550b2da:**
- `pnpm check`: five tests or hooks exceeded their limit of 20 s or 10 s while the disk was busy, in `app-key`, `route-inventory`, `diff-branches` and `register` (two). The repeat was green without a change. The limits are now 60 s (71e2fd6).
- `test:e2e`: 4 failed, 22 passed, 4 skipped, in both full runs. A run of only the stack tests between them passed (12). Cause: `ERR_NETWORK_CHANGED` in Chromium, fixed in bdf4664.

**The three failures at 5188e65** each passed the limit of 5 s on a loaded machine: "filters 200 apps" (5182 ms), "the sheet closes on Esc…" (5318 ms) and "the limit is 1 MB of UTF-8…" (5043 ms). Alone they take 0.4 to 0.9 s. The limit was then set to 20 s (52c9f3d). The third can still fail, because the product itself gives up on a Markdown file after 5 s.

**Not run:**
- Every CI job on GitHub, and `coverage:diff` on this branch (`diff-cover` is not installed here).
- Anything against the real GitHub: the sign-in, `github:register`, and the comparison with the fake (T-136).
- gitleaks since 75db5cb.
- ssh between two machines, or on macOS. The `ssh -L` line was tried with a real ssh on one machine.
- A screen reader, a touch device and a real phone.
- The product's screens in WebKit, and in Firefox apart from single checks by hand. All committed browser tests run in three engines; which parts they cover is in the row "E2E" above. The other parts of S0, S0b and the shell, and `InboxItem`, were tried only in Chromium.
- A valid measurement of `test:lighthouse` on merged code with the table of the overview, and the proof of `test:load` on merged code.
- The owner menu in forced colours, and the back/forward cache with a real cache in Firefox and WebKit.
- The end of the notice after "Sign out everywhere" by waiting 60 seconds, and two answers that cross in one browser (section 6).
- `test:sim` on merged code: the simulation of T-150 is on its own branch and is not green. `db:after-restore`: its files come with a later task.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001, T-003, T-021, T-023, T-024, T-027, T-140 and T-151 have built the first part. "Pull request checks" still needs a run on GitHub, T-138 and the E2E tasks |
| NR-020 | partly | Wrong settings stop each process. A fresh clone started with production settings and answered through the proxy (T-152). The clean-machine test (T-132) is open |
| NR-024 | partly | TLS from `web`, `migrate` and `worker` to PostgreSQL, refused connections without TLS, the rights of the runtime role and "No open port" are tested. The test of all connections was red on 256aa22 and is green since 6bae3cc. `backup` (T-121) is open |
| NR-008 | partly | Sign-in, sessions, their limits, the owner check, the CSRF check, the route inventory, the sign-out of one session and the endpoint of "Sign out everywhere" are tested. Open: the button (T-154) |
| NR-009 | partly | Body limits, strict input, the rate limits of routes and pages, one trusted proxy, and requests from other sites are tested. So are the `Host` check and the limits of bodies on a production build (T-011), and slow and large bodies at the reference proxy (T-160). The webhook route is built and tested, also on a production build (T-102). Open: real deliveries (T-136). Requests with `Upgrade: websocket` are fixed at the proxy (90d84b3) and in `web` (bc351d0) |
| NR-010 | partly | The pipeline passes "XSS fixture set" and "Images" for Markdown, and "Limits" without the YAML case. "A new pipeline version" is tested in the store and in the sync (T-051, T-053) |
| NR-014, NR-023, NR-017 | partly | The logger, the console guard, the recorder of the eight security events, and the migrations with up, down, up are tested. The log test over all containers (T-120) and the schemas of later tasks are open |
| R-008 | partly | The purge itself, its errors and its races with a sync are tested (T-066, T-068), and so is the repeat of a failed clean-up (T-058). Open: a fork or an archived repository that is taken back (T-067, question 24), the dialog and the list of purged apps (T-105) |
| R-007 | partly | The API is tested (T-064), and hiding with Undo from the table, the page of an app and the command palette in three engines (T-077, T-078, T-106). Open: the cards (T-075), the list of hidden apps (T-105), and the places that do not exist yet |
| R-010 | partly | The wide and the compact table are tested in three engines (T-073). Open: the cards below 768 px (T-075), the summary strip and the empty and the failed state (T-074) |
| R-005 | partly | The import, its end, its errors and its continuation after a killed worker are tested (T-060). **The 2 minutes for 100 repositories are not met** on merged code: 126 and 127 s against the fake GitHub. Open: the page (T-063) and the time (T-065) |
| R-006 | partly | New grants, revoked access, new names and an App that was removed are tested (T-058, T-060). Open: the real GitHub, and question 17 |
| R-016 | partly | The search is tested in three engines (T-076). Open: the cards (T-075) |
| R-017 | partly | The header of the page is tested (T-078). Open: the tabs (T-079) and the links of `.devboard.yml` (T-080) |
| R-024, R-026 | partly | The contributors, the closed items and the daily snapshots are stored (T-088). Open: the panels (T-090, T-091) |
| R-035 | partly | The intake of deliveries is tested, also with a real worker (T-102). Open: real deliveries (T-136) |
| NR-013, NR-016 | partly | Tables, deletion by foreign keys, planner samples, the order of locks, and jobs that store only IDs and codes are tested. The work of the jobs, the purge and the deletion itself are open |
| R-039 | partly | "Nothing writes data back" is proven for the lock, a heartbeat, a sign-in and the last use of a session. Each other writer proves its own case |
| R-036 | partly | The global age is in the top bar (T-099), and the page of an app shows its own (T-078). Open: the sync center and the stale banner (T-101), and question 26 |
| R-001, R-002 | partly | The sign-in, S0 and S0b are tested against the fake GitHub, also as a round trip in Chromium. So is the request for GitHub's account picker (T-171). Open: the real GitHub |
| R-003 | partly | `github:register` works against the stand-in. The installation is checked at run time (T-058), and the return from GitHub and the step Connect are built (T-059, T-061). Open: the real GitHub (T-136), and the message in the sync center (T-101). Tokens with other permissions than the four are discarded (T-042) |
| R-011, R-013, R-015 | partly | The rules are tested as functions. So are the query (T-071) and the breakdown of the score (T-072, component only). The table and its toolbar are built (T-073, T-076). Open: what follows the order in the cards (T-075) |
| R-028 | partly | `InboxItem` meets the 16 px with new skeleton heights, which the approved text does not have yet (section 7). The page (T-095) is open |
| R-033 | partly | One worker at a time, take-over, shutdown, heartbeat, registered queues and the record of stops of over 10 seconds (T-039) are tested, the take-over also with two real processes (T-056). Open: the case with 50 apps (T-150) |
| R-038 | partly | The sign-out from the owner menu is tested in three engines. Open: below 768 px (T-154) |
| R-041 | partly | Light, Dark and System without a flash, a second tab and refused cookies are tested in three engines. The choice in Settings is built (T-104). Open: the previews in the tiles |
| R-042 | partly | All nine events can be stored, and the browser route works. The sign-in, the syncs, the imports and the budget store theirs; the overview stores `overview_viewed` (T-073). The reconcile stores `github_connected` (T-058). `inbox_item_opened` has no producer yet |
| R-044, NR-019 | partly | The shell and the command palette are tested (T-034, T-106). Open: the inbox behind its link, the shortcuts (T-107) and the error pages (T-108) |
| R-045 | partly | The interval, the budget, the state of the webhooks and the density are in Settings (T-104). The table of the overview uses the density (T-073). Open: the "Setup guide" (question 10) |
| R-046 | partly | The endpoint, its races with a sign-in, the notice and the event are tested, with two browsers in three engines. Open: the button and its states (T-154), and the rare case of a new sign-in in the same browser (see "For the user") |
| NR-002 to NR-004 | partly | The tools for bundle size, web vitals and load work. Only the bundle size covers real pages; T-129 and T-065 measure the rest |
| NR-011 | partly | TLS at the proxy is tested (T-152), and the CSP with a nonce, the security headers and the `Host` check on a production build (T-011). So are a foreign host and `TRACE` at the reference proxy (T-160) |
| NR-012 | partly | The outbound wrapper meets its table, "Redirects" and "Slow and hanging services". The sign-in and `github:register` use it |
| NR-007 | partly | Sealing and opening the App key are tested on functions, and the start of a real `worker` process with an unsealed, a wrong and a changed key. No table and no log line holds a token or the App key (T-042) |
| NR-018 | partly | The catalogue, dates and ages are tested. Most screens are open |
| NR-015 | partly | `/healthz` and `/readyz` are tested, also through the proxy of the test stack. The error pages (T-108) are open |
| NR-001, NR-025 | partly | The components have state tests in both themes, and the browser harness exists. Tests of the screens (T-122 to T-124, T-128, T-142) are open |
| All other requirements | open | No task that proves them is done |

## 4. Design system conformance
- Hardcoded visual values found: none in a manual look at the two files under `app/`. Since T-002, lint checks TypeScript files. It does not check CSS files.
- Components built: Button, Badge, Input, Label (T-006); Select, RadioGroup, Switch, Toggle, ToggleGroup (T-007); Dialog, AlertDialog, Sheet, Popover (T-008); Table, Card, Alert, Breadcrumb (T-009); Kbd, Separator, Skeleton, Avatar (T-143); Form, Tabs, Collapsible, Progress (T-144); DropdownMenu, Tooltip, Command, Sonner (T-145); Sidebar, ScrollArea, Chart (T-146); `DateTimeText`, `RelativeTime` (T-017); `EmptyState`, `FreshnessIndicator`, `StatusBadge`, `NeedsAttentionBadge`, `FirstTimeBadge`, `Prose` (T-036); the parts of S0 and S0b (T-030); `AppShell`, `BottomTabBar`, `NavCount` and the progress bar of a page change (T-034); `InboxItem` and its skeleton (T-093); the theme menu, the theme tiles and the choice of density (T-035); the owner menu with the sign-out (T-112).
- Additions that the design system does not list: `icon-xs` and `icon-lg` of Button, `SearchInput`, `DialogBody`, `SheetBody`, `AlertDialogBody`, `RelativeTime`, and the icons for "Not synced yet", "Sync status unavailable" and the toasts. See section 7.
- Differences from the standards in T-036: `FreshnessIndicator` replaces the `data-slot` of `Badge` and recolours it through classes; four properties are booleans, as the approved design asks. 200% text and text spacing are not tested.
- Differences in T-093: the dismissed state comes from the item, not from a property, and `isLeaving` is new. The link of the title has no visible external icon, "Restore" is a button with an icon only, and a cut title cannot be read in full on the page.
- Differences in T-034: `BottomTab` takes `badge` instead of `count`. With all slots filled, a long repository name is still cut at 768 px.
- Difference in T-035: the theme tiles show icons instead of small previews (section 5).
- Difference in T-112: "Keyboard shortcuts" is not in the owner menu yet; T-107 has to add it.
- Visual regression: the harness runs, but there are no pictures of the product yet (T-128).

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
| T-011 | Extra file `app/api/_route/define-route-signature.test.ts`; changes in `eslint.config.mjs` with its test, and in `tests/e2e/theme.spec.ts` | The limit of 800 lines; the headers read `NODE_ENV`; the stand-in for `proxy.ts` is no longer needed | open |
| T-011 | The address `/_global-error` answers 404 | Every cache could keep this page of the build for a year (review) | open |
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
| Security fixes | Changes in files of T-010, T-014, T-015, T-022, T-024, T-028, T-029, T-030, T-032, T-036, T-041 and T-093, and in tests of T-002, T-015, T-018 and T-023; new file `lib/github-addresses.ts` | Findings of the reviews | Coordinator, who gave the task |
| T-023 | One worker for all browser tests; the test browser does not check Caddy's own certificate; changes in `tests/system/support/stack.ts` of T-022 | Owner, database and fake GitHub are shared; `tests/system/` checks the certificate | open |
| T-024 | **`.size-limit.js` instead of `.size-limit.json`** | The file names change with every build, and the JSON form cannot follow them | open |
| T-024 | **A load test may leave out up to 5% of its requests.** At first none was allowed, and a proof run failed on a busy machine with four left out. The time limits are unchanged | 5% is the share that p95 allows to be slow | open |
| T-024 | Sizes are measured with gzip level 9; the server sends level 6, about 0.3 kB more per page. Parts loaded on demand do not count | No document names either (section 7) | open |
| T-027 | Extra file `tests/integration/factories.test.ts`. The fixture uses `signInWithLock`, which plan §4.2 keeps for the real sign-in | The proof needs PostgreSQL, and the lock refuses other writes before the first sign-in | open |
| T-029 | Changes in the route kit, the inventory and `sessions.ts`. An unknown query parameter is ignored, and the 10 minutes rest on the cookie and on GitHub | C-2; an unchecked account must not compile; RFC 6749 | Coordinator, for the kit and the inventory |
| T-030 | **No link "What is DevBoard?"**: no document gives the address of the README | The only known address holds a personal account name | decided 2026-12-29: no link; T-171 has removed the unused text (5e80bb3) |
| T-030 | No visible focus ring on the two headings that get the focus on load, except in forced colours. accessibility.md §2 allows no removal | Nobody can operate a heading | open |
| T-030 | S0b counts under the 300 kB of app screens, not the 150 kB of the sign-in page | A reading of NR-003 | open |
| T-034 | **The sidebar cookie is built as F-18 proposes, before you decided:** `devboard_sidebar`, `open` or `closed`, one year, not `HttpOnly` | The shell needs a name and a lifetime. Each is one constant in `lib/sidebar-state.ts` | open |
| T-034 | Extra files `lib/sidebar-state.ts`, `app/shell.css` and tests; changes in `app/layout.tsx`, `app/globals.css`, the catalogue and two tests. Links of the navigation do not load in advance | S0 stays under its limit; fewer session checks | open |
| T-035 | **The theme tiles show icons, not the small previews of ux-spec S5** | `theme.css` has the light values only on `:root`, so a light preview on a dark page would be dark. The rule `:root, .light` is missing in `design/tools/style-dictionary.config.mjs` | open |
| T-035 | **The cookies are built before you decided on F-18:** `devboard_theme` as it proposes, and `devboard_density`, which it does not name | The page needs a name and a lifetime. Both names are constants in `lib/preferences.ts` | open |
| T-035 | Without JavaScript, "System" is light, also on a dark screen. Other tabs hear of a choice through a `BroadcastChannel` | The approved text sets System by script only, and says nothing about other tabs | open |
| T-035 | Extra files `app/layout.test.tsx`, `features/settings/ui/preferences/theme-sync.tsx` and others; changes in the route inventory and in three tests | The root layout is now async | open |
| T-037 | One exception in the lock inventory for `platform/jobs/boss-database.ts`; extra file `tests/integration/support/jobs.ts` | pg-boss runs its own SQL; the limit of 800 lines | open |
| T-037 | The code of DevBoard ends a job that ignores its signal, 15 s after the deadline. The spike advised against it | pg-boss would store its own message | Coordinator, who asked for the code `timeout` |
| T-038 | Extra files `worker/run.ts`, `worker/context.ts` and test support; changes in the Compose files, and the mount planned for T-141 | Tests of start and stop; `worker` does not start without the authority | Coordinator, for the Compose files |
| T-040 | Extra file `worker/handlers/make-handler.ts`; one tick at every start; a lint rule against writes past `context.write()` | ADR-0004 asks for the tick, and no later task lists the file | open |
| T-042 | Extra file `platform/github/app-jwt.test.ts` | The test of the JWT | open |
| T-043 | Extra files `platform/github/schemas.test.ts` and `platform/github/gateway-hardening.test.ts` | Tests of the listed `schemas.ts`, and of the findings of the review | open |
| T-093 | Skeletons of 124 and 80 px instead of 160 and 96 | Measured, as A-SP3 asks. The widths of the list and the "standard fixture" are assumptions | open |
| T-112 | Extra files `lib/leave-owner-pages.ts`, `features/auth/ui/owner-menu.tsx`, `features/auth/infrastructure/owner-profile.ts` and browser tests; changes in the catalogue and in one test of T-034 | The full page load after a sign-out, and the data of the menu | open |
| T-112 | One sign-out event for each ended session, not for each request (4e40241) | A reading of NR-023 and R-038 | open |
| T-113 | An app ID that is not a UUID gives 422, although the contract allows any text; `rate_limit_hit` knows `primary` and `secondary` | No document lists the values | open |
| T-134 | Extra files for the pages and the manifest. The command wants a new folder outside DevBoard, does not edit `.env`, never repeats the exchange, and refuses to run without a terminal | No secret in the repository; an App that nobody confirms must not stay | open |
| T-140 | Fewer jobs than the title names: `db:check` runs in `contract`, `size` in `quality`, and e2e, accessibility and visual share `browser`. `ci-passed` sums all up. All jobs also run on `main` | One download of the browser image; the first push may go to `main` without a pull request | open |
| T-140 | `test:visual` runs in CI already; constitution §2 names it from M9 | It has tests since T-023, and the title of the task asks for the job | open |
| T-140 | Extra file `tests/unit/support/workflow-forms.ts` (1d63d84). Three steps keep `if: ${{ !cancelled() }}` | Seventh review. The condition only makes a step run after a failure | open |
| T-152 | Authority 10 years, certificate 1 year, renewal 30 days before its end by the health check of `db`. `COMPOSE_FILE` has a value in `.env.example`, so Compose reads no `compose.override.yaml` | No document names periods | open |
| T-152 | `db` keeps an authority that becomes valid within 2 hours; the server certificate has no such tolerance (3cb007c, ad41ab7) | A new authority cuts off `web` and `worker` until they restart. No document names a tolerance | Coordinator, who limited it to the authority |
| T-155 | **When a new sign-in in the same browser gets the lock first, "Sign out everywhere" answers 401 and ends no session.** Rule 4 of R-046, read literally, would end them all | The request came with a session that no longer exists, and "without a valid session: 401, and no session ends" is approved too. The eighth review advises to keep it | open |
| T-155 | Extra file `tests/e2e/sign-out-everywhere.spec.ts`; `isSessionActive()` of T-028 also accepts a transaction | The proof with two browsers; the second owner check must run under the lock | open |
| T-156 | Extra changes in `platform/db/migration-names.ts` and `tests/factories/index.ts`. The migration also fills `last_attempt_at` from `last_synced_at`, although the task says "adds two nullable columns and nothing else" | The check of the migrations needs the name. The last stored sync is the only attempt that is known | open |
| T-158 | When the first heartbeat or the first tick cannot be written, `worker` ends with 1 and starts again | A later attempt could end pauses of the new worker | open |
| T-159 | Extra tests in `tests/integration/health.test.ts`. Their two commits name no task | The review asked about `/readyz` | open |
| T-160 | Extra files `tests/system/compose.test.ts` and `tests/system/support/proxy-probe.mjs` | The probe sends its large bodies to the webhook now, the only path that may have them | open |
| T-160 | The proxy compares `Host` with the name of the TLS handshake, instead of a site for all other hosts. A client that names a foreign host in the handshake gets no connection and no 421. Port 80 has such a site | A site for all other hosts would need the port of `APP_URL` | open |
| T-160 | The limit for all paths other than the webhook is 80 KB; the task says "a little above 64 KB" | `web` keeps the exact limit and answers a body that is only just too large | open |
| T-171 | The start route of the sign-in reads its raw query, so the route inventory lists it beside the callback | Its contract has no 422, so an unknown value must give the ordinary sign-in | open |
| Size of commits | Most task commits are over the 400-line target of git-workflow.md, largely through tests | One commit per task | open |
| Standards | The authors of T-007 (all), T-009 and T-143 (security, api-design) did not open these standards | Said by the authors | open |

**Working decisions of the coordinator.** They let the work go on. **None is an approval by the user**, and each can still be turned:

| Decision | Built in | Row of a proposal |
|---|---|---|
| When the database is down, the owner check answers `500`, not `401` | dc18b14 | B-1 |
| The last use of a session is saved at most once an hour | dc18b14 | B-2 |
| A page above the limit of requests answers `500`, because a page of Next.js cannot answer `429` | ad555fd | F-22 leaves this open |
| `worker` waits at most 5 s for the lock on `instance_state`, like `web` | acb5eaf | F-11 |
| The sign-in callback checks its own query, through the option `rawQuery` of the route kit | 84314d1, merged in 1c0da17 | C-2 names the problem, not this option |
| Unit and component tests and their hooks have 60 s | 71e2fd6, before 52c9f3d | None needed |

## 6. Known issues & risks
**Files without coverage.** `tools/eslint-rules/{boundaries,index}.mjs` and `instrumentation.ts` run in child processes in some tests, which coverage does not see. The entry blocks of the coverage and stub tools run in child processes too. Vitest does not measure `tests/`, so the harnesses of T-023 and T-024 have no coverage.

**Advisory, moderate:** GHSA-67mh-4wv8-2f99 in esbuild 0.18.20, through `drizzle-kit` > `@esbuild-kit/esm-loader` > `@esbuild-kit/core-utils`. It concerns esbuild's development server. `drizzle-kit` is a development dependency. No fix was applied.

**Install scripts are off.** No package may run one. Six have a script and are kept off by name in `pnpm-workspace.yaml`: `@parcel/watcher`, `@swc/core`, `cpu-features`, `esbuild`, `protobufjs`, `ssh2`. Only the script of `protobufjs` was read; for the others the evidence is that the checks above work without them. The install fails when another package brings a script.

**Licences for the user to look at.** Facts only; no judgement was made. Both packages are installed by `pnpm install --prod`. T-022 found the first one in the image (18 MB). Nothing has been published. **k6 is AGPL-3.0.** The constitution and the architecture name it. It runs as a separate container for load tests and is not shipped, but the licence rule prefers MIT, Apache or BSD.

| Package | Licence | Pulled in by | In a production install |
|---|---|---|---|
| `@img/sharp-libvips-linux-x64` 1.3.5 | LGPL-3.0-or-later | `next` > `sharp` (an optional dependency of Next.js, for image optimisation) > `@img/sharp-linux-x64` | Yes, 19 MB of prebuilt binaries. On another platform or C library the matching sibling package is installed instead |
| `caniuse-lite` 1.0.30001835 | CC-BY-4.0 | `next` directly, and `next` > `styled-jsx` > `@babel/core` > `browserslist` | Yes, browser support data |

**Known limits of the merged code:**
- **The overview has no list below 768 px until the cards of T-075,** and shows nothing for an empty or a failed list until T-074 (T-073).
- **A long list can show empty space for up to 3 s (T-073).** With more than 100 apps, the code for long lists loads on demand. Until it is there, only the first 30 and the last 6 rows exist. After 3 s, or if it does not load, all rows show.
- **Rows can move when the order changes (T-073).** Only changes above the reader count since a80415a. An app that moves from above the reader to below still shifts the view by up to one row.
- **After a purge, unused people can stay until the next reconcile (T-066, T-058),** if the clean-up fails 5 times or the process ends right after the purge.
- **A `failed` purge event may have been committed (T-066):** the events know only `success` and `failed`. The line of the request log with the same `requestId` tells the two apart. T-121 must respect this after a restore.
- **Migrations and a broken connection (T-119, read and not tried).** After a silent break, PostgreSQL can keep the old session and its lock for a while, so a migration that is repeated too soon fails after 60 s. Run it again later. If the connection is lost during the COMMIT, the run can report a failure although the migration was applied. The next run finds it and skips it.
- **Lighthouse (T-024, T-170):** a run fails if the page lost a file, for any other error in the console, and since 437ccd5 also after one server error. It looks at a phone width, where the 50 apps of its page are hidden until T-075.
- **100 apps do not import in 2 minutes yet (T-060, R-005).** On merged code, 100 apps with 4 files each took 126 and 127 s. All numbers of this point and the next three come from a fake GitHub whose delays are assumed.
- **Measured on branches that are not merged (T-065):** 100 apps with 4 files each in 82 to 89 s, but **with 10 files each in 147 s**, which is over the 2 minutes too.
- **A repository with more than about 16,000 open issues cannot be imported (T-065, measured and calculated on a branch).** One with 20,000 failed at the limit of 270 s, each time. It does not hold up other apps. In addition, on merged code the daily full pass of a smaller one can fail (question 16).
- **The expected time of an import without room is too pessimistic (T-065, measured on a branch).** It says when the import itself has room again. Scheduled syncs finish most of the apps earlier: 6 seconds before the end it still said about 13 minutes.
- **Four apps whose files all reach the time limit of the Markdown pipeline pass the job limit of 270 s when they sync together (T-065, on a branch):** 173 to 323 s. All four still ended well.
- **After the GitHub App is replaced by another one, the data of all apps is deleted (T-058),** unless the owner has installed the new App already. DevBoard does not store to which App an installation belongs. T-105 warns the owner.
- **The connection error can stay after its cause is gone (T-059).** It ends only when an app syncs. If the app that failed is deleted or hidden and no other app syncs, it stays, and the setup does not go on by itself (question 28).
- **Taking a repository back can wait one sync interval (T-067, read and not tried),** if a reconcile starts just before.
- **The first snapshot of an app has no contributors (T-060, T-088),** and that day keeps the gap. Until question 25 is answered, contributors also stay unknown if there was no room for them after the import and nothing changes.
- **A burst of large webhook deliveries can lose some (T-102).** DevBoard reads 8 bodies at once and answers `429` to the oldest beyond that; GitHub does not send it again. The scheduled sync still finds the change. In a trial, 42 of 50 deliveries of 300 KB at the same moment were refused, and none of 50 with 70 KB.
- **DevBoard reads only webhooks in JSON (T-102).** GitHub can also send forms, and its documents do not say which form an App from a manifest gets. A form gets `400`. T-136 checks it.
- **The indicator in the top bar opens nothing until T-101 (T-099),** and an import that waits shows its progress without an age, also while the worker is stopped.
- **The page of a hidden, a purged or an unknown app answers with 200, not 404 (T-078),** because the answer has begun to stream. All three look the same.
- **A second "Back" can still show the page of an app that was just hidden (T-078, T-106),** if it was visited twice. "Undo" is lost if the owner signs out while a slow hide still runs.
- **After a new version is deployed, the search of an open command palette can stay away until the page is loaded again (T-106, not tried).** The plain list of entries still works.
- **One app can still get two syncs (T-053, T-064).** If the job of a refresh, an import or an unhide is already queued or running, the tick starts a scheduled sync of a due app too. It costs at most one extra sync. A manual item can then say "failed" although the app is fine.
- **A failure that does not count leaves the app due (T-053),** so it is tried every minute while that lasts. This follows R-032.
- **A sync that kills the worker is never counted (T-053),** because nothing is left to record it. The next worker starts it again without a wait.
- **An unhide without room in the budget waits for the next slot of the app (T-064),** although the message says "Syncing now".
- **Alerts (T-119):** by the letter of architecture §8, one failed sync among a few already fires `DevBoardSyncFailures`. A calmer form stands beside it as a comment. After an old app is hidden, `DevBoardSyncOld` can go on for up to 10 minutes.
- **`metrics.md` (T-116):** nothing stores `inbox_item_opened` (T-095) yet, so "Habit" does not see opened items of the inbox.
- **The browser container (T-170)** has no network of its own (0dd2412); the browsers reach this computer only through the proxy of the test. It works only with one worker of Playwright. WebKit in it cannot open a plain WebSocket to this computer; no test needs one. It was never tried on macOS.
- **The worker can give up its lock without need (T-038).** If its process stands still for over 5 s while a check of the lock is open, it takes the late answer for a lost connection and ends. That is the safe side, and costs one restart.
- **The budget can show 0 used requests before the first real reading (T-103, T-047).** The tick stores an empty first row, and `GET /v1/rate-limits` shows it like a reading.
- **A tick that fails before its freshness check leaves this minute out of the totals (T-115).**
- **Settings › Account is empty until T-154 and T-111** fill it (T-104). Its description already speaks of the connection, the sessions and the data. Settings › Apps has only its heading until T-105.
- **Wide tables in Markdown (T-164, two low findings, left for now).** Each box around a table is a region with the name "Table", so several tables on one page have the same name (axe: `landmark-unique`, moderate). Without JavaScript every table is a tab stop, also one that is not too wide.
- **Links after a new version of the Markdown pipeline (T-051).** A stored file that is rendered again without reading the branch gets relative links to the newest state of the default branch, not to the synced commit (ADR-0006), until the file changes. Reading the branch would correct this, but NR-010 says "without a request to GitHub". The user has not decided yet (question 6 below).
- **Three rare cases of two syncs of one app (T-052, named by its builder).** Two syncs with the same start time are both stored, and the last one stays. If the clock is set back between two syncs that overlap, the older result can stay until the next sync. If a newer sync stores exactly the same millisecond that was there before, the older one does not notice it.
- **Release notes that took too long to render stay missing for a while (T-052, T-051).** By the code of today, the next sync tries once more. If that fails too, they stay missing until the releases change, the daily full pass runs, or the renderer gets a new version.
- **A daily total can stay too low (T-114).** If the clock was ahead for a while, a day is added up too early. It is added up again before its events are deleted, and the higher number stays. If some of its events were deleted already and others came after that, the total is the higher number and not the sum.
- **`github:register` over `ssh -L`:** the unsafe line is fixed (0cd1ef1). What remains: once ssh has ended, any program on the owner's computer can take the port. If the owner opens the address then, or ssh breaks while the owner is at GitHub, that program can get the secrets of the new App. Only the printed text guards against this. The command was never tried with the real GitHub (T-136).
- **Below 768 px there is no sign-out before T-154.** The approved design puts it in Settings › Account. "Sign out everywhere" has no button at any width until then.
- **While a deletion or "Sign out everywhere" waits, new writers and some reads wait too,** 3.4 s in a trial (T-159, accepted after the review). One write longer than 5 s can still make it fail; T-052 measures the largest one.
- After a sign-out, other tabs keep showing the data of the owner until they navigate or reload (eighth review, low 3).
- When "Sign out everywhere" and a sign-in of the same browser cross, the new cookie can be lost. The owner signs in again, and the unused session stays until it expires (read, not tried).
- When the connection is lost during the commit of "Sign out everywhere", the log can say `failed` although the sessions have ended.
- While the authority of the database is not valid yet, clients refuse new connections, for 2 hours at most. A larger error of the clock makes a new authority at the next start of `db`.
- A foreign page can still use up the limits through opened windows and `same-site` requests (sixth review, low 4).
- The link Inbox of the shell and of the command palette leads to the plain 404 page of Next.js until T-095.
- "Sign in with another account" on S0b asks GitHub for its account picker since T-171. This was never tried with the real GitHub (T-136).
- **High, fixed in 83ceb8d and 83aa429: a request with `Upgrade: websocket` to an address without a route was never answered.** `next start` did not answer it, and Caddy waited without a limit. 1,000 at once were all held, without a sign-in. The fault is older than T-160, which built the fix.
- Low, open: `next start` started by hand, without the file that `pnpm start` and the image load before it (`platform/http/no-upgrades.ts`), still leaves such requests open.
- Low, fixed in 83ceb8d: other spellings of the webhook path got its large body limit at the proxy (T-160).
- `sign-out-everywhere.spec.ts` hung once during the build of T-171. In the full runs on cfe73ba, 83538c0, ee6028b, 9031c21 and 698ddac it passed in all three engines; in Firefox it once took 1.1 and 1.2 minutes. The cause is unknown.
- `/sign-in` has about 10 kB left of its 150 kB.
- After a new database authority, `web` and `worker` must be restarted. A copy of the whole volume `db-data` holds the private keys; `pg_dump` does not.
- An old worker can go on for up to about 10 s after a pause of its machine before it notices the lost lock (read, not tried).
- `boss.send` can need a second connection when its cache is empty (`platform/jobs/send.ts`, line 39). `web` sends jobs too since T-100. A test of T-064 shows that an unhide with one free connection neither blocks nor loses its job.
- One Markdown file can in theory end the whole worker, and then again at each start, so that all syncs stop (F-23). No real Markdown did it in about 270 runs. Files well below 1 MB can reach the 5 s: 250 KB took up to 4.7 s on the loaded machine, and hostile files of 100 KB passed it. Documents wait for each other.
- No service has a limit for memory or processes (F-17).
- The image holds the keys that Next.js writes for its preview mode at each build. The author of T-022 knows this from Next.js and did not look at the files (T-138).
- **`/` loads 280.69 of its 300 kB of JavaScript** before its cards and its summary strip exist, and `/settings/sync` 271.59.
- Alt+T does not reach the toasts while a dialog is open.
- Ten silent database connections can block the pool for up to 35 s.
- Every refused request writes one line, so a flood of requests also floods the log.
- With `TRUSTED_PROXY_HOPS=0`, one client can use up the reads and the sign-ins of all, and also block both sign-outs with 60 requests a minute (eighth review, low 4). The health checks have a counter of their own, which anybody can use up by calling them.
- pnpm prints its command line. A private key given as an argument is refused, but it is already on the screen.
- At 400% zoom an AlertDialog opens scrolled to Cancel, so its title can be out of view. Two stacked dialogs are not tested.
- A wrong key and a changed sealed file give the same message, because AES-GCM cannot tell them apart.

**Notes for later tasks**, from the finished tasks. IF-1 to IF-8 are items of `openspec/changes/implementation-findings-m0/proposal.md`, and the other letters are rows of `document-gaps-m0`. The user has decided none of them:

| Task | Note |
|---|---|
| Every task that creates or replaces a stub | Mark a stub with `@stub T-xxx`, the task that replaces it. That task removes the mark |
| Every task with critical code | `tools/coverage/critical-paths.json` lists it by path. If you create a file elsewhere, change the list. Stubs at these paths need 100% too, and an `ignore` comment for coverage fails |
| Every task with a route | Only `export const GET = defineRoute({ … })`, or the route inventory fails. Use `z.strictObject()` or `z.looseObject()`; `z.object()` throws at load. `serverTime` comes from the database, never from `new Date()`. A new path of the contract needs a group in `ROUTE_GROUPS` (`rate-limit.ts`). The kit does not refuse U+0000 in free text, which PostgreSQL rejects. Route tests with the real guards take their settings from `tests/integration/support/web.ts`, with another client address per test. A route that reads a body and then the data generation calls `requireOwner()` again after that, as `app/api/v1/usage-events/route.ts` does; `endAllSessions()` alone does not change the generation. No GET route may have a side effect, because repository text can link to it |
| Every task that writes | Every insert, and every update or delete without `.where(…)`, goes through `writeWithLock()` of `platform/db/instance-lock.ts`, or the inventory test fails. Order: lock, apps by ID, runs and items, people by ID, other children, jobs last. Never call GitHub inside. Prove both orders with `deletionFirst` and `writerFirst` (`tests/support/deletion-race.ts`), because the inventory does not see a wrong mode or order. An error after the callback has ended comes from the commit: the result is unknown. Keep writes short: today overlapping writes can keep a deletion waiting (DG-6) |
| Every page of the owner | Start the page, each layout and `generateMetadata()` with `await requireOwnerPage()`, imported under its own name. A layout alone protects nothing. `metadata` and `viewport` hold only fixed values. With a `loading.tsx` above it, a redirect and an outage answer 200. Import `ClientMessages` for texts beyond `common`, `shell`, `sync` and `time`, and name every namespace. A page with another sticky bar sets `--sticky-extra` in `app/shell.css` |
| Public pages | A layout in `app/(public)/` goes into `PUBLIC_SHELLS`. The inventory does not check public pages for data. Never send people on only because a cookie exists, or an expired one causes a loop |
| Every task with a security event | Use `recordSecurityEvent` from `platform/logging/security-events` with the ID of `requestIdFrom()`; any other text becomes `unknown`. Record `success` only after the commit |
| Every task that stores addresses from GitHub (sync tasks, T-092, T-094) | Check them where they are stored, with `allowedAvatar()` and `githubPage()` of `lib/github-addresses.ts`, and store `null` for a refused picture. The check in the row of the inbox is only the second line |
| Who marks a task done | The workflow test reads `specs/tasks.md`. M0 and M1 are complete, so `ci.yml` says `stubs:check M1`. **When M2 ends, it must say `M2`,** or `pnpm check` fails. The same happens at the end of each later milestone |
| Every change of the workflow (T-055, T-129, T-138) | A new form of a step, an action or a variable goes into `tests/unit/support/workflow-forms.ts` first, an action with its full commit and not only its name. A new job goes into `needs` of `ci-passed`. Both coverage commands need the lcov file of the same job and `fetch-depth: 0`. A direct push to `main` is not measured by `coverage:diff` |
| Updates of an action, PostgreSQL or gitleaks | **An update of an action, also by Dependabot, fails `ci-workflow.test.ts` until somebody has looked at the new commit and entered it in `workflow-forms.ts`.** Change `compose.yaml` and `tests/integration/support/container.ts` together, and `ci.yml` and `workflow-forms.ts` together. Dependabot updates neither digest of PostgreSQL |
| Every task with a migration (T-114) | Add its name to `platform/db/migration-names.ts`; use `tests/integration/support/schema.ts`. A new `bigint` column fails a test until somebody decides whether it holds an ID from GitHub (statistics 0). For the approved plain `DESC` write `.desc().nullsFirst()` |
| Every UI task | Server components call `useTranslations()`. Client components need `<ClientMessages namespaces={[…]}>` above them; an inner one replaces the outer one. A `Button` with `loading` or `aria-disabled` cannot be rendered directly by a server component. Submit buttons need `type="submit"`. A menu trigger needs `disabled`, because `loading` blocks only clicks. Import `toast` from `@/components/ui/sonner`, never from `sonner`; no lint rule checks it. Put each control and its `Label` in a box of their own, or a disabled control dims its neighbour's label |
| Every page | It needs a `main` with `tabindex="-1"`, the last place to which an overlay returns the focus. The shell brings it for the pages of the owner, so start them with one `h1`; other pages bring their own |
| Every form | `mode: "onTouched"` and `noValidate`; label, description, control, message in this order. `id` and `aria-*` go on `SelectTrigger`, `RadioGroup` or `Switch`. A `RadioGroup` needs `aria-labelledby`; check its focus after a failed submit |
| Every slot of the shell | Replace the component in `app/(owner)/_slots/<slot>.tsx`, keep its name and remove `@stub`. Some slots appear in several places at once. Sheets and dialogs go into `sync-center`, `refresh-action` or `shortcuts` (T-099, T-101) |
| Every browser test (T-122 to T-124, T-128, T-142) | Import `test` from `tests/e2e/support/test`, and choose `signed-in` or `signed-out`. All tests share one database that nothing resets, so J1 needs a plan for its second and third engine. A test that signs out signs in itself with `signIn()`, and calls `forgetOwnerState()` after "Sign out everywhere". Allow such a test at least 240 s, because one wait after a 429 takes 61 s. A test that holds a request with `page.route` must always settle it. In Radix menus wait until the next item has the focus before pressing Enter. `browser.newContext()` needs `watchPolicy()`. State the number of focus stops. The focus test does not see covers that are only positioned absolutely. Do not measure loading times here |
| Browser tests of the components | jsdom cannot prove contrast, sizes, the drawn focus, forced colours, reduced motion, scroll lock, sticky headers, 320 px, 400% zoom, or toasts over the focus. Axe reports `aria-hidden-focus` while a Select is open: pass `{ include: '[role="listbox"]' }`. It cannot measure chart text. Hear once with a screen reader that a form error, a returning toast and a link in `Prose` are read once. `loadScenario({ at })` sets the dates of the data, not the clock; `setClock` far from real time breaks sign-in |
| Component tests | `renderInTheme` and `focusOverrides` are in `tests/helpers/theme.tsx`. `TabsList` needs a stub of `IntersectionObserver`, as in `tabs.test.tsx`. Radix adds a hidden `select` to forms, so `getByRole("combobox", { hidden: true })` finds two. In RadioGroup tests hold the arrow key: `press(key, { delay: 30 })` |
| Users of `callApi` | `ApiError` means that the server answered with a problem, `NoAnswerError` that the result is unknown. The limit is 15 s; T-109 passes `timeoutMs: 45_000` (R-040) |
| Producers of usage events (T-047, T-053, T-058, T-060) | Pass the generation with which the work began, and call the port after the commit, never inside a transaction. It can wait up to 5 s. Durations must be whole numbers, or the event is lost with only a `warn` line. The app ID goes into the column `app_id` |
| Job handlers (T-047, T-053, T-058, T-088, T-089, T-114) | Keep the exported name and the type `MakeHandler`, and remove `@stub`. Pass on `signal`, write through `context.write()`, and throw `new JobFailure(code)` to choose a code. A job without fields has the payload `null`. Lint does not see a feature function that writes past `context.write()` |
| Users of Alert, Card, Avatar, Skeleton | `Alert variant="destructive"` requires `announce`. `CardTitle` requires `headingLevel`. An Avatar alone needs `aria-label`, and the caller adds `?s=` for twice the size. A Skeleton `block` needs a height, and its region `aria-busy="true"` |
| Every task that changes `proxy.ts` or `next.config.ts` | Never set `i18n`. Both `x-nonce` and `content-security-policy` of every page request are overwritten, or the client chooses the nonce. New imports of `app/layout.tsx` go into `PUBLIC_SHELLS` of the route inventory |
| The first task whose route in `web` queues a job | Check `platform/jobs/send.ts`, line 39: `boss.send` can need a second connection when its cache is empty, while the transaction holds the first (review of T-159) |
| Styles of every page | Keep `style-src 'self' 'unsafe-inline'` without a nonce. Nothing was blocked in Chromium. A nonce would block the scroll lock of the overlays, and `style` attributes in server HTML. Each client file in the root layout counts toward the 150 kB of `/sign-in`. |
| T-132, T-133 | Secret files must be readable for user 1000, the two files with database addresses also for 999. The sealed key has mode 0600, so set its owner. The root certificate of Caddy is `/data/caddy/pki/authorities/local/root.crt` in `proxy`. `TRUSTED_PROXY_HOPS` must match the number of proxies; a wrong number shows as early 429s. The operating guide needs `COMPOSE_FILE` without the proxy (F-14) and how to change a database password (F-16) |
| New folders and files at the root | `.dockerignore` lets in only listed names, so add yours there |
| T-061, T-104 and other lists with switches | Below 768 px leave 12 to 24 px between switches of different rows, or their 44 px areas overlap |
| T-108 (theme) | On pages where the theme script does not run, `ThemeSync` of the root layout sets the theme. `global-error.tsx` replaces the root layout: it needs its own theme handling and its own small way to the text `errorPage.unexpected`, without the whole catalogue |
| T-058 | T-042 is built: use `hasOnlyReadPermissions()` of `platform/github/tokens.ts` for the permissions of the installation. The check of ADR-0002 looks only at the token answer. According to the documentation of GitHub, that shows the requested permissions and not those of the App. `platform/github/` may not import `platform/seal`: take the key as a parameter. Give Octokit `{ request: { fetch: outbound } }`; its `RequestError` holds the address, so log it only through `platform/logging`. The key is `context.appKey`. The four permissions are in `READ_PERMISSIONS` of `tokens.ts`. An App registered at the stand-in is only handed out: sign-in and tokens belong to the fixed App 3001 |
| Budget of GitHub's limits | The exchange of `github:register` runs before any database exists, so it is outside the budget |
| T-048 to T-053 | The import must keep to the approved 600 requests per minute (ADR-0005). The fake enforces only 900, so it does not notice a faster import. A field that `graphql-schema.ts` lacks is refused; add it there. Decide whether `timeout` counts as a network error for the retry of NR-005. `latestPublishedAt()` of `features/portfolio/domain/status.ts` leaves out drafts |
| T-048, detail of the code | The REST reads ask for 100 items at a time. If an answer passes the 10 MB limit of the outbound module, the same range is read again 10 at a time, and then one by one (b3ca87e). ADR-0005 names no page size for this read, and the answer that is too large is still refused (NR-012) |
| T-049, T-052, T-053 | The place of the sync cursor waits for E-1 (`apps.last_synced_at` minus 10 minutes). Do not use the newest `last_activity_at`. GitHub cannot filter pull requests by date |
| T-051 | Only `documents.ts` may mark HTML as `SanitisedHtml`. `ref` is the commit SHA. Refuse files over 1 MB before the download. The source can hold U+0000, which PostgreSQL refuses. `renderMarkdown()` queues documents per process, so a hostile file holds it for 5 s. `RENDERER_VERSION` is 2. Only `worker` may call the pipeline. `renderer_version` is empty while nothing is rendered |
| T-052, T-084 | `releases` has the columns `renderer_version` and `warning_code` since T-162, with the types and the check of `repo_documents`. They are empty for existing releases. For release notes `ref` is the tag and `path` is empty |
| T-052 | **Measure the largest write transaction.** One write longer than 5 s makes "Sign out everywhere" fail, also with DG-6. Above about 4 s it needs a limit of its own. |
| T-053 | Call `applyAppSettings(tx, { appId })` right after `storeDocuments` on every stored sync. A gap in the approved plan, see IF-2. `appSync` returns two handlers, one per sync queue, with the same work. Choose a trigger code for an unhide: usage events know no `unhide`, and `manual` would count it as an on-demand refresh |
| T-054 | Record `import_completed` through `usage/record-event` when an import run ends (IF-3). Nothing in the database prevents two active runs, so build a guard. `send` returns `queued`, `joined` or `running`, never `null`. A joined job keeps its own payload, so whatever differs must be in a table |
| T-055 | Add `pnpm test:sim` to CI. The workflow test accepts it now that M1 is done, and demands it once M2 is. `failureAt` and `failingGroup` are pure functions, so a simulation needs no server. `partial-outage` fails issue lists from the moment it loads: import first with `portfolio-50` |
| T-058, T-066 | Delete people only after their items and contributor rows, or PostgreSQL refuses. A chain of renames can hit the unique name of an app. Jobs with the internal app ID stay up to about 25 hours after a purge (F-9). `installation-reconcile.ts` is on the critical list and needs 100% coverage |
| T-059 | `/github/setup` without a session has no answer in the contract (E-5). `/github/setup` allows only 303 and shares the counter of reads, so use the option `navigation` of the kit |
| T-059, T-060 | **No task starts pg-boss in `web`.** It needs `startJobs()` and `prepareQueues()` before the first send |
| T-060, T-100 | Queue jobs in the order of the app ID |
| T-061 | `/onboarding` has no shell, so it brings its own `header` and `main`. The dot grid is a constant in `product-preview.tsx` Call `reloadWhenRestored()` of `lib/leave-owner-pages.ts` there. Until T-061 a sign-in ends on a 404 |
| T-064, T-067 | ADR-0004 names no priority for an unhide, but ADR-0007 does: manual. Without one it gets 0 |
| T-066, T-105, T-109 | Set `locked` on the dialog while pending and `loading`, not `disabled`, on the action. Close it on success, and move the focus to the alert on failure. `AlertDialogAction` does not close by itself. After a purge set the focus in `onCloseAutoFocus` |
| T-073 | Use `<Table container={false} lines="two">` with `<TableHeader sticky>`; no ancestor may set `overflow`. `scope="row"` for the app name, `flagged` for the warning bar. Virtualisation is not tested. Replace the literal product name in `app/(owner)/page.tsx`. Check whether the frame around a focused row and the one around the app name are one too many. The browser sends `{ event, fields }` in camelCase and ignores a failure (also T-095). Set `--sticky-extra` for the header (also T-077) Nothing uses the density yet, so the 56 px rows of R-045 are unproven. Suggested, not tried: `in-data-[density=comfortable]:[--row-height:var(--table-row-height-two-line-comfortable)]` on the table. **About 42 kB of JavaScript are left for the whole page** |
| T-071 | `deriveStatus()` and `deriveAttention()` are ready; apply `.devboard.yml` first. Pass only open items, `hasSyncError` from §6, and `isCommunity` for everybody who is neither owner nor bot, deleted accounts included. Take the counts from the items, not from `lines`, which are empty for archived apps. The author of T-070 advises against sorting in SQL; if you do, name the collation `pg_unicode_fast`. A cursor beyond 200 apps needs a decision, because the score changes with time |
| T-072, T-076 | `lines` can be shown in the given order. Sort names with `compareCodePoints`, which must be exported first |
| T-077 | Sizes of the menu button: `icon-xs` in tables, `icon-sm` in the header of S3, `icon-lg` in cards and below 768 px |
| T-073, cards | `StatusBadge` and `NeedsAttentionBadge` need the messages `status`, `attention` and `overview`. Use `showReason` on a card. `iconOnly` of `FreshnessIndicator` requires `onOpen`; the caller switches it at 768 px |
| T-078 (S3) | Put the dates on a line of their own: in some time zones a wrapping row changes its height at hydration. `FreshnessIndicator` holds no date, so put `DateTimeText` beside it. Use `showSource` on `StatusBadge` |
| T-078, T-104, inbox tasks | `t()` prints `lastCommit`, `webhooksReceiving`, `time.waitingName` and `time.since` in UTC first. Use `ageText` and `DateTimeText`, or wait for `useIsHydrated()`. Do not use `ageText` for medians: it gives "1 d" for 31 h |
| T-079 | `value` and `onValueChange` on `Tabs` carry the URL. `TabsList` needs an `aria-label`, and `--sticky-extra` set to `--shell-tab-list-height` |
| T-081, T-084 and later panels | `EmptyState` needs a title and a sentence, but seven texts are one text (E-3). `Prose` needs `appDetail` and `common` in a client component. No text exists for the code `failed` of the pipeline (F-25) |
| T-085, T-136 | Checked by the coordinator on 2026-12-29 with two public requests: npm answers `/%40types%2Fnode/latest` with 200, so T-136 need not check it. The PyPI answers of `boto3`, `botocore`, `ccxt` and `tf-nightly` have 2.5 to 3.9 MB, below the limit of 10 MB |
| T-088, T-089 | Both must set the retry limit of their queue, because the default becomes 0 (F-5). ADR-0004 also wants `daily-snapshot` and `maintenance` at the start of `worker` when they are due. This is not built, and neither T-088 nor T-114 lists `worker/register.ts` |
| T-091 and the response time | One entry per day, `null` for a missing day. `status` and `message` carry loading, empty and error. Component tests must mock `clientWidth` and `clientHeight`. A page with charts loads about 388 KB in all |
| T-092, T-094 | Sort by `coalesce(ready_at, opened_at), id` with exactly the condition of the index `activity_items_waiting`. Keep the rule for waiting items equal to `isWaiting()` of `features/portfolio/domain/attention.ts`. A deleted author is `author: null`. Return only checked addresses (see above), and `isOverThreshold` from the API |
| T-095 | Put `InboxItem` in a `ul`, with a gap of 12 px below 768 px and none above; the same for 8 skeletons under `aria-busy="true"`. Client messages: `inbox`, `time`, `contributor`, `common`. `INBOX_SKELETON_HEIGHT` is only the estimate, so measure the rows. Confirm the assumed widths of the list. Use `NavCount` of `bottom-tab-bar.tsx` for the badge Links work only with `https://github.com`, because a component cannot know `GITHUB_WEB_URL`; browser tests need such addresses |
| T-097, T-098 | Without `onDismiss` or `onRestore` there is no button. Set `isLeaving`, remove the row after 150 ms (at once with reduced motion), then focus the next `[data-slot=inbox-item-title]`. Rows keep no state, so they can stay under an error A title without a link cannot take the focus: then choose the next focusable element of the row |
| T-099 | Call `useServerClock().observe(…)` for every answer, on mount, every 60 s and when the tab becomes visible |
| T-101 | "1 min 20 s" comes from `time.short.minutesAndSeconds`, not from `ageText` |
| T-103 | Theme and density are not in the API of the settings; they are only in cookies |
| T-102 | Give `defineRoute` the options `signatureHeader`, `isConfigured` and `verifySignature`, which returns a boolean. The kit records the refusals; do not record them again. Declare 400 and 429 for a slow body and for a read that gives way. Use `rawBody` itself, not `rawBody.buffer`. Repeat the trial with 60 stalled bodies on the real route. `webhook_deliveries` has no index on `received_at` (also T-114). |
| T-104 (theme, budget) | Read `readPreferences((name) => cookieStore.get(name)?.value)`, and render `<ThemePreference initial={theme} />` and `<DensityPreference initial={density} />` inside `ClientMessages` with `settings` and `shell`. The switch for single-key shortcuts is not built. Add an E2E test that chooses the density on the page. One column of theme tiles on narrow screens. `Progress variant="budget"` with `aria-valuetext`; the visible sentence names the 50% cap |
| T-106 | The search button belongs to the slot `command-palette`; use a compact one from 768 to 1023 px. The progress bar does not see `router.push()`, so use `Link` "Toggle theme" can call `choosePreference("theme", …)` of `features/settings/ui/preferences/browser-preferences.ts` |
| T-107 | **Add "Keyboard shortcuts" to the owner menu,** as ux-spec asks. For that, `features/auth/ui/owner-menu.tsx` belongs in the file list of T-107, where it is missing (section 7) |
| T-108 | `EmptyState` with `headingLevel={1}`, and the focus on that `h1`. `error.digest === "RATE_LIMITED"` marks a page above the limit. `error`, `not-found` and `global-error` may import only `react`, `next/link`, `next-intl`, `lucide-react` and `@/components`, `@/hooks`, `@/lib`, and not use `fetch`, `process` or `globalThis`. Pages outside the owner layout need their own `ClientMessages` |
| T-109 | Use `deleteWithLock(…, { timeLeftMs })`: `SET LOCAL transaction_timeout` alone does not move a running limit (F-12). Delete the job rows until none is left, because one `DELETE` left some in 8 of 300 runs (F-8). The pool ends a connection after 35 s, including the wait for the lock. If RF-4 allows more than 30 s, change `CHECKOUT_TIMEOUT_MS` or use a connection of its own. The race helper deletes jobs only once; the loop until none is left is yours. Check the owner again inside the transaction, after the lock, as `sign-out-everywhere.ts` does: `isSessionActive(tx, token, ownerGithubId)` accepts a transaction, and a second connection could block the whole pool. DG-6 would bring its table lock through `deleteWithLock()`; the deadline is then checked after both locks |
| T-110 | Build the limit of 2 waiting reads here, and record `rate_limit_hit` with the group `deletion_status`. The guard does not learn when a request ends. It needs a new read in `instance-lock.ts` that `plan.md` does not allow yet (F-10). The contract has no 401 or 403 for `GET /api/v1/instance/deletion/{deletionId}`, so requests from other sites still count there (section 7). If DG-6 is accepted: one more test, `running` while a deletion waits |
| T-111 | Call `leaveOwnerPages("/sign-in?deleted=1")` of `lib/`; the notice and its link are ready. `readOwnerProfile` gives the login, and `undefined` once the data is deleted. This notice needs no cookie, so do not set the one of "Sign out everywhere" |
| T-154 | Call `DELETE /api/v1/sessions` without a body. After 204: `leaveOwnerPages("/sign-in?signedOut=all")`. **After 401: `leaveOwnerPages("/")`, not `/sign-in`:** the owner sees the app if still signed in, and otherwise lands on S0. The approved scenario "The answer is lost" and the named test "Try again with a 401 goes to S0 without signedOut" still hold in their result, but the component test sees `/`. After 403, 429, 500 or no answer: the alert with "Try again". A 500 can take a little over 5 s, so keep the pending state and set no shorter limit. Block a second press: two at once give one 204 and one 401, and the notice is lost if the 401 comes first. In `tests/e2e/sign-out-everywhere.spec.ts` replace the `fetch` with the button, and check the focus on the notice. The texts `signOutEverywhere*` are ready. The notice ends at the next successful sign-in |
| T-154, T-106 | Reuse `useSignOut()`; it needs the messages `shell` and `common`. T-154 brings the only sign-out below 768 px |
| T-114 | Delete raw events in batches by `ctid`. The peak of the budget is a share from 0 to 1. Delete expired sessions; nothing does it yet. pg-boss cleans up its own jobs. Query the stored names, such as `fields->>'duration_ms'` (also T-116) |
| T-118 | Use `LoadStack` of `tests/load/support/load-stack`, and load the fixture before the first sign-in. The million usage events and run items are yours to add. `/purge` allows 5 a minute per address, so spread the load |
| T-118, T-121, T-129 | The fixture refuses a database whose name does not start with `test_` |
| T-121 | `db/after-restore.ts` is critical code, but its named test is a system test, which `test:coverage` does not run. Lint lets `db/` ask only for the configuration of `migrate`. Bundle the file in the Dockerfile as is done for `migrate`, because the image has no source. Mount `db-authority` read-only in `backup`, join the network `data`, and use `sslmode=verify-full`. Back up with `pg_dump`, never by copying `db-data`. A restore into a new volume makes a new authority, so restart the clients |
| T-124 | No size limit is left to set (T-024). Lighthouse cannot measure INP, so NR-002 leaves it to Playwright |
| T-122 | "Two browsers" can reuse the set-up of `tests/e2e/sign-out-everywhere.spec.ts`. A context from `browser.newContext()` needs its own route for the avatars and `watchPolicy()` |
| T-128 | `STANDARD_INBOX`, `INBOX_STATES` and `INBOX_TIME` are in `tests/fixtures/inbox-items.ts`. Pictures are made only in the pinned container, which needs Docker with `--network host`. Mask times that `web` writes itself |
| Browser tests of an offline page | In the test container `navigator.onLine` is false, because it has no network. A page that is switched to offline may then get no `offline` event in Chromium and WebKit (not tried). First check that the page counts as online |
| T-122 to T-124 | Check that each event arrives and that the queries of `docs/operations/metrics.md` give a value |
| T-096 | Use the rules of the query "Maintainer responsiveness" in `docs/operations/metrics.md` |
| T-111, T-154 | `app/(owner)/providers.tsx` answers every `401` of a query or a change with `/sign-in`. T-111 needs `/sign-in?deleted=1` and T-154 needs `/`, so both must fit in with it |
| T-065, T-129 | **The constitution wants `test:load` in CI from the end of M3, but only T-129 in M9 adds it.** The workflow test fails when M3 ends, unless one of the two texts changes. The front of Lighthouse answers only `localhost:43480`. Lighthouse and load need Docker, an installed Chromium and the fixed port 43480. One request per iteration, and always set `thresholds`: a load test without them passes whatever happens. `// @instance empty` gives an empty instance. Add app detail and `/inbox` to `lighthouserc.json`. The stack of Lighthouse is empty, but NR-002 wants 50 apps. Mix writes with reads. The fixture has no star history, release notes or documents. Use a quiet machine |
| T-132 | Wait until Caddy has made its root certificate |
| T-133 | Document sealing, rotation (a new file name each time) and the deletion of the plain key. Explain `github:register`: the question at its end, `ssh -t`, the `ssh -L` line exactly as printed (with the port alone it is unsafe), that ssh must stay open until the end, and otherwise: stop, delete the App and start again; the clean-up steps, a stranger as the shown owner, replacing an App, and turning the webhook on later. `.env.example` does not mention the command yet. Explain `COMPOSE_FILE`, the restart of `web` and `worker` after a new authority, and that the clock must be right before `db` starts. For "certificate is not yet valid" check the clock of the server first: up to 2 hours it ends by itself and comes only from the authority; beyond that a start of `db` makes a new authority, and `web` and `worker` need a restart |
| T-136 | Compare what the fake assumes: error codes and texts of GraphQL, permission for milestones, order of equal values, author of a deleted account, star pages, 404 bodies of the registries. A renamed repository is followed; use `redirect: "manual"` to see the 301. For `github:register`: does GitHub accept the loopback address, and an App without a webhook? Does its answer hold `owner.login`? Does the cookie survive the way back in Chrome, Firefox and Safari? Do the settings show four read permissions, seven events and "private"? Do the clean-up steps match? Try a second account too In `pg_stat_ssl`, `ssl = f` proves nothing while the `state` is `starting`. Under load, `tooltip.test.tsx` and the 5 s limit of the Markdown tests can fail |
| T-138 | Add `release.yml` to the workflow test. Look at the preview keys of Next.js in the image |
| T-153 | Store `blocked_until` and the `rate_limit` row in one transaction. The heartbeat ends rows of a killed worker. End a pause no earlier than its start, or the database refuses it. `specs/tasks.md` holds the rest, also the notes of T-043 to T-045 |
| Icons, robots, a sitemap, files in `public/` | List them in `PUBLIC_METADATA` or `PUBLIC_FILES` of `tests/support/route-inventory.ts` |
| Worker tasks | A connection held longer than 35 s, such as the lock of the worker, must not come from the shared pool. A write that waits over 5 s for a deletion fails and is repeated as a job. The runtime role cannot remove a queue or a schedule; a migration must. `joinWaiting` in `platform/jobs/send.ts` is our own SQL on `pgboss.job`, so check it at each upgrade of pg-boss |

**For the user:**
- **Pushing:** the user said on 2026-12-29 that finished work is to be pushed to git regularly. The repository on GitHub is public, so every push publishes the code, the documents and the history. `standards/git-workflow.md` allows pushes to a branch, but none directly to `main`. For `build/devboard` the user allowed the SSH key `github-personal`.
- **Decided on 2026-12-29: the guard in the nightly clean-up stays (T-114).** If no usage event and no daily total exists for the 14 UTC days before today, `maintenance` adds up and deletes nothing, except expired sign-ins. The totals of each night count, so an idle instance whose worker runs goes on cleaning up. Before the answer you were told "after more than 14 days without any activity", which was not exact. It helps against a wrong clock for one night only. The builder had added it without an approved text; it is in architecture §6 and R-042 now. In 6422f7c the guard also stopped the removal of expired sign-ins; b06ac05 fixed that.
- **Open questions.** None is answered. Until then nothing below counts as decided. Questions 16 to 31 are new on this list. The code already follows the recommendations of 1, 3, 17, 20, 21 and 26, as named assumptions that can be turned. For 6, 7, 24 and 25 the merged code stays without the recommendation. **No answer is needed at once,** but T-067 cannot be done before 24, and T-095 and T-098 need 29.

| No. | Question | Recommended, not decided |
|---|---|---|
| 1 | **The name of an app is still taken (T-053).** GitHub gave a new name to an app, but in DevBoard another app still has it, so the result of the sync cannot be stored. How does this count? No approved text says it | No failure of the app. DevBoard compares its list with GitHub (`installation-reconcile`) and tries the app again at its next normal slot, not every minute |
| 2 | **One sentence of ADR-0007 is behind the code (T-052).** "Late writes" says that a sync discards its result if `last_synced_at` does not fit its own start time. After the clock was set back, that would discard every result until the old time is reached again. The code (1dbff5a) discards only if that time was stored since the sync started. May the sentence change? | Yes. Draft: "It also discards them if `last_synced_at` is later than its own start time and is no longer the value that it read at the start, because then a sync that started later has stored. A later time that was there at the start comes from a clock that was set back, and does not count." |
| 3 | **When is the bar beside the attention score full?** The table (T-073) and the cards (T-075) need the answer | At the highest score among the visible apps |
| 4 | **What shows for an unknown number of open issues (T-071, T-073)?** Today it is 0 | "—", as for other missing values. The contract needs a field that can be null for that |
| 5 | **ADR-0006 step 4 does not mention the box around a table (T-164).** May it? | Yes. Draft: "The only `div` it leaves is the box in which a table scrolls. The pipeline adds this box itself, and its attributes are always the same: `role="region"`, `tabindex="0"` and the name "Table"." |
| 6 | **May a sync make one request for each app after a new version of the Markdown pipeline (T-053)?** NR-010 says that stored files are then rendered again "without a request to GitHub". ADR-0006 asks for links to the synced commit, which is not stored | Yes. The files themselves are still not read again |
| 7 | **Draw only the visible rows of the overview for every number of apps (T-149, T-073)?** The approved texts say only above 100 rows (NR-004, ux-spec S2) | **Changed on 2026-12-29; before, it was "yes, always".** No: leave it at above 100 apps, as T-073 builds it on its branch. The code for it, about 14 kB as the coordinator reports, then loads only for long lists, so the page is smaller for everybody with fewer apps, and "find in page" of the browser finds every app there. No approved text needs a change |
| 8 | **May the revocation of a token use the budget that is reserved for scheduled syncs (T-169)?** After "Delete all data" the worker gives its token back to GitHub with one request. ADR-0005 ("Guaranteed share") says that all other work leaves the reserve free. The code (`shares.ts`) lets this request use it, so that the token is gone within a minute | Yes, with a sentence for it in ADR-0005. Add one sentence to ADR-0007 too: if the worker restarts right after "Delete all data", it no longer knows the token, which then stays valid at GitHub for up to an hour |
| 9 | **"Refresh all" while the retry of one app runs returns that retry (T-100).** The other apps are then not refreshed. R-034 ("Twice in a row") and architecture §7 ("Repeated starts") say only that the matching run is returned | Mark a retry in the row of its run, so that "Refresh all" starts a run of its own. This needs a small change of the database |
| 10 | **Who writes the "Setup guide"?** R-045 shows this link in two texts about webhooks, but no task writes a guide. T-104 cannot meet that part of R-045 until then | A small task before the first release |
| 11 | **How does a freshness check count when no app is visible (T-115)?** Today it counts as passed in all five totals, which makes the value look better. R-043 says that `freshness_checks` counts every check | Do not count it |
| 12 | **What does Settings say when DevBoard's own request for the budget fails (T-104)?** The approved text is "Budget unavailable. GitHub didn't return a rate limit. …" (ux-spec S5), which blames GitHub | "Couldn't load the rate-limit budget." with "Try again" |
| 13 | **What does "Habit" count (T-116)?** The PRD (§6) counts the days with a sign-in (`session_started`). One sign-in lasts up to 30 days, so somebody who uses DevBoard every day can show 0 for weeks. The query already gives a second value, `days_with_any_action`: days with a sign-in, a view of the overview or an opened item of the inbox | Make `days_with_any_action` the official value. Nothing new is stored. It still misses a day on which you did none of the three |
| 14 | **What happens to a sync without room in the budget (T-150)?** ADR-0005 ("No room") says two things: "the app's next slot is at most one period away", and "the app keeps its place". The code moves the app to its next slot, so it loses its turn. In the simulation, apps got 36 to 56 minutes old under heavy load (120 webhooks a minute, "Refresh all" every 5 minutes and a star backfill). The target is 15 minutes | The due time stays as it is, so the app is first when there is room. With that, all these cases passed in a trial. Then a sync of question 1 needs an end of its own, or it would be tried every minute. A very large repository (about 9,900 open issues) is a problem of its own: in the simulation it makes other apps up to 156 minutes old with the rule of today, and up to 28 minutes with this recommendation alone. A second rule, on a branch only, kept them at 14 minutes: a sync that finds no room after 20 or more answers waits for its slot and goes to the end of the order. The large repository itself is then still never synced in quiet runs |
| 15 | **One cell of the table in ADR-0005 cannot hold (T-150):** 1 app, every 15 minutes, a pause of 3 minutes. It says 14.2 minutes. GitHub can start a pause only in answer to a request, and with one app that is its own sync. So 15.0 to 15.7 minutes cannot be avoided | Leave the pause out there, as you decided for the bold cells (Q-6). Without the pause the age is at most 12.9 minutes |
| 16a | **Who pays for the daily full pass of an app (T-150)?** Once a day DevBoard reads all open issues of an app again. In ADR-0005 ("Guaranteed share") this is paid from the part for scheduled syncs. For a repository with very many issues that part is too small: the pass fails, and from then on scheduled syncs store nothing. With 2,500 open issues this was seen in a trial, and with 100 issues with long discussions too | Pay for it from the same shared part as an import. If there is no room, read only what is new. Built on a branch only |
| 16b | **What shows for a repository that is too large even for that?** By the assumed delays this begins at about 16,000 open issues. Today such a sync fails each time | A text: "This repository is too large to read completely. New changes still sync." |
| 17 | **The GitHub App is removed and installed again: what happens to the data (T-058)?** R-006 ("The App is uninstalled") says that a `404` for the installation, while `GET /app` succeeds, deletes the data of all apps. ADR-0007 asks for the same `404` and adds "One failed request never deletes data". Neither speaks of a new installation | Keep the data, and remove only repositories that are no longer shared. So built. The cost: who shares only a few at first and the rest later loses the history of the rest |
| 18 | **Two approved lines do not fit `/github/setup` (T-059).** ADR-0003 (line 50) says: "No `GET` changes data, except the sign-in callback, which `state` protects." This address starts a check. Architecture §8 (line 406) allows it 300 calls a minute, although "Check again", which starts the same check, has 10 | Yes to both: name it as the second exception, and allow 10 a minute. The code still allows 300 |
| 19 | **All of 200 apps change several files at the same moment (T-150).** Then the data can be up to 20 minutes old, once. The target is 15. ADR-0005 says that its simulations leave out "hours in which many apps download files at once" | Accept it for a single wave, and name it in the plan |
| 20 | **Do the numbers on the status filters change while you search (T-076)?** The ux-spec (S2) says only "with its status icon and a count" | No, they keep counting all apps. So built |
| 21 | **Which heading shows when no app matches (T-076)?** R-013 says: "S2 shows "No apps match" with the active search and filter". The ux-spec (S2) has this sentence without a heading, and "No apps to show" as the heading for a list without visible apps | "No apps to show" as the heading, with the sentence "No apps match …" below it. So built |
| 22 | **`specs/plan.md` §4.2, line 120 (T-060).** It says that the import writes the first `metric_snapshots` and `star_backfills` row. As built, the first stored sync does it, because the numbers are known only then | Correct the line. New: "web \| Import: `sync_runs`, `apps` with their slot, the status, jobs", and "The first stored sync (worker) writes `metric_snapshots`, the first `star_backfills` row and its job" |
| 23 | **What does "Start import" say when nothing matches the choices (`409 no_visible_apps`)?** The text of this code is "There are no visible apps to refresh.", which is wrong for an import | The text that is already in `messages/en.json`, itself new wording: "No repositories match these choices. Include forks or archived repositories to import them." |
| 24 | **How does a purged fork or archived repository come back (T-067)?** R-008 says "also if it is a fork or archived". For that, DevBoard has to remember it until the import, but R-008 (for NR-013) also says that after a purge no table holds a row of it "except its ID in `excluded_repositories`" | A new table `readmitted_repositories` that holds only `github_repo_id`. This changes ADR-0007, one line of the architecture and the sentence of R-008. Ready on a branch |
| 25 | **When are contributors read again if there was no room for them (T-088)?** ADR-0004 (table, `app-enrich`) says "After a sync that found changes". In a model, 57 to 59 of 100 imported apps had none after 3 hours | New: "After a sync that found changes, and during the first two UTC days of an app also after every sync while its contributors are not known". Ready on a branch |
| 26 | **What does the top bar show while DevBoard syncs on its own (T-099)?** R-036 says "being synced" is "Syncing…", and "the top bar uses the oldest visible app". The oldest app is nearly always the next one to be synced, so the age would hardly ever show. The ux-spec (line 230) names "Syncing…" there for "Refresh all" | Show the age and its warning during automatic syncs. "Syncing…" shows only when the oldest app is in a run that you started or in its first sync, and at most 30 minutes after the start. So built. If a second "Refresh all" joins an older run, it does not show again |
| 27 | **ADR-0005, lines 70 and 72, describe the first sync differently from the faster way of T-065 (on a branch).** | Yes. Both texts are below this table |
| 28 | **When does the connection error end (T-059)?** R-003 and the contract (`lastSyncError`) say "until a sync succeeds". If the app that failed was deleted or hidden and no other app syncs, it never ends, and the setup stops before Scope | Count a failure only while its app exists and is visible. Both texts get the addition "or until no visible app has it" |
| 29 | **What does the inbox say while an app was never synced?** The approved text, "All caught up", would be wrong then | Heading "Not synced yet", text "DevBoard hasn't synced all your apps yet, so people may be waiting on you." Items that are known still show |
| 30 | **How does an owner write links in `.devboard.yml` (T-080, on a branch)?** R-012 names the links docs, demo, site, package and custom ones, but no text shows their form, and owners will write it by hand | The form below this table |
| 31 | **May DevBoard show a package that only has the same name (T-086, T-087)?** R-022 ("Detection") shows the package of a public app by its name alone: "`package.json` with a name" gives "the npm link and latest version show". With a common name, that can be the package of somebody else | Show it only if the registry names this repository as its source. An owner whose package names no source can set the link in `.devboard.yml`. This would change R-022 |

  For question 27, line 70. Old: "**Phase 1** (measured by FR-3 and G1): list the granted repositories, read metadata and file IDs by GraphQL in batches of 10, download the files, and read releases, open milestones, and open issues and PRs. The app is then usable." New: "**Phase 1** (measured by FR-3 and G1): list the granted repositories. For each app, read the repository and its releases by REST, and the default branch, the file IDs and the first pages of open issues and PRs in one GraphQL query. Download the files of the app at the same time. Only an app without a roadmap file also reads its open milestones. The app is then usable. If the query fails, the same sync reads its parts one by one."

  Line 72. Old: "**Estimate for 100 repositories in phase 1:** about 2 list requests, 400 blobs (4 files each) and 110 GraphQL calls. At the 600 requests per minute that the gateway allows, that is about 51 s. This is a calculation and has not been measured. A load test with a fake GitHub server must confirm it." New: "**Phase 1 for 100 repositories:** 2 list requests, 200 REST requests (repository and releases), 400 blobs (4 files each) and 100 GraphQL queries, about 700 in all. At the 600 requests per minute that the gateway allows, that is at least 70 s. Measured against a fake GitHub server with assumed delays: 82 to 89 s. With all 10 known files per app: 147 s. An app without a roadmap file needs 2 more requests."

  For question 30:

  ```yaml
  status: maintained
  links:
    docs: https://docs.example.com
    demo: https://demo.example.com
    site: https://example.com
    package: https://www.npmjs.com/package/example
    custom:
      - label: Status page
        url: https://status.example.com
  ```

- **Four assumptions were shown to you in plain words on 2026-12-29, without an answer yet.** Recommended: keep all four.
  - A (A-SP9): "10% of the apps" is rounded down, and is at least 1 app.
  - B (A-SP10): an app counts as failing from its first failed sync until its next successful one.
  - C (A-SP11): the G3 value leaves out checks made while more than 10% of the apps are failing. This can hide real lateness, so the README should show the strict value next to it. R-043 and T-133 ask for that already.
  - D (A-SP12): "Sign out everywhere" asks for no confirmation. If its answer is lost, the owner can land on the sign-in page without the notice.
- **Set on GitHub** (only you can): let the workflow run once, which needs a pull request; require a pull request, linear history, and the checks **`quality`, `security` and `ci-passed`**, with "branches must be up to date before merging". `ci-passed` covers all other jobs. Then read-only permissions for workflows, and approval before those of outside contributors run.
- **"One approval" (git-workflow.md) cannot be met by an owner who works alone,** because nobody can approve an own pull request. From memory, not looked up: private repositories on the free plan have no branch protection and a monthly limit of free minutes.
- **CI needs an estimated 25 to 40 billed minutes per run.** The basis is about 14 minutes on this machine. The cheapest cut is to run `system` only on `main`; faults would then appear after the merge.
- **`test:load`:** the constitution wants it from the end of M3, T-129 adds it in M9. One of the two texts must change before M3 ends.
- **Theme tiles** show icons instead of the approved previews. One rule is missing: `:root, .light` in `design/tools/style-dictionary.config.mjs`, which is an approved design file. Allow it, or accept the icons.
- **Without JavaScript, "System" is light** on a dark screen too. A solution in CSS needs a second copy of the dark values.
- **The cookie `devboard_density`** is built, but F-18 names only those of the sidebar and the theme.
- **"Sign out everywhere" can end nothing in one rare case:** when another tab of the same browser finishes a sign-in while it waits for the lock, 5 seconds at most. The new sign-in then replaces the session of the request, the answer is 401, and other devices stay signed in. No text claims otherwise, and you can press the button again. Rule 4 of R-046, read literally, says that all sessions end. Confirm what is built, or ask for the literal rule.
- **No sign-out on phones before T-154.** Until then the owner needs a window of at least 768 px.
- **`/` already uses 280.69 of 300 kB of JavaScript,** and its cards and summary strip are still to come.
- Dependabot opens pull requests that change `package.json`. A new package still needs the decision of ADR-0001. **Its updates of GitHub actions now fail the check** until somebody has looked at the new commit and entered it by hand in `tests/unit/support/workflow-forms.ts`. This is intended.
- The digest that an error page of Next.js shows is not in the log, although architecture §8 promises a reference that can be found (IF-7).
- **Review the wording of 213 new texts before the release,** the newest under `shell.signOut`, and the texts of `github:register`, of which the last fixes changed two. They are not in any approved document. See section 8.
- **`github:register` with `ssh -L` can be used** with the line as it is printed; the high finding is fixed (0cd1ef1). Keep ssh open until the end (section 6). The check with the real GitHub (T-136) is still open.
- **Refresh token of GitHub:** DevBoard ends only the access token of the sign-in and never stores the refresh token. GitHub does not document that this ends it too, and it lives six months. Two documented calls would end it; both need a change of ADR-0003.
- **`TRUSTED_PROXY_HOPS` without Caddy** is fixed to 0. Behind a proxy of the host, all clients then share one limit. A setting would allow 1, but a wrong 1 lets clients forge their address.
- **Load rule:** up to 5% of the requests of a load test may be left out (section 5). Confirm or tighten it.
- **Licence of k6,** see above.
- **Corrections of approved texts** that need a change proposal are in section 7.
- Section 7 links the gaps in the approved documents to their proposal.

**Decided by the user on 2026-12-29.** IF-1 to IF-8, rows A, B, E and F, DG-1 to DG-6, and RF-1 to RF-4 with A-SP2 are accepted. The decision tables of the three proposals under `openspec/changes/` hold the record. The approved documents were changed after that, and `specs/tasks.md` lists the tasks that build the rest (T-159 to T-171; of these, T-159 to T-165 and T-167 to T-171 are done). Later on the same day the user decided the rest of `outage-and-lifecycle-rules` except A-SP9 to A-SP12, and the points of `decisions-2026-12-29`. The last answer of the day accepted the recommendations for H to P and R to X (`open-questions-2026-12-29`). A second question followed, "Do you accept all three?", with the answer "yes": H corrected, because the first question had wrongly called "no pause" as built (T-153 changes the code); the added protections of the parse process in ADR-0006, architecture §10 and T13; and the first response of the owner, read until it is certain (T-049).

**Undecided.** Nothing below is approved:

| Item | About | Waits |
|---|---|---|
| A to D (A-SP9 to A-SP12) | How "10%", "failing" and the G3 value are read; the page after a lost answer. Shown to the user on 2026-12-29, no answer yet | None |
| Questions 1 to 31 | The table under "For the user" above | See there |
| "Sync interval saved." | A text of Settings › Sync, built as a proposal (T-104, section 8) | None |
| Q-1 to Q-6 of `implementation-findings-m0` | Details of IF-1 | None. The working assumptions apply; T-136 checks Q-4 |
| RR-1 to RR-7 | Open risks | The deployment gate |
| Text for another repository | What the owner reads when another repository has the name of the app now. It counts as a failed sync, but no approved text names it, and "repository access revoked" would be wrong | T-053 stores `github_error` ("GitHub returned an error") until then |
| A token that GitHub refuses for a long time | It counts against no app, so no app shows "Sync failed". Only the age of the data and the stale banner tell the owner | None |
| Order of the releases | GitHub's list may be in the order of creation. A draft that is older than 10 newer releases and is published today could then be missing among the first 10 that DevBoard reads, against R-021 ("the 10 newest published ones") | T-136 checks the real order |
| Control characters and marks of direction in titles, descriptions, tags and names | No approved text covers them. Isolated today: title, app and author in `InboxItem`, and the name in the owner menu (`bdi`, `dir="auto"`). The hosts of links in Markdown are covered too. Nothing covers the descriptions, tags, milestones and names on S2, S3 and S6 | T-073, T-074, T-079, T-081, T-084, T-090, T-101 |

## 7. Gaps in the approved documents
The gaps, what the code does and the new texts are in [`document-gaps-m0`](../../openspec/changes/document-gaps-m0/proposal.md). The user accepted all its rows on 2026-12-29, and the approved documents hold them now. The rows below are closed, except C-1 to C-5, which needed no decision.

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
| Eighth review (T-155) | DG-6 |

**Rows that the code had overtaken.** The documents were written after the code where the two differ. What is still missing in the code is in the tasks T-159 to T-168, of which T-159 to T-163, T-165 and T-168 are done:
- **E-6** is built in `createSession()` (0907332), not only planned for T-029.
- **F-20:** the lint exception is gone (4e6ef13); only ADR-0006 still names it. The proposed text of IF-6 repeats it.
- **F-22** says that a page counts "in the same counter" as reads. Built is a counter of its own with the same limit, and `500` above it (ad555fd).
- **E-2 and DG-5** name a cheap moment that has passed, because T-026 and T-050 are merged.
- **F-1 to F-5** are built (0cf9224), and each can be undone.
- **F-6** is built: the process ends after 28 s, and Docker waits 30 s (1fabe92). The health check of `worker` that ADR-0008 asks for exists (e8decda).
- **F-7** is built: pg-boss in `worker` has 4 connections of its own (a58710f).
- **F-18** is built for the sidebar (6cac88a) and the theme (de7afa3), with the proposed names, values and lifetime. The code has a third cookie, `devboard_density`, which the text does not name.
- **IF-5a and IF-5b** are built (08649fd): 10 s for a whole body, a limit of 5.4 MB for the webhook and of 80 KB for every other path, 421 and 405. T-022 had built 60 s and one limit for all paths.

**Approved texts that need a correction.** Still open on 2026-12-29: nothing was edited, and no proposal exists yet:

| Text | Says | Built |
|---|---|---|
| R-028 and A-SP3 in `specs/requirements.md`, RF-6 in `specs/plan.md` | Skeletons of 160 and 96 px | 124 px below 768 px and 80 px from there, from the measured medians 133, 111 and 81 px |
| T-024 in `specs/tasks.md` | `.size-limit.json` | `.size-limit.js` |
| `GET /api/v1/instance/deletion/{deletionId}` in `specs/api/openapi.yaml` | 200, 421, 422, 429 and 500 | No 401 or 403 is possible, so requests from other sites cannot be refused there. Proposed: add 403 |
| ADR-0003 | Only the access token is revoked | See the refresh token under "For the user" |
| T-107 in `specs/tasks.md` | Five files | `features/auth/ui/owner-menu.tsx` is missing in the list; the task needs it for "Keyboard shortcuts" |
| Constitution §2, or T-129 in `specs/tasks.md` | `test:load` from M3; its CI job in M9 | No job yet. One of the two must change |
| Constitution §2 | `test:visual` from M9 | Runs in CI since T-140 |
| `standards/git-workflow.md` §1 | At least one approval | An owner who works alone cannot meet it |
| `design/tools/style-dictionary.config.mjs` | Light values only on `:root` | `:root, .light` is needed for the previews of the theme tiles |

**Gaps that no proposal covers:**

| Found by | Gap | Built |
|---|---|---|
| T-048 | **No task owned the GraphQL read of the default branch:** the last commit, the number of commits, and `oid` and `byteSize` of the ten known files (ADR-0005). T-051 needs the file IDs, T-052 and T-053 the rest | Built in T-172 (fc89db4), a task added on 2026-12-29 |
| T-026 | Architecture §6 names no key for `releases`, `milestones` and `usage_events`, and no values for the state of a package or an item, or for the names of daily numbers | Own choices; `usage_events` has no key |
| T-025 | Nothing says how two active sync runs are prevented | Nothing in the database (T-054) |
| T-050 | Threat T28 lists an external icon for links in repository content. `Prose` adds none | A hidden text such as "(opens GitHub)" |
| T-050 | Nothing says what happens to a relative link that leaves the repository, to task lists, or to heading levels above `h3` | Link dropped; "☑" or "☐" with a hidden word; the highest level becomes `h3` |
| T-146 | "App screen JS < 300 KB" does not say whether parts loaded on demand count | `pnpm size` does not count them. With charts, about 388 KB in all |
| T-145 | No text for the name of the list of results in the palette | `palette.title` could serve (T-106) |
| Second review | IF-5b names 8 webhook reads at a time, but not which one ends when a ninth comes | The oldest |
| T-029 | C-2 says that the callback must not use the query check of the kit, but not how | `rawQuery` (section 5) |
| T-024 | No level of compression for NR-003 | gzip level 9 |
| T-030 | No address for the README | Link not built |
| T-040 | Nothing updates the hourly schedule after a changed interval, and no task starts due nightly jobs at the start of `worker` | The tick updates the schedule (T-047, 053cbde), and the start of `worker` queues a missed `maintenance` (T-114). `daily-snapshot` is still open |
| T-037 | No task starts pg-boss in `web` | Not built |
| T-069 | Status with an unknown number of commits, with an invalid workflow file, or with a release date in the future | `idea`; the rule for commits; `released`. The text `appDetail.header.rules.idea` is not exact for an invalid file |
| T-070 | Whether an archived app keeps its longest wait in the order, which item is the reason of the flag, and the order of the lines | It does, so it can stand before live apps with the score 0; the longest wait over its limit; the order of the contract |
| T-093 | No "standard fixture" of R-028 | `tests/fixtures/inbox-items.ts` |
| T-035 | Whether other open tabs follow a change of the theme, and what "System" shows without JavaScript | They follow; light |
| T-112 | No text for a sign-out that was refused by the rate limit or got no answer | Two new texts (section 8) |
| Markdown review | ux-spec names only a top border and a source label for repository text, and nothing on a link whose text names another host | A line beside the text; the real host in brackets |
| Fourth review | The contract of `/auth/*` has no real refusal, only 303, 421 and 429 | 303 to `/sign-in` |

## 8. New wording to review before the release
213 of the 654 texts in `messages/en.json` are new wording without approval. T-016 found the first 198 by comparing the catalogue with the design documents and the requirements; T-030 added 9, T-093 2, T-034 1, T-112 2 and T-104 1 (`settings.sync.intervalSaved`, "Sync interval saved.", proposed only). `{a,b}` stands for several keys. A few new words are not in that file, because they are stored in the HTML of Markdown files: "(opens GitHub)", "(opens external site)", "Done:", "To do:", "Footnotes" and "Back to reference 1" (`platform/markdown/`, F-26).

| Namespace | Texts | Keys below it |
|---|---|---|
| `accessDenied` | 1 | `bodyWithoutLogin` |
| `appActions` | 2 | `link.{demo,package}` |
| `appDetail` | 49 | `community.{contributions,loadFailed,noContributors,noIssues,noPrs,openPrs,opened,recentIssues,recentPrs,state.closed}`, `config.{invalid,invalidAtLine,invalidLink,invalidStatus,tooLarge}`, `header.{howDerivedIntro,licence,noLicence,overrideHint,rules.{archived,building,idea,maintained,released},topics}`, `journeys.loadFailed`, `packages.{loadFailed,version}`, `releases.{noNotes,notesTooLarge,notesTooSlow,showLess,showLessName,showMoreName}`, `roadmap.{loadFailed,milestoneDue,milestoneNoDue,milestoneProgressName,tooLarge,tooSlow}`, `tabs.label`, `trends.{loadFailed,summaryFull,tableCaption,viewAs}`, `workflow.{loadFailed,status.{blocked,completed,in_progress}}` |
| `attention` | 5 | `nothing`, `reason.issue`, `rules.{issue_waiting,issue_waiting_over_48_hours,release_overdue}` |
| `common` | 1 | `notifications` |
| `contributor` | 1 | `ghost`, GitHub's name for a deleted account |
| `errorPage` | 3 | `notFound.body`, `reference`, `unexpected.body` |
| `inbox` | 9 | `filters.{appsSelected,noApps,openWithCount,showResults}`, `loadMore`, `since`, `toast.{dismissFailed,restoreFailed,restored}` |
| `onboarding` | 18 | `connect.{statusFailed,whyIntro,whyPermissions.{contents,issues,metadata,pull_requests}}`, `import.{itemImported,recent,starting,statusFailed}`, `scope.{excludedArchived,excludedPurged,includeArchivedHelp,includeForksHelp,nothingToImport,previewFailed,startFailed}`, `stepper` |
| `overview` | 11 | `caption.{activity,name,release}`, `noMatch.{attention,filters,query,status}`, `row.{noCommits,syncFailedName}`, `toolbar.{sort,view}` |
| `palette` | 1 | `loading` |
| `problem` | 18 | `confirmation_mismatch`, `csrf_rejected`, `deletion_id_expired`, `internal_error`, `invalid_signature`, `malformed_json`, `no_visible_apps`, `not_connected`, `not_found`, `payload_too_large`, `rate_limited`, `result_unknown`, `rolled_back`, `unauthenticated`, `unavailable`, `unsupported_media_type`, `validation_failed`, `wrong_host` |
| `prose` | 1 | `imageWithoutAlt` |
| `responseTime` | 8 | `answered`, `chartSummary`, `chartValue`, `loadFailed`, `met`, `notMet`, `period`, `viewAs` |
| `settings` | 37 | `account.{connectionFailed,description,notInstalledHelp,scopeAll,scopeSelected,signedInAs,status.{checking,connected,excess_permissions,not_installed,suspended},suspendedHelp}`, `appearance.{density,description}`, `apps.{description,loadFailed,nextPage,noMatch,page,pagination,previousPage,purgeNamed,readmitFailed,readmitNamed,readmitStarted}`, `danger.help`, `deleteDialog.{body,confirmation,items.{apps,sessions,settings,tokens},title}`, `loadFailed`, `sync.{description,intervalSaved,webhooksFailed}` |
| `shell` | 9 | `changeTheme`, `closeNavigation`, `collapseNavigation`, `expandNavigation`, `inboxWaiting`, `showMoreBreadcrumbs`, `signOut.{failed,rateLimited,unconfirmed}`. `failed` moved here from `settings.account` |
| `shortcuts` | 8 | `actions.{focusNotifications,focusSearch,goToInbox,goToSettings,openPalette,refreshApp,showShortcuts,toggleNavigation}` |
| `signIn` | 10 | `description`, `preview.{paperKit,tinyLedger,trailNotes}.{description,name,release}`, three invented apps |
| `sync` | 12 | `excessPermissions`, `never`, `pausedForRateLimit`, `reason.{connection_error,github_error,internal_error,invalid_response,rate_limited,timeout,worker_stopped}`, `toast.{appFailed,refreshNotStarted}` |
| `syncCenter` | 5 | `description`, `filters`, `noMatch`, `showAll`, `showReason` |
| `time` | 4 | `justNow`, `old.{days,hours,weeks}` |

**Texts outside the catalogue:** the command `github:register` and its two pages have their own English texts in `tools/github-app/`. The fixes of the fifth review (31c44e5) added these. Those of the sixth changed numbers 2 (1118b8e) and 4 (1beac14):

1. "Then come back here: one question is left. The address works for one browser and for 30 minutes. Ctrl+C stops. Show the address to nobody."
2. "If this computer is a server, first run this on your own computer:", the line `ssh -o ExitOnForwardFailure=yes -L 127.0.0.1:<port>:127.0.0.1:<port> <your server>`, and "Open the address there only when ssh shows the prompt of your server, and keep ssh open until the end. If ssh says that it cannot forward the port, do not open the address, but stop here and start again."
3. "Nothing is saved yet. Check that the owner is your own GitHub account. If it is not, another program on this computer has sent an App of its own." with "To save the App, type save and the login of your GitHub account" and "To save nothing, type no."
4. "This is not "save" and the login of the owner above. Nothing is saved yet. If you typed your own login correctly, the App is not yours: type no. Otherwise try again."
5. "Attention: .env names another GitHub account than this one as the owner of DevBoard. DevBoard works only if both are the same. If you did not expect this, type no."
6. "The App was not confirmed."
7. "Close the GitHub tab, and do not press Create GitHub App any more. This command no longer listens, so another program on this computer could receive the App and its key."
8. "If GitHub does not find it there, the App is not yours: another program on this computer has sent it. Then skip step 3, and find that program first."
9. "This command asks a question before it saves anything, so it needs a terminal. Run it yourself, without a pipe, and over ssh with ssh -t. Nothing was sent to GitHub, so there is no App to delete."
10. Page: "Open the complete address from the terminal."
11. Page: "One question is left. Go back to the terminal and answer its question. Nothing is saved before that. You can close this page."

**Texts that depend on open decisions:**

| Decision | Keys |
|---|---|
| IF-1 | `sync.excessPermissions`, `settings.account.status.excess_permissions` |
| IF-7 | `errorPage.reference`, which does not promise that the reference is in the log |
| RF-1 | `sync.githubUnavailable`, `sync.reason.github_unavailable`, `sync.pausedForRateLimit` |
| RF-3 | `sync.reason.worker_stopped`, without a number of seconds |
| RF-4 | The texts of deletion and purge name no limit of 30 seconds |
| A-SP6, A-UX10, A-UX11 | Assumptions behind texts of R-009 and R-040 and of the design, not confirmed |
