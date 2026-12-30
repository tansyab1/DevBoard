# Project Constitution — DevBoard

Non-negotiable engineering principles for this project. Inherits `standards/`; overrides below cite an ADR or the user's decision.

| Field | Value |
|---|---|
| Status | In review. Not approved until the `spec_approved` gate passes |
| Date | 2026-12-24 |
| Stack source | `docs/architecture/adr/0001-tech-stack.md` |

## 1. Principles
1. Spec-driven: no code without an approved requirement and task.
2. Test-first: RED → GREEN → REFACTOR for every task (`standards/testing.md`).
3. Design-system-only UI: tokens and DS components (`standards/design-system.md`, `docs/design/design-system.md`).
4. Accessible by default: WCAG 2.2 AA (`standards/accessibility.md`).
5. Secure by default: `standards/security.md`, ASVS L2 (version 5.0.0, because DevBoard holds personal data).
6. Simplicity: smallest solution that meets the spec; no speculative abstractions.
7. Read-only towards GitHub: no code path writes to GitHub, and the App never holds a write permission (NG1).
8. Never claim what is not known: the UI shows the true age of data, and reports the result of a purge or deletion only after an answer (R-009, R-036, R-040).
9. Data stays home: the server connects only to the hosts in ADR-0006, and no name reaches a log (NR-012, NR-014).
10. Time is a parameter: functions in `domain/` receive the current time. Decisions about deletion deadlines use the database's `clock_timestamp()`.
11. Immutable values: functions return new objects and do not change their inputs.

## 2. Stack & tooling (exact commands)
Node 24.24.0 (`.nvmrc`), pnpm 10 (`packageManager` in `package.json`), Docker with Compose v2, Python 3 for the design checks and `diff-cover`. Versions are pinned as in ADR-0001. T-001 creates every script and installs every package. No later task changes `package.json` or the lockfile. The column "From" says from the end of which milestone a command must be green. Before that, it has nothing to test and is not run.

| Check | Command | What it runs | From |
|---|---|---|---|
| Install | `pnpm install --frozen-lockfile` | — | M0 |
| Format | `pnpm format:check` | `prettier --check .` (fix with `pnpm format`) | M0 |
| Lint | `pnpm lint` | `eslint . --max-warnings 0`, with `eslint-plugin-boundaries` and the rules of T-002 | M0 |
| Typecheck | `pnpm typecheck` | `tsc --noEmit` | M0 |
| Unit/integration tests | `pnpm test` | `vitest run --project unit --project component --project integration` (integration uses Testcontainers and needs Docker) | M0 |
| One layer | `pnpm test:unit`, `pnpm test:component`, `pnpm test:integration` | `vitest run --project <name>` | M0 |
| Coverage of changed lines (≥ 80%) | `pnpm test:coverage && pnpm coverage:diff` | `vitest run --coverage --project unit --project component --project integration` (v8, lcov), then `diff-cover coverage/lcov.info --compare-branch=origin/main --fail-under=80`. `diff-cover` is pinned in `tools/requirements-ci.txt` | M0 |
| Coverage of changed branches (≥ 80%) | `pnpm coverage:branches` | `node tools/coverage/diff-branches.mjs coverage/lcov.info --base origin/main --min 80`: the branch records of the changed lines (T-151). `diff-cover` counts lines only | M0 |
| Coverage of critical code (100%) | `pnpm coverage:critical` | `node tools/coverage/critical.mjs coverage/lcov.info`: lines and branches of the files in `tools/coverage/critical-paths.json` (T-151) | M0 |
| Simulations | `pnpm test:sim` | `vitest run --project simulation`: pacing, stops and outages with a simulated clock | M2 |
| E2E | `pnpm test:e2e` | `playwright test --project=chromium --project=firefox --project=webkit` against `next build` with `DEVBOARD_ENV=test` and the fake GitHub | M1 |
| Accessibility scan | `pnpm test:a11y` | `playwright test --project=a11y`: axe on every screen and state in both themes, and the focus test | M0 |
| Visual regression | `pnpm test:visual` | `playwright test --project=visual` in the pinned Playwright container | M9 |
| Whole system | `pnpm test:system` | `vitest run --project system` against the Compose file: clean start, network capture, logs, restore, full-size deletion | M0 |
| Lighthouse | `pnpm test:lighthouse` | `lhci autorun` on `/`, app detail and `/inbox` | M9 |
| Load | `pnpm test:load` | `k6 run` for each file in `tests/load/`, in the k6 container | M3 |
| Build | `pnpm build` | `next build` and the worker bundle | M0 |
| Token build | `pnpm tokens:build` | `style-dictionary build --config design/tools/style-dictionary.config.mjs`, output `app/theme.css`. Runs before `dev`, `build` and `test` | M0 |
| Token checks | `pnpm tokens:check` | `python3 design/tools/check_tokens.py && python3 design/tools/contrast.py` | M0 |
| API contract | `pnpm api:lint && pnpm api:types:check` | `redocly lint specs/api/openapi.yaml`; the generated types are up to date | M0 |
| Migrations | `pnpm db:check` | up, down, up on a throwaway PostgreSQL 18; compares the schema dumps | M0 |
| Bundle size | `pnpm size` | `size-limit` | M0 |
| Stubs left over | `pnpm stubs:check <milestone>` | `node tools/stubs/check.mjs`: a stub that its task should have replaced by this milestone fails the check (T-139) | M0 |
| Secret scan | `gitleaks detect --no-banner` | CI job `security` | M0 |
| Dependency audit | `pnpm audit --audit-level high` | CI job `security`, and weekly | M0 |
| Everything before a commit | `pnpm check` | format, lint, typecheck, unit and component tests | M0 |

Operating commands: `pnpm dev`, `pnpm db:migrate`, `pnpm db:rollback`, `pnpm db:after-restore`, `pnpm github:register`, `pnpm github:seal-key`, `docker compose up`.

## 3. Quality thresholds
- Coverage of a change: **≥ 80% of lines and ≥ 80% of branches**.
- Coverage of critical code: **100% of lines and branches**, for the whole file and not only for the change. A comment that takes code out of the measurement makes the check fail. Critical means permissions (`requireOwner()`, CSRF, owner check, permission check of installation tokens), data deletion (purge, "Delete all data" and its result, reconcile, retention, re-purge after a restore, the instance lock) and security-sensitive logic (sealing of the key, `Host` check and headers, outbound allow-list, rate limits, log redaction, the Markdown sanitiser, webhook signatures). T-151 lists the files.
- Rule tables: every row of the rule tables in R-011, R-013, R-015, R-027 and R-030 has a test.
- Performance budgets:

| Budget | Limit |
|---|---|
| LCP / INP / CLS / FCP / TBT | < 2.5 s / < 200 ms / < 0.1 / < 1.5 s / < 200 ms |
| Lighthouse performance | ≥ 90 |
| App screens, gzipped JS / CSS | < 300 KB / < 50 KB |
| Sign-in, gzipped JS / CSS | < 150 KB / < 30 KB |
| API reads / writes, p95 | < 300 ms / < 500 ms, except "Delete all data" |
| Overview, p75 / search filter | < 2 s with 50 apps / < 100 ms with 200 apps |
| Import of 100 / refresh of one app | < 2 min / < 30 s |
| Age of data | ≤ 15 min in normal running (R-031, R-032) |
| Share of GitHub's hourly limit | ≤ 50% |

- Accessibility: axe 0 serious/critical; Lighthouse a11y ≥ 95; 0 covered focus stops.
- Dependency audit: 0 critical/high at release. Image scan: the same.
- Files have at most 800 lines, functions about 50 lines, nesting at most 4 levels. ESLint enforces the first and the last.
- Tests: no skipped test without an issue; no test waits for a fixed time; clocks and random seeds are set in the test.

## 4. Overrides of standards
| Standard section | Override | ADR |
|---|---|---|
| `standards/performance.md`, writes p95 < 500 ms (also NFR-2) | "Delete all data" is exempt. Its limit of 30 seconds is a design value (A-AR8) | ADR-0007. The user decided the exemption and confirmed its wording on 2026-12-23 |
| `standards/security.md` §1, `.env.example` with names only | The file also holds safe example values for settings that are not secret. Secrets have no value | Architecture §8, clarification D, confirmed by the user on 2026-12-23 |
| `standards/security.md`, sanitise with DOMPurify | `rehype-sanitize` as the last step on the server, before storage | ADR-0006 |
| `templates/plan.md`, Inter through `next/font` | `@fontsource-variable/inter`, self-hosted, set as `--font-sans` | ADR-0001 |
| CI template, Node 22 | Node 24 | ADR-0001 |

`style-src` allows inline styles (ADR-0006). `standards/security.md` forbids `unsafe-inline` only for scripts, so this is not an override, but it is the open risk RR-4. The user has not accepted it.

## 5. Rules for repository files
- `CLAUDE.md`, `LICENSE`, `README.md`, `.gitignore`, `requirements-dev.txt` and `.github/` exist already. Scaffolding merges into them and does not replace them.
- `docs/product`, `docs/design`, `design/tokens.json`, `docs/architecture` and `standards` are frozen. A change needs a proposal (`CLAUDE.md`, rule 9). The user accepted several proposals on 2026-12-29, and their texts are in these documents now: `implementation-findings-m0`, `document-gaps-m0`, and RF-1 to RF-4 of `outage-and-lifecycle-rules`. On the same day the user also accepted the rest of the last one except A-SP9 to A-SP12, and `decisions-2026-12-29`.
- `package.json`, the lockfile, `messages/en.json`, the database schema and the feature index files each have one owner task (`specs/tasks.md`, rules).
- No secret, real repository name or real login appears in fixtures. Fixtures use `octo-owner` and `marker-*` names.
