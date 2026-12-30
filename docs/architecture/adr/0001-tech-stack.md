# ADR-0001: Tech stack

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Deciders | Architecture stage (BMAD architect role, autopilot). The DevBoard maintainer can revise it |

## Context
DevBoard is a self-hosted, single-owner dashboard kept by one maintainer. It needs:

- server-rendered pages from cached data (NFR-1, NFR-2);
- a background sync that never blocks the UI (NFR-3, NFR-9);
- one command to start an instance (NFR-13);
- strict handling of untrusted repository content (NFR-7).

The approved design fixes shadcn/ui, Radix, Tailwind v4, Inter, JetBrains Mono, Lucide, Recharts, TanStack Table, Sonner, cmdk and Style Dictionary 5 (`docs/design/design-system.md`). Paid services are not allowed for development.

Versions and licences below were read from the npm registry on 2026-12-23 with `npm view`.

## Options considered

**Application framework**

| Option | Pros | Cons |
|---|---|---|
| **A. Next.js 16 (App Router) + React 19** | Workflow default. Server Components read the database directly, so there is no client waterfall. Self-hosts as a Node server. shadcn/ui targets it | Nonce CSP forces dynamic rendering. Large framework surface to patch |
| B. React Router 7 (framework mode) + Vite | Smaller, simple server model | Departs from the default without a benefit for this product. Less shadcn guidance |
| C. Vite SPA + separate Fastify API | Clear split between API and UI | Slower first paint. Two deployables and duplicated auth. Works against LCP < 2.5 s |

**Database**

| Option | Pros | Cons |
|---|---|---|
| **A. PostgreSQL 18** | Row locks, partial indexes and `SKIP LOCKED` give data and job queue in one service. Two processes can write at once | One more container than SQLite |
| B. SQLite | No server, trivial backup | One writer at a time across web and worker. No pg-boss, so the queue would be hand-made |
| C. PostgreSQL 19 | Newest | 19.0 was released on 2026-11-19. A first `.0` release has no benefit here |

**Data access**

| Option | Pros | Cons |
|---|---|---|
| **A. Drizzle ORM + drizzle-kit, `pg` driver** | Typed SQL that stays close to the query, no engine binary. pg-boss uses the same driver and ships a Drizzle transaction adapter | No generated down migrations (handled in ADR-0007). Still 0.x |
| B. Prisma | Mature migrations | Heavier runtime. Aggregates for the overview would need raw SQL anyway |

## Decision
We will build one TypeScript repository that produces one container image with two entry points, `web` and `worker`.

| Concern | Choice (version seen) | Licence |
|---|---|---|
| Runtime | Node.js 24 LTS (24.24.0) | MIT |
| Language | TypeScript 6.0.3, `strict` | Apache-2.0 |
| Web | Next.js 16.5.3, React 19.3.1 | MIT |
| Styling | Tailwind CSS 4.3.5, shadcn/ui, `app/theme.css` built by Style Dictionary 5.8.1 | MIT / Apache-2.0 |
| Fonts, icons | `@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`, `lucide-react` 1.96.0 | OFL-1.1 / ISC |
| Client data | TanStack Query 5.108.9, Virtual 3.15.4, Table 9.3.7 | MIT |
| Forms, validation | react-hook-form 7.94.0, Zod 4.6.7 | MIT |
| Strings | next-intl 4.17.5, one `en` catalogue, no locale routing | MIT |
| Data | PostgreSQL 18, Drizzle ORM 0.45.4, `pg` 8.23.1 | PostgreSQL / Apache-2.0 / MIT |
| Jobs | pg-boss 12.43.0 (ADR-0004) | MIT |
| GitHub | `@octokit/core` 7.0.8 with DevBoard's own request gateway (ADR-0005) | MIT |
| OAuth, JWT | `oauth4webapi` 3.8.9, `jose` 6.3.1 (ADR-0003, ADR-0002) | MIT |
| Markdown | unified 11, remark-gfm 4, remark-rehype 11, rehype-sanitize 6 (ADR-0006) | MIT |
| File parsing | `yaml` 2.9.1, `smol-toml` 1.9.1 | ISC / BSD-3-Clause |
| Logs, metrics | pino 10.4.0, `@prometheus-io/client` 0.16.1 | MIT / Apache-2.0 |
| HTTP rate limiting | rate-limiter-flexible 11.9.0 | ISC |
| Tests | Vitest 5.1.2, Testing Library, Playwright 1.66.1, `@axe-core/playwright` 4.14.1, MSW 3.0.13, Testcontainers | MIT / Apache-2.0 / MPL-2.0 (axe, test only) |
| Tooling | pnpm, ESLint 10 with `eslint-plugin-boundaries`, Prettier, size-limit, Lighthouse CI | MIT / Apache-2.0 |

Four choices need a reason:

- **TypeScript 6.0, not 7.1.** `typescript-eslint` and `eslint-config-next` both declare `typescript >=4.8.4 <6.1.0` as a peer. `standards/coding-standards.md` requires type-checked linting, so TypeScript 7 waits for them.
- **Node 24, not 26.** Both are LTS. Node 24 is supported until 2028-04-30 and is already the maintainer's local version, so local and container runtimes match.
- **PostgreSQL 18, not 19.** Supported until 2030-11-14.
- **`@prometheus-io/client`, not `prom-client`.** npm marks `prom-client` as replaced by this package. It comes from the same repository under the Prometheus organisation, and declares support for Node 22, 24 and 26. It is still 0.x, so its version is pinned and only `worker` uses it, behind `platform/logging`.

The API is REST under `/api/v1` with an OpenAPI 3.1 contract (`standards/api-design.md`). Server Components call the same use cases directly instead of calling the API over HTTP. All client-side changes go through REST; Server Actions are not used, so there is one mutation surface to protect and test.

## Consequences
- Positive: one language, one image, one datastore and no paid service. The overview reads only from PostgreSQL.
- Negative / trade-offs:
  - Every page renders dynamically because of the CSP nonce, so there is no static or CDN page cache. That is acceptable for one signed-in user.
  - Drizzle is pre-1.0, so upgrades need a look at its changelog.
- Follow-ups:
  - T-001 pins exact versions in the lockfile and re-checks peer ranges.
  - Move to TypeScript 7 when both ESLint packages accept it.
  - Move to Node 26 before 2028-04-30.

## Sources
- Node.js schedule: https://github.com/nodejs/Release/blob/main/schedule.json
- PostgreSQL versions: https://www.postgresql.org/support/versioning/
- Next.js self-hosting: https://nextjs.org/docs/app/guides/self-hosting
- shadcn/ui data table (TanStack Table v9): https://ui.shadcn.com/docs/components/data-table
- pg-boss requirements: https://github.com/timgit/pg-boss
- `@prometheus-io/client`: https://github.com/prometheus/client_js
