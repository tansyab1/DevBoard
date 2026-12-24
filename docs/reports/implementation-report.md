# Implementation Report — DevBoard (in progress, milestone M0)

Only results that exist are recorded. "Open" means not done yet, "not run" means that the check has no result.

| Field | Value |
|---|---|
| Period | 2026-12-24 → open |
| Commit range | From `ce8eb55` (exclusive) on branch `build/devboard` → open. Commits name their task with `Refs:` |
| CI run | Not run. There is no workflow yet (T-003, T-140) and nothing has been pushed |

## 1. Task status
| Task | Requirement | Status | PR | RED evidence | GREEN evidence |
|---|---|---|---|---|---|
| T-001 | NR-021 | done | open, nothing pushed | `vitest run tests/unit/scaffold.test.ts` with a `package.json` that held only Vitest: `105 failed \| 3 passed (108)`, for example `drizzle-kit: expected undefined to be defined` and `ENOENT … .nvmrc`. Axe helper: `Failed to resolve import "./axe"`. Component setup: `ReferenceError: ResizeObserver is not defined`, `1 failed \| 3 passed (4)` | `scaffold.test.ts`: `108 passed (108)`. Helpers: `4 passed (4)`. `pnpm install --frozen-lockfile`, `pnpm check` (`112 passed (112)`) and `pnpm build` exit 0; the coordinator repeated all three |
| T-002 | NR-018, NR-021, NR-024, NR-025 | done | open, nothing pushed | `vitest run --project unit tools/eslint-rules` with empty rules: `113 failed \| 82 passed (195)`, for example `Should have 1 error but had 0` and `expected [] to deeply equal [ 'boundaries/dependencies' ]`. Two tests added later were never seen red. Fix after the merge: `3 failed \| 69 passed (72)` | `pnpm check` (308 passed) and `build` exit 0. Fix: `72 passed (72)`. Commits 58f1fef, 857a447 |
| T-004 | NR-025, R-041 | done | open, nothing pushed | Base styles: `ENOENT … app/globals.css`; with a file that held only imports `8 failed \| 1 passed (9)`. The token build had no natural RED, because T-001 already runs the approved build; against a scratch config without the dark feedback roles `2 failed \| 9 passed (11)`. The "invalid token file" cases were never seen red | `21 passed (21)`; `pnpm check` (133 passed), `tokens:build`, `tokens:check` (`FAILURES: 0`) and `build` exit 0. Commits 68897ea, b62d82b |
| T-010 | NR-020, NR-007 | done | open, nothing pushed | Against a stub that accepts everything: `142 failed \| 5 passed (147)` | `149 passed (149)`; `platform/config` 100% lines (97/97) and branches (66/66); `pnpm check` (261 passed) and `build` exit 0. Each row of "Wrong configuration" also stopped a real process with exit 1 and without the value. Commit a0c75bd |
| T-013 | NR-021 | done | open, nothing pushed | `27 failed \| 15 passed (42)` | `43 passed (43)`; helper 100% lines, 94.36% branches; `pnpm check` (155 passed), `api:lint` (5 known warnings), `api:types:check` (exit 1 on a changed copy) and `build` exit 0. Commit 330ef8e |

**After the merge of the four branches (6b017b8), `pnpm check` was red:** the package list of T-002 lacked `@tailwindcss/postcss`, which a test of T-004 imports. The list missed ten development packages, because its test looked in one direction only. Commit 857a447 fixes the list and compares it with `devDependencies` in both directions.

T-001: no failing test of their own came before `app/layout.tsx`, the start page and the empty `worker/main.ts`. The axe test covers the start page. The other two are only built.

All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State after T-002, T-004, T-010 and T-013 (857a447), run locally on Node 24.24.0 with pnpm 10.34.5.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format | `pnpm format:check` | pass | `All matched files use Prettier code style!` |
| Lint | `pnpm lint` | pass | 0 errors, 0 warnings, with the rules of T-002 and no disable comment |
| Typecheck | `pnpm typecheck` | pass | No finding |
| Unit + integration | `pnpm test` | pass for unit and component | `Test Files 15 passed (15)`, `Tests 525 passed (525)`. There is no integration test yet, so that layer is not run |
| Coverage | `pnpm test:coverage` | pass, whole repository | Lines 95.18% (316 of 332), branches 92.44% (257 of 278). `coverage:diff`, `coverage:branches` and `coverage:critical` are not run: their tools come with T-003 and T-151 |
| E2E | `pnpm test:e2e` | not run | No test yet (T-023, T-122 to T-124, T-142). No browser was downloaded |
| Accessibility (axe) | `pnpm test:component` | pass for the start page only | 0 findings in jsdom, without contrast and landmark regions. `pnpm test:a11y` is not run (T-023) |
| Build | `pnpm build` | pass | Routes `/` and `/_not-found`; `dist/worker/main.js` 33 B. Bundle sizes are not measured: `pnpm size` needs the limits of T-024 |
| Secret scan | `gitleaks detect --no-banner` | not run | gitleaks is not installed on this machine; the CI job comes with T-003 |
| Dependency audit | `pnpm audit --audit-level high` | pass | 0 critical, 0 high, 1 moderate (section 6) |
| Token checks | `pnpm tokens:check` | pass | `FAILURES: 0` |
| API contract | `pnpm api:lint`, `pnpm api:types:check` | pass | Valid, 5 warnings. The generated types are up to date |
| Specification | `orchestrator.py check specification`, `orchestrator.py validate` | pass | Exit 0 |

Also not run, because their files come with later tasks: `test:sim`, `test:system`, `test:visual`, `test:lighthouse`, `test:load`, `db:check` and the other `db:*` commands, `github:*`, `stubs:check`. A real Testcontainers container was not started; only the import was tried.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001 is an enabling task without a scenario of its own. "Pull request checks" is proved by T-003, T-140, T-151, T-138 and the E2E tasks |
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
**Files without coverage.** `app/layout.tsx` has no test yet; T-005, T-016 and T-034 test its fonts, catalogue and pages. `worker/main.ts` has no executable line yet; T-038 fills and tests it. `tools/eslint-rules/{boundaries,index}.mjs` count as uncovered because their tests run ESLint in a child process.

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
| T-018 | `db/migrate.ts` takes `up`, `down` or `check` |
| T-020 | `tools/fake-github/server.ts` starts listening when it is run. `pnpm dev` runs it once the file exists |
| T-022 | Start the worker with `pnpm start:worker` (it sets `--conditions=react-server`). Until T-038 the empty entry exits with 0, so `restart: unless-stopped` would loop. Set `NEXT_TELEMETRY_DISABLED=1` in the image, because only the package scripts set it |
| T-023 | `test:visual` is plain `playwright test --project=visual`; the pinned container comes from the Playwright config or from CI |
| T-024 | `pnpm test:load` runs `node tests/load/support/run.mjs`. That file starts k6 in its container for each load file and skips `fixture.ts` |
| T-050 | The parse thread is named `*.worker.ts` under `platform/`. The build puts it beside `dist/worker/main.js`, so the address ends in `.js` there and in `.ts` in development |
| T-005 | `shadcn init` may edit `package.json`. Everything it adds is installed, so discard that edit |
| T-145 | shadcn's `sonner` file imports `next-themes`, which is not installed because the theme is a cookie. Remove that import |

**Notes for later tasks**, from T-002, T-004, T-010 and T-013:

| Task | Note |
|---|---|
| T-003 | CI must run `pnpm check`, because `tokens:build` alone accepts a missing dark role |
| T-005 | Import `./globals.css` in `app/layout.tsx`. May edit `app/globals.css` for the line heights and letter spacing of design-system.md §3 (`text-sm` renders 14/20 instead of 14/21). Drop the colours, outline and dark variant that `shadcn init` adds |
| T-006 and later DS tasks | Remove `outline-none` and `ring-[3px]` from shadcn components |
| T-008 | There is no scrim colour token for dialog overlays |
| T-012 | Next.js keeps running when `register()` throws, so it must print the `ConfigError` and exit with 1 |
| T-018 | Refuse a production database address without TLS, also when `sslmode` is missing (NR-024) |
| T-022 | List variables per service, so that `web` never holds `APP_ENCRYPTION_KEY`. New names also go into `.env.example` and `COMPOSE_ONLY` in `config.test.ts`. The loopback rule of architecture §8 has to be reconciled with a `web` container |
| T-034 | Owns the scroll-padding rule of accessibility.md §2 in `app/globals.css` |
| T-041 | Always authenticate a key file of the form "sealed" |
| T-112, T-155 | Assert that `Clear-Site-Data` is present, because the contract does not mark it as required |
| T-139 | Plan the exports that T-071 and T-080 need across features (error state, status type) |
| T-151 | `platform/config` counts as critical code |
