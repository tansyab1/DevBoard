# ADR-0008: Deployment topology and portability

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes. The hosting target stays open until the human deployment gate |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: IF-5a, IF-5b, F-6, F-14, F-17 (`openspec/changes/implementation-findings-m0`, `openspec/changes/document-gaps-m0`) |
| Deciders | Architecture stage (BMAD architect role, autopilot) for the topology. The DevBoard maintainer for the hosting target |

## Context
`docker compose up` must start a complete instance (NFR-13). The reference deployment targets 99.5% monthly availability (NFR-9). `docs/idea.md` leaves the hosting target to the user, and this stage must not commit them to a cost.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| **A. Docker Compose reference, plain containers** | Runs on any host with Docker. No vendor API | The operator owns updates, TLS and backups |
| B. Serverless platform | Little operations work | The worker needs a long-running process. Ties the design to one vendor |
| C. Kubernetes manifests | Rolling updates | Far too much for one user |

## Decision
We will ship one image and a Compose file. No vendor-specific service is used.

| Service | Role | Network |
|---|---|---|
| `proxy` (Caddy, profile that `.env.example` turns on) | TLS 1.2+, request size limit, and 10 s for a request body. Answers `421` to any other host and `405` to `TRACE`. No access log. Can be replaced by the host's own proxy | Public 80 and 443 |
| `web` | Next.js server | Internal. Without the proxy, set `COMPOSE_FILE=compose.yaml:ops/compose/no-proxy.yaml` as well, which binds it to localhost |
| `worker` | Jobs, `/metrics` and `/healthz` on port 9464. The Compose health check calls `/healthz`, which fails when no tick has finished for 3 minutes. A second worker stands by (ADR-0004). It has `stop_grace_period: 30s`, because Docker otherwise kills it after 10 seconds | Internal only |
| `migrate` | One-shot: migrations and the pg-boss schema, with the owner role | Internal only |
| `db` | PostgreSQL 18 | Internal only, never published |
| `backup` (optional profile) | Nightly `pg_dump`, encrypted with `age`, kept for 14 days | Internal only |

- "Internal" means that no port is published. `web` and `worker` still need outbound access to the hosts in ADR-0006; `db` has none.
- Containers run as a non-root user with a read-only root file system, temporary files in memory (`tmpfs`), no core dumps, no added capabilities and `restart: unless-stopped`. Images are pinned by digest.
- Each service has a limit for memory and for processes. The values come from the load tests.
- Secrets come from environment variables or mounted files (`*_FILE`). `web` and `worker` each receive only what they need (ADR-0002).
- **No request paths in logs.** App pages have the repository name in the path, and the sign-in callback has `code` and `state` in the query. So:
  - `proxy` has no access log. Its runtime and error log uses Caddy's `filter` format to delete the request fields, because an error entry can include the address.
  - `web` logs only what `architecture.md` §8 lists.
  - `db` runs with `log_min_messages=log`, `log_error_verbosity=terse`, `log_min_error_statement=panic`, and statement, duration and lock-wait logging off. `terse` alone is not enough: the main text of an error can quote a stored value, such as `invalid input syntax for type integer: "…"`. With `log_min_messages=log` PostgreSQL still logs its own start, stop and fatal events, but no failed queries. `web` and `worker` log those with their SQLSTATE code.
  - `migrate` prints the migration name and the SQLSTATE code of an error, not the error text.
  - `backup` pipes `pg_dump` straight into `age`, so no plain file is written, and logs only the exit code.
  - The README tells operators who use their own proxy, tunnel or container platform to turn off access logs, or to drop the path, query and referrer. DevBoard cannot check this.
- The first start needs no domain: `APP_URL=https://localhost` with a certificate from Caddy's local authority (`architecture.md` §9). Webhooks need a public address; scheduled sync does not.
- `web` starts after `migrate` succeeds. A failed `worker` does not stop `web`, so cached data stays available.
- Compose recreates containers on upgrade, which means a few seconds of downtime. 99.5% allows about 3.6 hours per month.

**Hosting options for the deployment gate.** None is chosen, and prices were not checked.

| Option | Fits when | Watch for |
|---|---|---|
| A small virtual server with Compose | A public URL and webhooks are wanted | Patching, disk encryption, off-host backups |
| A machine at home, reached by VPN or a tunnel | No public exposure is wanted | Webhooks need a public URL. Polling still meets FR-23. A tunnel provider is a new third party |
| A container platform with managed PostgreSQL | Less operations work is wanted | It must run two long-lived processes. Rolling updates overlap two workers; the lock in ADR-0004 handles that, but needs a direct database connection, not a transaction-mode pooler. Recurring cost. Check its disk encryption and backup deletion |

## Consequences
- Positive: the choice of host stays free, and moving means restoring one database plus the configuration.
- Negative / trade-offs: disk encryption, backups and updates depend on the operator. They become checks in the deployment stage (SR-16), together with the log settings of a replacement proxy and the age limit for logs.
- Follow-ups:
  - The maintainer picks the host at the deployment gate.
  - Rehearse restore and rollback on staging first, including the re-purge step (ADR-0007).

## Sources
- Reverse proxy advice and graceful shutdown: https://nextjs.org/docs/app/guides/self-hosting
- Caddy access logs and the `filter` format: https://caddyserver.com/docs/caddyfile/directives/log
- Caddy certificates for `localhost`: https://caddyserver.com/docs/automatic-https
- PostgreSQL log settings: https://www.postgresql.org/docs/18/runtime-config-logging.html
