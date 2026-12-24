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

T-014, T-016, T-021, T-033 and T-151 are merged too (715f5b0). Their rows and their state in `specs/tasks.md` follow after the coordinator has checked the merged code.

All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State after the fixes above and the merge of 715f5b0 (cf475d2), run locally on Node 24.24.0 with pnpm 10.34.5.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format | `pnpm format:check` | pass | `All matched files use Prettier code style!` |
| Lint | `pnpm lint` | pass | 0 errors, 0 warnings, no disable comment |
| Typecheck | `pnpm typecheck` | pass | No finding |
| Unit + component | `pnpm check` | pass | `Test Files 57 passed (57)`, `Tests 1497 passed (1497)` |
| Integration | `pnpm test:integration` | pass | `Test Files 3 passed (3)`, `Tests 54 passed (54)`, at a load of about 150 |
| Migrations | `pnpm db:check` | pass | `Tests 41 passed (41)` |
| Coverage | `pnpm test:coverage` | pass, whole repository | `Tests 1551 passed (1551)`. Lines 98.41% (2,987 of 3,035), branches 92.73% (1,914 of 2,064). `coverage:diff` is not run on this branch; T-003 tried it locally. `coverage:branches` and `coverage:critical` came with T-151 and are not run here |
| E2E | `pnpm test:e2e` | not run | No test yet (T-023, T-122 to T-124, T-142). No browser was downloaded |
| Accessibility (axe) | `pnpm test:component` | pass for the start page only | 0 findings in jsdom, without contrast and landmark regions. `pnpm test:a11y` is not run (T-023) |
| Build | `pnpm build` | pass | No warning. CSS 20,710 bytes (gzip 5,555). Bundle sizes are not measured: `pnpm size` needs the limits of T-024 |
| Secret scan | gitleaks | pass in T-003, not repeated | Exit 0 at 79c8f6c. Not run on the later commits; the CI job has not run yet |
| Dependency audit | `pnpm audit --audit-level high` | pass at d061025 | Exit 0, run by the coordinator. No dependency has changed since. 1 moderate advisory (section 6) |
| Token checks | `pnpm tokens:check` | pass at d061025 | Exit 0, run by the coordinator. The tokens have not changed since |
| API contract | `pnpm api:lint`, `pnpm api:types:check` | pass at d061025 | Exit 0, run by the coordinator. The contract has not changed since |
| Specification | `orchestrator.py check specification`, `orchestrator.py validate` | pass | Exit 0 |

Not run: every CI job on GitHub, WebKit, and the comparison of the fake GitHub with the real one (T-136). Also not run, because their files come with later tasks: `test:sim`, `test:system`, `test:visual`, `test:lighthouse`, `test:load`, `db:after-restore`, `github:*`. `stubs:check` runs in its own tests only; no milestone has ended.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001 and T-003 have built the first part. "Pull request checks" still needs a run on GitHub, T-140, T-151, T-138 and the E2E tasks |
| NR-024 | partly | Refused addresses in `web` and `migrate`, checked TLS and the rights of the runtime role are tested. `worker` (T-038) and the installation (T-022, T-152) are open |
| NR-014, NR-023, NR-017 | partly | The logger and the console guard, and the migrations with up, down, up are tested. The log test over all containers (T-120) and the schemas of later tasks are open |
| NR-011 | open | The spike shows that the design works; T-011 builds it |
| All other requirements | open | No task that proves them is done |

## 4. Design system conformance
- Hardcoded visual values found: none in a manual look at the two files under `app/`. Since T-002, lint checks TypeScript files. It does not check CSS files.
- New components/variants added to DS: none.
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

## 6. Known issues & risks
**Files without coverage.** `worker/main.ts` has no executable line yet; T-038 fills and tests it. `tools/eslint-rules/{boundaries,index}.mjs` and `instrumentation.ts` run in child processes in some tests, which coverage does not see. Pages and the root layout: T-016 and T-034.

**Advisory, moderate:** GHSA-67mh-4wv8-2f99 in esbuild 0.18.20, through `drizzle-kit` > `@esbuild-kit/esm-loader` > `@esbuild-kit/core-utils`. It concerns esbuild's development server. `drizzle-kit` is a development dependency. No fix was applied.

**Install scripts are off.** No package may run one. Six have a script and are kept off by name in `pnpm-workspace.yaml`: `@parcel/watcher`, `@swc/core`, `cpu-features`, `esbuild`, `protobufjs`, `ssh2`. Only the script of `protobufjs` was read; for the others the evidence is that the checks above work without them. The install fails when another package brings a script.

**Licences for the user to look at.** Facts only; no judgement was made. Both packages are installed by `pnpm install --prod`, so an image that holds the production dependencies contains them. There is no image yet (T-022).

| Package | Licence | Pulled in by | In a production install |
|---|---|---|---|
| `@img/sharp-libvips-linux-x64` 1.3.5 | LGPL-3.0-or-later | `next` > `sharp` (an optional dependency of Next.js, for image optimisation) > `@img/sharp-linux-x64` | Yes, 19 MB of prebuilt binaries. On another platform or C library the matching sibling package is installed instead |
| `caniuse-lite` 1.0.30001835 | CC-BY-4.0 | `next` directly, and `next` > `styled-jsx` > `@babel/core` > `browserslist` | Yes, browser support data |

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
| T-006 and later DS tasks | Remove `outline-none` and `ring-[3px]` from shadcn components |
| T-008 | There is no scrim colour token for dialog overlays |
| T-034 | Owns the scroll-padding rule of accessibility.md §2 in `app/globals.css` |
| T-041 | Always authenticate a key file of the form "sealed" |
| T-112, T-155 | Assert that `Clear-Site-Data` is present, because the contract does not mark it as required |
| T-006 to T-009, T-143 to T-146 | Use `shadow-1` to `shadow-3` instead of the shadows of Tailwind, no `data-open:` classes, and `cn` from `@/lib/utils` (lint refuses the package `cn`). Card titles need `text-lg` (T-009). For T-145, discard `next-themes`, see above. A new folder with interface code must be added to `@source` in `app/globals.css`; `css-sources.test.ts` fails otherwise |
| T-011 | **Waits for the decision on IF-5 and IF-8.** Needs `images: { unoptimized: true }` and `skipTrailingSlashRedirect: true` in `next.config.ts`, a deviation from its file list. Export no `matcher`. Next.js answers `//x`, requests with a full URL and `TRACE` before `proxy.ts`; the `TRACE` test expects a status of 400 or higher (it is 500). The E2E test must load a page and the not-found page in a browser, because a static page is dead without a warning of the build |
| T-014 | `requestIdFrom(header)` keeps a UUID or makes one; `logger.child({ requestId })`; name the field of the route template `route`. `path` and `url` are withheld, and so is every name that ends in them |
| T-019 | `isSchemaCurrent(getWebDatabase())` gives false before the migrations and throws when the database is down. Importing `platform/db` in `web` makes Next.js warn that it traces the whole project, because `migration-files.ts` reads a folder. Solve that there, for example with `outputFileTracingExcludes` or a list made at build time |
| T-022 | List variables per service, so that `web` never holds `APP_ENCRYPTION_KEY`. New names also go into `.env.example` and `COMPOSE_ONLY` in `config.test.ts`. The loopback rule of architecture §8 has to be reconciled with a `web` container. The migration creates `devboard_app` with NOLOGIN: the operator gives it a login, best with `\password` in psql. The owner role needs CREATEROLE, or the role must exist, and it must own the database. The image needs `db/migrations/`. Run the `Host` test against the finished image. Fake GitHub: `FAKE_GITHUB_HOST`, `FAKE_GITHUB_API_PORT`, `FAKE_GITHUB_WEB_PORT`, `FAKE_GITHUB_CONTROL_PORT`, `FAKE_GITHUB_WEB_URL`, `FAKE_GITHUB_APP_URL`, `FAKE_GITHUB_APP_KEY_FILE` |
| T-025, T-026 | The runtime role gets its rights on new tables and sequences of `public` automatically. The schema `pgboss` needs grants of its own. The numbers are fixed: `0002_core` (T-025) and `0003_content` (T-026) |
| T-029 | GitHub reports a failed code exchange with status 200 and without `access_token` |
| T-033 | Write with `logger.audit`, which every `LOG_LEVEL` lets through. Avoid field names that contain `session`, `token` or `key`, or that end in `auth`, `pass`, `url`, `path` or `query`: their values are hidden |
| T-035, T-108 | The theme script does not run on pages that fail or call `notFound()` before the first byte; a small client component sets the class again (csp-proxy.md §3). `global-error.tsx` replaces the root layout and needs its own theme handling |
| T-038 | Call `startLogging("worker")` first, then `startStep(() => checkDatabaseAddress("worker"))` or open the database inside `startStep`, so that a refused address ends the process with 1. `web` does this in `instrumentation.ts`; `worker/main.ts` does not yet. `tsx` does not load `.env` |
| T-042, T-058 | **T-042 must not start before IF-1 is decided.** The check of ADR-0002 looks only at the token answer. According to the documentation of GitHub, that shows the requested permissions and not those of the App |
| T-053 | Call `applyAppSettings(tx, { appId })` right after `storeDocuments` on every stored sync. A gap in the approved plan, see IF-2 |
| T-054 | Record `import_completed` through `usage/record-event` when an import run ends. A gap in the approved plan, see IF-3 |
| T-138 | Add `release.yml` to the workflow test |
| T-140 | `stubs:check M<n>` means that M<n> has ended, so run it only then. IF-4 adds eight placeholder files to its list |
| Every task that creates or replaces a stub | Mark a stub with `@stub T-xxx`, the task that replaces it. That task removes the mark |
| T-151 | `platform/config`, `platform/logging/` and `platform/db/address.ts` count as critical code |
| T-152 | A private authority goes into the address as `sslrootcert`; there is no new variable. The certificate must name the host |

**For the user:**
- Turn on branch protection with `quality` and `security` as required checks. Only you can do this on GitHub.
- Dependabot opens pull requests that change `package.json`. A new package still needs the decision of ADR-0001.
- The digest that an error page of Next.js shows is not in the log, although architecture §8 promises a reference that can be found (IF-7).
- `openspec/changes/implementation-findings-m0/proposal.md` holds eight corrections, IF-1 to IF-8. T-011 waits for IF-5 and IF-8, T-042 for IF-1.
