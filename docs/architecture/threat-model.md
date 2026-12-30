# Threat Model — DevBoard

Method: STRIDE per trust boundary. Baseline: `standards/security.md` (ASVS L2, required by NFR-5; chapter names from OWASP ASVS 5.0.0).

| Field | Value |
|---|---|
| Date | 2026-12-23 |
| Amended | 2026-12-29: T8, T11, T13, T19, SR-7, SR-12 and SR-19, as accepted by the user (`openspec/changes/implementation-findings-m0`, `openspec/changes/document-gaps-m0`). Then accepted with the answer "ok": T19 (P) (`openspec/changes/open-questions-2026-12-29`). Then accepted with the answer "yes": T13 (`openspec/changes/open-questions-2026-12-29`) |
| Author | Architecture stage (BMAD architect role, autopilot) |
| Scope | The system in `docs/architecture/architecture.md`. Nothing is built yet, so every control below is planned, not tested |

## 1. Assets
| Asset | Why it matters | Classification |
|---|---|---|
| GitHub App private key | Can mint tokens that read every granted repository | sensitive |
| Installation tokens | Read access to granted repositories for one hour | sensitive |
| Client secret, webhook secret, `APP_ENCRYPTION_KEY`, database passwords | Allow impersonation, forged webhooks or decryption | sensitive |
| Owner session | Full use of DevBoard, including deletion | sensitive |
| Private repository metadata and files | The owner may not have published them | sensitive |
| Owner and contributor identities | Names, logins and activity of real people | personal |
| Synced data and history | Decisions depend on it. Snapshots cannot be fetched again | internal |
| Usage events | Show when the owner works | internal |
| GitHub API budget and the App's good standing | GitHub can ban an integration that ignores limits | internal |
| Host, image and build pipeline | Control of these gives control of everything above | sensitive |

## 2. Data flow & trust boundaries
```mermaid
flowchart LR
  subgraph Internet
    U([Owner browser])
    A([Attacker])
    AV[[avatars.githubusercontent.com]]
  end
  subgraph GitHub
    GW[[Webhooks]]
    GO[[github.com OAuth]]
    GA[[api.github.com]]
  end
  subgraph Registries
    R[[npm, PyPI]]
  end
  subgraph Host
    P[proxy] --> W[web]
    W --> D[(PostgreSQL)]
    K[worker] --> D
    S[/Secrets and sealed key/] --> W
    S --> K
    D --> BK[/Encrypted backup/]
  end
  CI[CI and package supply] --> Host
  U -- B1 --> P
  A -.-> P
  GW -- B2 --> P
  W -- B3 --> GO
  W -- B3 --> GA
  K -- B3 --> GA
  K -- B4 --> R
  U -- B6 --> AV
```

| ID | Boundary | Crosses |
|---|---|---|
| B1 | Browser to `web` | Pages, REST API, sign-in |
| B2 | GitHub webhooks to `web` | Signed deliveries from the internet |
| B3 | `web` and `worker` to GitHub | Credentials out, untrusted repository content in |
| B4 | `worker` to npm and PyPI | Package names out, versions in |
| B5 | `web` and `worker` to PostgreSQL | All stored data and the job queue |
| B6 | Browser to third-party hosts | Avatars and links the owner opens |
| B7 | Operator and host to the containers | Secrets, disks, backups, logs |
| B8 | Source, packages and CI to the image | Code that runs with every privilege |

**STRIDE coverage.** Each cell lists the threats in §3. "—" means the reason is given below the table.

| Boundary | S | T | R | I | D | E |
|---|---|---|---|---|---|---|
| B1 | T1, T2 | T4 | T7 | T5, T6, T37 | T8 | T3 |
| B2 | T9 | T10 | T7 | — | T11 | — |
| B3 | T12 | T13, T14 | T7 | T15, T16 | T17, T18 | T19 |
| B4 | T20 | T20 | — | T21 | T22 | — |
| B5 | T23 | T24 | T7 | T25 | T26 | T27 |
| B6 | T28 | — | — | T29 | — | — |
| B7 | T30 | T31 | T7 | T30, T32 | T33 | T34 |
| B8 | T35 | T35 | T36 | T36 | — | T35 |

- **B2 I, E:** the webhook response has no data, and a delivery can only queue a sync, which has no extra rights.
- **B4 R, E:** lookups are anonymous public reads. The answer is one version string.
- **B6 T, R, D, E:** the browser sends nothing that changes data. A blocked avatar shows initials.
- **B8 D:** a failed build does not touch the running instance.

## 3. Threats
Likelihood and impact are before mitigation. The last column names the requirement in §4.

| ID | Boundary / component | STRIDE | Threat | Likelihood | Impact | Mitigation | Requirement / test |
|---|---|---|---|---|---|---|---|
| T1 | B1 sign-in | Spoofing | Someone else signs in, or takes over the owner's old GitHub login name | M | H | Numeric `OWNER_GITHUB_ID`, `state`, PKCE, exact redirect URI. No session for others | SR-1 |
| T2 | B1 session | Spoofing | A session cookie is stolen, fixed or replayed after sign-out | M | H | Random 256-bit token, hash stored, `__Host-` cookie, new token per sign-in, server deletion, idle and absolute limits | SR-2 |
| T3 | B1 pages, API | Elevation | A route forgets its check, or relies on `proxy.ts` only | M | H | `requireOwner()` in every page and handler, plus a route inventory test | SR-3 |
| T4 | B1 API | Tampering | Another site makes the browser hide, purge or delete data | M | H | Fetch Metadata check with `Origin` fallback, JSON only, `SameSite=Lax`, typed confirmation checked on the server | SR-4, SR-21 |
| T5 | B1 pages | Information disclosure | Stored script from repository content reads the owner's data | M | H | Sanitise last, one HTML sink, nonce CSP, `connect-src 'self'` | SR-9, SR-10 |
| T6 | B1 responses | Information disclosure | Secrets or internals appear in errors, page data or the client bundle | M | H | Generic problem details, `server-only`, bundle scan, private key not in `web` | SR-7, SR-8 |
| T7 | B1, B2, B3, B5, B7 | Repudiation | No record of who signed in, purged or deleted, or of forged webhooks | M | M | Structured security events with time, action and result. The "delete all" event stays in the logs | SR-18 |
| T8 | B1 | Denial of service | A flood on sign-in, refresh or large bodies | M | M | Rate limits, body limits, timeouts, coalesced runs, reverse proxy. The framework holds at most 128 KB of a body | SR-5 |
| T9 | B2 | Spoofing | Forged webhook triggers syncs or deletion | H | H | HMAC-SHA256 over raw bytes, constant-time compare, `401`. No secret configured means the route is off | SR-6 |
| T10 | B2 | Tampering | A captured delivery is replayed | L | L | Delivery ID is a primary key. A payload only says what to sync; the data comes from the API | SR-6 |
| T11 | B2 | Denial of service | Huge or very frequent deliveries | M | M | 5 MB cap while reading, 10 s for a body, 8 at a time, rate limit, queue holds at most one waiting job per app | SR-5, SR-6 |
| T12 | B3 | Spoofing | A fake GitHub endpoint receives tokens | L | H | TLS verification always on, fixed hosts, override variables refused in production, redirects only to `api.github.com` | SR-12, SR-19 |
| T13 | B3 parsers | Tampering | Hostile Markdown, YAML, JSON or TOML exploits a parser or plants a bad link | H | H | Size limits, strict schemas, no custom YAML tags or aliases, scheme allow-list. Each Markdown parse runs in a process of its own, with a heap limit of 512 MB and no environment variables, and is ended with `SIGKILL` after 5 seconds. The built process runs with Node's permission model and may read only the files that it loads (`dist/worker/*`, `node_modules/*`, `package.json`). It can use at most 20 s of processor time (`ulimit`). The worker runs with `--disable-sigusr1`. Node does not call its permission model a protection against malicious code. Hostile code in the process could still use the network and send signals to the worker. Outside a container a parse can outlive a killed worker by up to 20 s of processor time. | SR-9, SR-11, SR-13 |
| T14 | B3 setup | Tampering | A forged `installation_id` links someone else's installation | M | H | The parameter is ignored. The installation's `account.id` must equal the owner's | SR-1, SR-7 |
| T15 | B3 credentials | Information disclosure | The App private key leaks through `web`, a file copy or a backup | M | H | Sealed with AES-256-GCM, only in `worker`, never in the database | SR-7, SR-16 |
| T16 | B3 tokens | Information disclosure | A token reaches logs, errors or the database | M | H | Memory only, one-hour life, log redaction, a test that scans logs and tables | SR-7, SR-8 |
| T17 | B3 budget | Denial of service | Sync uses up the limit or keeps calling while limited, and GitHub bans the App | M | H | Atomic budget with a 50% cap, stored backoff time, pace limit | SR-20 |
| T18 | B3 outage | Denial of service | GitHub is down or slow | H | M | Cached reads, timeouts, circuit breaker, stale banner | SR-20 |
| T19 | B3 permissions | Elevation | The App has write access by mistake, so a leak can change repositories | M | H | Tokens are requested read-only. The permissions of the installation are read at every reconcile, also during an outage of GitHub that pauses the sync, and anything but the four read permissions stops the sync and tells the owner. This does not protect a leaked key while the access exists; only the owner can remove it | SR-7 |
| T20 | B4 | Spoofing, Tampering | A registry returns false or hostile data | L | L | TLS, fixed hosts, version checked by pattern and length, shown as text | SR-11, SR-12 |
| T21 | B4 | Information disclosure | A private package name is sent to a public registry | M | M | No lookup for private repositories | SR-12 |
| T22 | B4 | Denial of service | A registry is slow or down | M | L | 10 s timeout. The link shows without a version | SR-20 |
| T23 | B5 | Spoofing | Another process connects to the database | L | H | Internal network, no published port, separate passwords per role | SR-14 |
| T24 | B5 | Tampering | SQL injection through a filter, search or file field | L | H | Drizzle parameters only, lint rule against raw SQL strings, schema-checked input | SR-14 |
| T25 | B5 | Information disclosure | A database dump exposes credentials or sessions | M | H | No credential stored, session hashes only, disk encryption | SR-2, SR-7, SR-16 |
| T26 | B5 | Denial of service | Slow queries or a full disk stop the app | M | M | Indexes, page limits, statement timeout, retention job, disk alert | SR-15, SR-18 |
| T27 | B5 | Elevation | A runtime process changes the schema | L | M | Runtime role has data rights only. The owner role is used by `migrate` alone | SR-14 |
| T28 | B6 links | Spoofing | A link in repository content leads to a phishing page or controls the tab | M | M | `https`, `http`, `mailto` only, `noopener noreferrer`, external icon, content marked as from the repository | SR-13 |
| T29 | B6 avatars | Information disclosure | An image host learns the owner's IP address or which app is open | M | L | One host in `img-src`, no repository images, `no-referrer`. GitHub still sees the address | SR-10, SR-13 |
| T30 | B7 secrets | Spoofing, Information disclosure | Secrets are read from `.env`, an image layer or the repository | M | H | `.env` is ignored by git, no secret at build time, file mounts, secret scan, per-process secrets | SR-17, SR-19 |
| T31 | B7 | Tampering | A backup or volume is changed | L | M | `age` encryption detects changes, restore is rehearsed, a new sync replaces GitHub data | SR-16 |
| T32 | B7 deletion | Information disclosure | Purged data stays in tables, late writes, logs or backups, or returns with a restore | M | H | Cascade delete, row locks and exclusion check, IDs and codes only in jobs and their errors, no planner statistics on names, no path, query or error text in any container log, 14-day backups, re-purge after a restore | SR-8, SR-15 |
| T33 | B7 | Denial of service | The host or disk fails | M | M | Restart policy, health checks, off-host backup, restore target of 1 hour | SR-16 |
| T34 | B7 | Elevation | A break-in to `web` spreads to the host | M | H | Non-root, read-only file system, no added capabilities, no Docker socket, internal networks | SR-14, SR-19 |
| T35 | B8 | Spoofing, Tampering, Elevation | A malicious or vulnerable package or Action runs in the build or the app | M | H | Lockfile, install scripts off by default, pinned Actions, audit, image scan, update PRs | SR-17 |
| T36 | B8 | Repudiation, Information disclosure | A CI log leaks a secret, or a release cannot be traced to a commit | L | H | Read-only CI tokens, no production secrets in pull requests, image labelled with the commit | SR-17 |
| T37 | B1 deletion result | Information disclosure | A stranger reads the deletion result, which needs no session | L | L | The ID is a UUIDv7 with 74 random bits, known only to the owner's browser. Any other ID gives `running` or `not_completed`. Reads have their own limit of 20 per minute, and at most 2 may wait at once, so they cannot use up the connections of `web` | SR-3, SR-5, SR-21 |

### High risks and what remains
"High" means high impact with medium or high likelihood. The remaining level is this stage's estimate and must be confirmed by tests.

| Threats | Main reason the level drops | Remaining |
|---|---|---|
| T1, T2, T3, T4 | Numeric owner check, hashed server sessions, one enforced check, two CSRF layers | Low |
| T5, T13 | Three independent layers: parser without raw HTML, sanitiser, CSP | Low |
| T6, T16 | Nothing to leak from `web` or the database; redaction and scans | Low |
| T9, T14 | Signature check; spoofable parameter ignored | Low |
| T15, T19 | Key sealed and isolated; read-only tokens limit the damage | Low |
| T17 | Hard cap shared by all jobs | Low |
| T25, T32 | No credentials stored; cascade, locks and clean logs. Backups keep data for up to 14 days, and a restore needs the re-purge step | Medium |
| T30 | Separation helps, but the operator controls the host | Medium |
| T34 | A container without root, capabilities or a Docker socket limits the spread. The attacker can still read what `web` can read in the database, private repository content included | Medium |
| T35 | Checks reduce the chance; a new supply-chain attack stays possible | Medium |

No high risk is left without a mitigation.

## 4. Security requirements derived
| ID | Requirement | Verified by |
|---|---|---|
| SR-1 | Only the account whose numeric ID equals `OWNER_GITHUB_ID` gets a session. `state` and PKCE S256 are required. An installation is accepted only if its account has the same ID | Integration tests: owner, other account, wrong `state`, missing verifier, foreign installation |
| SR-2 | Session tokens are 256-bit random and stored only as SHA-256. The cookie is `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`. New token at sign-in, server deletion at sign-out, 7 days idle, 30 days absolute | Integration tests; the old cookie is refused after sign-out |
| SR-3 | Every page and handler calls `requireOwner()` unless it is on the public list (ADR-0003). The public deletion result returns only one of three fixed words. Unknown IDs return `404` | Route inventory test; a test without a session for each route |
| SR-4 | A state-changing request needs `Sec-Fetch-Site: same-origin`, or a matching `Origin` when that header is missing. Bodies must be JSON | Integration tests: cross-site, missing headers, form body |
| SR-5 | Rate limits and body limits follow `architecture.md` §8. The client address is taken only from trusted proxy hops | Tests for `429` with `Retry-After`, `413`, and a forged `X-Forwarded-For` |
| SR-6 | Webhooks are verified over the raw body in constant time before parsing. Invalid gives `401` and a log entry. Each delivery ID acts once | Tests: valid, unsigned, wrong secret, changed byte, repeat, too large, no secret |
| SR-7 | The App key is sealed at rest and readable only by `worker`. GitHub tokens are never stored. Requested and granted permissions are read-only, otherwise sync stops | Test that scans all tables; test with an installation that has a write permission; test with a write permission in the token answer; Compose review |
| SR-8 | No secret or token appears in logs, errors, page data or the client bundle. No log of any container holds a request path, query or referrer, a repository name, a login, search text, or the OAuth `code` or `state` | Tests with marker secrets and marker names that search the logs of `proxy`, `web`, `worker`, `migrate`, `db` and `backup`, plus responses and `.next/static`. The run includes sign-in, a search, a proxy error, a failed GitHub request, a failed query, an uncaught page error and an unhandled rejection |
| SR-9 | Repository Markdown is sanitised as the last step before storage, and shown only by `Prose` | XSS fixture set through the real pipeline; lint rule; E2E that no script runs |
| SR-10 | Pages send the CSP and headers in ADR-0006. Scripts have no `unsafe-inline`. Signed-in responses are `no-store` | Header tests in CI and on staging; E2E fails on a CSP violation |
| SR-11 | Files over 1 MB are refused. Each parse has a schema and a 5 s limit. One bad file does not stop the sync | Tests: large file, YAML tag and alias bomb, deep nesting, wrong types, slow regex input |
| SR-12 | Server code connects only to the four hosts in ADR-0006, and `github.com` only for sign-in. No URL from content is fetched. Private package names are not sent out, also after a change of visibility. The browser loads resources only from the instance and the avatar host. The shared configuration refuses `NODE_TLS_REJECT_UNAUTHORIZED=0`, so no process starts without TLS checks; an operator with an own certificate authority uses `NODE_EXTRA_CA_CERTS`. **What remains:** a name of the list that leads to a private address is not noticed, but the server there has no valid certificate | Unit tests of the fetch wrapper; start-up test with the refused variable; counted registry requests (ADR-0006); server and browser network capture in the J1–J5 E2E run |
| SR-13 | External links allow only `https`, `http` and `mailto`, with `noopener noreferrer`. Avatar URLs must be on `avatars.githubusercontent.com` | Unit tests with `javascript:`, `data:`, protocol-relative and look-alike hosts |
| SR-14 | All SQL is parameterised. Runtime processes use a role without schema rights. The database has no public port | Lint rule; test that the runtime role cannot create a table; Compose review |
| SR-15 | Purge leaves only the repository ID. Revoked access deletes data within one sync cycle. "Delete all data" leaves no repository data, token, session or event. Neither a running sync nor a running `installation-reconcile` can write data back. After a restore, later purges are repeated before `worker` starts. Retention runs daily | Database tests for each case, including a purge and a "Delete all data" during a sync and during a reconcile. A search for the marker repository in **every table of every schema**, `pgboss` and `pg_catalog` included, and in all container logs. It runs after a purge and after "Delete all data", each following a failed GitHub request, a failed query, a job timeout and an `ANALYZE`. A purge while other apps with the same contributors sync. A test of `pnpm db:after-restore` |
| SR-16 | Production uses TLS 1.2+, encrypted disks and encrypted backups kept for 14 days. A restore has been rehearsed. The sealed key and its encryption key are not in the same backup. Container logs are kept for 14 days at most, and a replacement proxy logs no path or query | Deployment checklist and restore log. `APP_URL` must be `https` |
| SR-17 | Lockfile installs, install scripts off unless allowed, pinned Actions, secret scan, dependency audit and image scan. No open critical or high finding at release | CI jobs |
| SR-18 | Security events in `architecture.md` §8 are logged with time, actor, action and result, without personal data. Alerts exist for the listed conditions, including a stopped worker | Log tests; alert file review |
| SR-19 | Required configuration is checked at start. `DEVBOARD_ENV` decides the rules, and a missing value means `production`. Production refuses an `http` `APP_URL`, an unsealed key and any host override. `test` and `development` refuse an `APP_URL` or override host that is not loopback or `*.test`, and listen on loopback only. A request with a foreign `Host` gets `421`, except for requests that Next.js answers before `proxy.ts` (`//x`, full URLs, `TRACE`, `/_next/data/<build id>/…` without `.json`), whose answers hold no data and do not lead to another host. `.env.example` contains no secret value | Start-up tests for each value and for a missing one, all with `NODE_ENV=production`; secret scan |
| SR-20 | GitHub use stays at or below 50% of each hourly limit, background use is released evenly over the hour, and other work cannot take the share of scheduled sync. No request leaves before the stored retry time. Every outbound call has a timeout. Pages work while GitHub is down | Simulated low budget, secondary limit and outage tests; two-worker test; pacing test without `304`; soak test |
| SR-21 | Purge works only on hidden apps. "Delete all data" needs the owner's login, checked on the server, and is all or nothing. The UI never reports a result it does not know, and `not_completed` is returned only when the deletion can no longer commit | Integration tests: visible app gives `409`, wrong login gives `422`, a failure halfway leaves all data, a lost answer gives the true result, also behind a long writer, after a late request and past the deadline. A flood of status reads leaves connections free |

### Coverage of ASVS 5.0.0
This maps chapters, not single requirements. The specification stage writes the detailed list.

| ASVS chapter | Covered by |
|---|---|
| V1 Encoding and Sanitization, V2 Validation and Business Logic | SR-9, SR-11, SR-13, SR-14, SR-21 |
| V3 Web Frontend Security | SR-4, SR-10 |
| V4 API and Web Service | SR-3, SR-5, SR-6 |
| V5 File Handling | SR-11. There are no uploads |
| V6 Authentication, V10 OAuth and OIDC | SR-1. GitHub handles passwords and second factors |
| V7 Session Management | SR-2 |
| V8 Authorization | SR-3 |
| V9 Self-contained Tokens | Only the App JWT, made and used in `worker` (SR-7) |
| V11 Cryptography | SR-2, SR-7. Node's `crypto` and `jose`; no algorithm of our own |
| V12 Secure Communication | SR-12, SR-16 |
| V13 Configuration | SR-14, SR-17, SR-19 |
| V14 Data Protection | SR-8, SR-15, SR-16 |
| V15 Secure Coding and Architecture | SR-17, SR-20 |
| V16 Security Logging and Error Handling | SR-8, SR-18 |
| V17 WebRTC | N/A — not used |

## 5. Residual risks accepted
**No risk has been accepted.** An agent cannot accept a risk for a person. The rows below are what remains after mitigation, and they wait for the maintainer.

| Risk | Reason accepted | Accepted by | Date |
|---|---|---|---|
| RR-1: purged or deleted data stays in backups for up to 14 days. Restoring such a backup brings it back; the restore command purges it again, but if the old database is lost and the logs do not reach back to the backup, the owner must repeat the purges by hand (T32, medium) | Not accepted yet. Proposed because per-app encryption is out of proportion for one owner. Tables, jobs, planner statistics and container logs keep no name after a purge (`architecture.md` §6). Freed disk pages can hold old rows until PostgreSQL reuses them. A replacement proxy that the operator runs is outside DevBoard's control | Awaiting DevBoard maintainer | Pending |
| RR-2: host security, disk encryption and storing the two key parts separately depend on the operator (T30, medium) | Not accepted yet. Cannot be enforced by the app. Checked at the deployment gate | Awaiting DevBoard maintainer | Pending |
| RR-3: a new supply-chain attack may pass the checks (T35, medium) | Not accepted yet. Common to every npm project | Awaiting DevBoard maintainer | Pending |
| RR-4: `style-src` allows inline styles (T5, low) | Not accepted yet. Approved libraries need it. Source styles are stripped and `img-src` is narrow | Awaiting DevBoard maintainer | Pending |
| RR-5: GitHub sees the owner's IP address when avatars load (T29, low) | Not accepted yet. The owner already uses GitHub. A proxy would add a new outbound path | Awaiting DevBoard maintainer | Pending |
| RR-6: a stolen, unlocked browser session can delete all data; the login name to type is visible in the UI (T4, low) | Not accepted yet. GitHub data can be imported again, and backups cover the rest | Awaiting DevBoard maintainer | Pending |
| RR-7: someone who breaks into `web` can read the synced data, private repository content included, even if the host stays safe (T34, medium) | Not accepted yet. `web` must read this data to show it. The App key is not reachable from there | Awaiting DevBoard maintainer | Pending |
