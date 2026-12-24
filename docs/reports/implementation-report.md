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

No failing test of their own came before `app/layout.tsx`, the start page and the empty `worker/main.ts`. The axe test covers the start page. The other two are only built.

All other tasks: open, see `specs/tasks.md`.

## 2. Checks actually run
State after T-001, run locally on Node 24.24.0 with pnpm 10.34.5.

| Check | Command | Result | Output / log |
|---|---|---|---|
| Format | `pnpm format:check` | pass | `All matched files use Prettier code style!` |
| Lint | `pnpm lint` | pass | 0 errors, 0 warnings. The rules of T-002 do not exist yet |
| Typecheck | `pnpm typecheck` | pass | No finding |
| Unit + integration | `pnpm test` | pass for unit and component | `Test Files 3 passed (3)`, `Tests 112 passed (112)`. There is no integration test yet, so that layer is not run |
| Coverage | `pnpm test:coverage` | **below the target** | Lines 50% (2 of 4), branches 0 of 0. See section 6. `coverage:diff`, `coverage:branches` and `coverage:critical` are not run: their tools come with T-003 and T-151 |
| E2E | `pnpm test:e2e` | not run | No test yet (T-023, T-122 to T-124, T-142). No browser was downloaded |
| Accessibility (axe) | `pnpm test:component` | pass for the start page only | 0 findings in jsdom, without contrast and landmark regions. `pnpm test:a11y` is not run (T-023) |
| Build | `pnpm build` | pass | Routes `/` and `/_not-found`; `dist/worker/main.js` 33 B. Bundle sizes are not measured: `pnpm size` needs the limits of T-024 |
| Secret scan | `gitleaks detect --no-banner` | not run | gitleaks is not installed on this machine; the CI job comes with T-003 |
| Dependency audit | `pnpm audit --audit-level high` | pass | 0 critical, 0 high, 1 moderate (section 6) |
| Token checks | `pnpm tokens:check` | pass | `FAILURES: 0` |
| API contract | `pnpm api:lint` | pass | Valid, 5 warnings. `api:types:check` is not run in the repository: the generated file comes with T-013 |

Also not run, because their files come with later tasks: `test:sim`, `test:system`, `test:visual`, `test:lighthouse`, `test:load`, `db:check` and the other `db:*` commands, `github:*`, `stubs:check`. A real Testcontainers container was not started; only the import was tried.

## 3. Acceptance criteria status
| Requirement | Criteria met? | Evidence |
|---|---|---|
| NR-021 | open | T-001 is an enabling task without a scenario of its own. "Pull request checks" is proved by T-003, T-140, T-151, T-138 and the E2E tasks |
| All other requirements | open | No task that proves them is done |

## 4. Design system conformance
- Hardcoded visual values found: none in a manual look at the two files under `app/`. The lint rule comes with T-002.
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

## 6. Known issues & risks
**Coverage of the change is 50% (2 of 4 lines), and the target is 80%.** Both uncovered lines are in `app/layout.tsx`. T-005, T-016 and T-034 test the layout's fonts, catalogue and pages. `worker/main.ts` has no executable line yet; T-038 fills and tests it. Open until then.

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
