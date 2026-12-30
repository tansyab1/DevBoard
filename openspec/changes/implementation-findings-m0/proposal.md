# Change Proposal — implementation-findings-m0

| Field | Value |
|---|---|
| Author | architect subagent |
| Date | 2026-12-24 |
| Type | tech change (corrections of approved ADRs, threat model, requirements and tasks) |
| Status | **Accepted** by the user on 2026-12-29, all items (§8). The approved documents hold the texts since 2026-12-29. The code follows with the tasks named in §6 |
| Amended | **2026-12-24, second version.** Only IF-5 and IF-8 changed. The new parts are marked **[Added 2026-12-24]** |

Checked against `build/devboard` at `d061025`. Line numbers refer to that commit. The added parts were checked at `5cc8864`.

## Summary for the user
> **[Added 2026-12-24] If you read the first version, read only this and the marked parts of IF-5 and IF-8.** A new measurement showed that `proxy.ts`, the file that checks the web address, has a side effect. As soon as it exists, Next.js collects the whole body of every request before our code sees it. Anybody can then open many requests, never finish them, and fill the memory of `web`. IF-5 now has a second part (**IF-5b**) that prevents this, and IF-8 allows the two extra files it needs. The first part of IF-5 (**IF-5a**) is as before, plus one more kind of odd request.

**What you are asked to decide:** eight corrections, IF-1 to IF-8. Each can be accepted or rejected alone. We recommend accepting all of them.

**The important one is IF-1.** DevBoard promises to stop if its GitHub App ever gets write access. The approved check cannot notice that. DevBoard always asks GitHub for a read-only token, and GitHub's answer describes that token, not what the App is allowed to do. The proposal reads the App's real permissions in a request that DevBoard already plans to make at every sync interval, so it costs no extra request.

What IF-1 does and does not do:
- DevBoard's own tokens stay read-only in every case. DevBoard cannot change your repositories by this mistake.
- The danger is a stolen App key. If the App has write access, a thief with the key could ask GitHub for tokens that can write.
- The check does not prevent a theft and does not take the access away. It stops syncing and tells you. Only you can remove the write access, on GitHub.

| Item | In one sentence | Can you notice it? |
|---|---|---|
| **IF-1** | Detect write access of the App where GitHub really reports it | **Yes:** syncing stops, with a message |
| **IF-2** | Connect the status and links of `.devboard.yml` to the sync | No new behaviour. Without it, an approved feature does not work |
| **IF-3** | Name the task that can record the end of an import | No. Without it, one local statistic may be missing |
| **IF-4** | Add eight placeholder files to a list | No |
| **IF-5** | a: Say honestly which requests the check of the web address cannot reach, and close them in the supplied proxy. **b [Added 2026-12-24]:** Keep unfinished requests from filling the memory | Hardly: only odd requests get another answer |
| **IF-6** | Name the theme script as a permitted exception in a security rule | No |
| **IF-7** | Write the reference number of an error page to the log, so that it can be found | **Yes:** the number becomes useful |
| **IF-8** | Allow one task to edit one more file; **[Added 2026-12-24]** now three files in total | No |

IF-2, IF-3, IF-4, IF-6 and IF-8 only connect or describe parts that are already planned.

## 1. Why
Implementation of M0 compared the approved texts with real libraries and with GitHub's documentation. Two texts promise something that cannot happen as written (IF-1, IF-5), one design has a harmful side effect (IF-5b), one makes an approved feature useless (IF-7), and five have gaps between tasks or documents.

**Other proposals.** None of the four existing ones covers or contradicts an item. `outage-and-lifecycle-rules` touches two:
- IF-1 relies on its rule that token and installation requests "never count as a failure of an app" (§2, RF-1, row 8). RF-1 is undecided, so IF-1 states the same rule for its own case.
- IF-1 and IF-2 add work to T-047 and T-053, which stay blocked until RF-1 is decided. This proposal does not unblock them.

## 2. What changes

### IF-1 — Write access of the GitHub App is not detected
**The user can notice this change. Security.**

**Approved text**

| Place | Text |
|---|---|
| ADR-0002, line 49 | "Each installation token is requested with the four read permissions explicitly. If the response shows any `write` permission, the worker discards the token, stops syncing and shows a connection error." |
| `threat-model.md`, T19 | "The App has write access by mistake, so a leak can change repositories" · "Tokens are requested read-only. Any write permission in the answer stops the sync" |
| `threat-model.md`, SR-7 | "Requested and granted permissions are read-only, otherwise sync stops" · verified by "test with a write permission in the response" |
| `requirements.md`, R-003, "The App was given write access" | "Given the token answer lists a permission with `write` / When the worker requests a token / Then the token is discarded, sync stops, and S1, S5 and S6 show a connection error with a link to the App settings" |

**Problem and evidence**

GitHub's documentation confirms the finding:
- "Optionally, use the `permissions` body parameter to specify the permissions that the installation access token should have. If `permissions` is not specified, the installation access token will have all of the permissions that were granted to the app." ([apps][1])
- "The response will include an installation access token, the time that the token expires, **the permissions that the token has**, and the repositories that the token can access, if applicable." ([token][2])

So a token requested with four read permissions reports four read permissions, also when the App may write. The approved check fires only if GitHub breaks its own contract. The fake GitHub of T-020 behaves the same way (`tools/fake-github/app.ts`, line 597).

**Where the real access is visible**

| Request | What GitHub documents | Use |
|---|---|---|
| `GET /app/installations` | "The permissions the installation has are included under the `permissions` key." ([apps][1]) | **Yes.** ADR-0002 already uses it to find the installation |
| `GET /app/installations/{installation_id}` | "Enables an authenticated GitHub App to find an installation's information using the installation id." The example answer has `permissions` ([apps][1]) | **Yes**, equal. ADR-0007 already uses it for an uninstalled App |
| `GET /app` | "Returns the GitHub App associated with the authentication credentials used." ([apps][1]) | No. It describes the App's registration. That is not what the installation has, as long as a change waits for acceptance |

All three need the App's JWT, which only `worker` can make.

**When permissions change later**
- "Updated permissions won't take effect on an installation or user authorization until the new permissions are approved." ([modify][3])
- "If you do not approve the additional permissions, the GitHub App will still retain its current permissions." ([approve][4])
- A webhook reports the acceptance: "You can use the installation webhook to find out when people accept new permissions for your app." ([modify][3]) The action is `new_permissions_accepted`. "All GitHub Apps receive this event by default." ([events][5])

So a waiting change is not yet a danger: "The installation access token cannot be granted permissions that the app was not granted." ([apps][1]) The check needs to look at the installation only.

**What the risk really is.** DevBoard's tokens stay read-only. Somebody who has the App key (the sealed file and `APP_ENCRYPTION_KEY`, or control of `worker`) can sign a JWT and request a token without DevBoard's limits. If the installation has write access, that token can change every repository granted to it. Stopping the sync does not take this away; it makes the owner act.

**Proposed rule**

| Question | Rule |
|---|---|
| What is checked | `permissions` of the installation, in the answer that `installation-reconcile` already reads. Allowed are `metadata`, `contents`, `issues` and `pull_requests`, each with `read`. Any other level or name is too much. R-003 already says "shall refuse to work with more" |
| When | At every run of `installation-reconcile`, before it lists repositories: at the first connection, every sync interval, after every `installation` webhook, and when the owner checks the connection again |
| What stops | `github_connection.status` becomes `excess_permissions`. The run ends: it lists, imports and deletes nothing. While the status holds, the token module gives out no token, also not one in memory, and the tick queues no sync. A sync that is already running ends without storing, and does not count as a failure of its app |
| What stays | All data, readable as before. Ages keep growing and the stale banner appears. No row is written to `sync_pauses`, because GitHub did not force this stop |
| What the owner sees | On S1, S5 and S6 (R-003): "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub." with a link to the App settings. The wording is new (Q-1) |
| How sync resumes | The owner lowers the permissions on GitHub. The next run finds them correct and sets `connected`. The apps are due, so the tick queues them. "Check again" (`POST /v1/github-connection/checks`) does it at once |
| If the check fails | An error, a timeout or an answer without a readable `permissions` proves nothing, so the last known status stays and the next run tries again. A first connection is never `connected` without a successful check. The tokens are read-only in the meantime |
| Cost | **No extra request.** ADR-0005 (line 69) already pays "1 request plus 1 per 100 repositories" for this job |
| Second line | The check of the token answer stays as it is |

Detection takes up to one sync interval, or as long as a webhook needs if webhooks are set up.

**Proposed text**
- **ADR-0002**, line 49, after the existing sentences: "This only guards against an answer that breaks GitHub's contract, because the answer lists the permissions of the token, not of the App. The real check reads `permissions` of the installation in every `installation-reconcile`. Anything but the four read permissions sets the connection to `excess_permissions`: no token is given out and no sync is queued until a later run finds the permissions correct. A failed check changes nothing."
- **T19**, mitigation: "Tokens are requested read-only. The permissions of the installation are read at every reconcile, and anything but the four read permissions stops the sync and tells the owner. This does not protect a leaked key while the access exists; only the owner can remove it."
- **SR-7**, verification: "test with an installation that has a write permission; test with a write permission in the token answer".
- **R-003**: the four scenarios of §5 replace "The App was given write access". The token scenario stays under the name "The token answer lists write access".

**Tasks**

| Task | Change |
|---|---|
| T-042 | Gives out no token while the stored status is `excess_permissions`. Test: "no token while the installation has too many permissions, also not from memory". Its existing test stays |
| T-058 | Does the check and stores the status. Tests: "a write permission of the installation stops before the listing"; "correct permissions connect again"; "a failed check keeps the status"; "a waiting change does not stop the sync" |
| T-047 (blocked, RF-1) | Test: "no sync is queued while the connection has too many permissions" |
| T-053 (blocked, RF-1) | Test: "a sync without a token for this reason counts no failure" |
| T-059 | No change: the API has `excess_permissions`, and its test "too many permissions are reported" exists |
| T-102 | No change of code: every `installation` delivery already queues a reconcile. Its test should include `new_permissions_accepted` |
| T-016 | The new message, if accepted before that task ends |
| T-136 | Live steps: raise a permission, look at the answer before and after acceptance, lower it, check that sync resumes |
| T-041 | **No change.** A check while sealing the key would see one moment only, and the tool would need network access |

**Alternatives**
- *Check when a token is made*, with `GET /app/installations/{id}` in T-042: about one more request an hour, and detection takes up to an hour. Not better.
- *Also check `GET /app`*: would warn before the owner accepts a change. One more request per run, for a state that is not yet dangerous. Left out (Q-3).
- *Warn without stopping*: contradicts R-003 and SR-7.

**If rejected:** the approved scenario passes in a test with an invented answer, and write access is never noticed in reality. T19 and SR-7 would then have to say so.

**Recommendation: accept.**

### IF-2 — The settings of `.devboard.yml` are never stored
**Connects planned parts.**

**Approved text**
- `architecture.md`, line 68: FR-7 is stored in "`apps.config_status`, `apps.config_links`" by the job `app-sync`.
- `tasks.md`, "Stubs and slots": "`features/repo-content/application/ports/app-settings.ts`, called by T-071 | T-080".
- T-053, test: "documents, waiting items and events are called through their ports".

**Problem and evidence.** T-071 only reads the settings. The port of T-139 has a second function, `applyAppSettings(tx, { appId })`, which "takes over the `.devboard.yml` that `storeDocuments` left in the same transaction". Nothing in the plan calls it. T-080 fills in the function, but may not edit `sync-app.ts`, which belongs to T-053. T-080's test "a status in the file changes the overview after a sync" would show the gap, but only in M5.

**Proposed text**
- Stub table: "`…/ports/app-settings.ts`, called by T-053 (`applyAppSettings`) and T-071 (`readAppSettings`)".
- T-053, additional test: "the settings of `.devboard.yml` are applied through their port right after the documents, in the same transaction, at every stored sync". It runs also when no file changed or the file is gone, because R-012 "The file is removed" needs that.
- "Wiring", new row: App sync · Settings of `.devboard.yml` · built by T-080 · connected by T-053 · `features/sync/application/sync-app.ts` · the test above. The script that checks the order of the rows expects the connecting task after the builder, but T-053 comes first and calls the stub. If the script refuses the row, only the stub table and the test change.

**Affected:** T-053 (blocked, RF-1), T-080; R-012, FR-7; `tests/integration/app-sync.test.ts`.

**If rejected:** `.devboard.yml` has no effect, or T-080 stops in M5 and asks for a file of another task.

**Recommendation: accept.**

### IF-3 — The task for `import_completed` cannot see the end of an import
**Connects planned parts. The finding was narrower than reported.**

**Approved text**
- `requirements.md`, R-042, line 2066: "`import_completed` | `worker` | `repo_count`, `failed_count`, `duration_ms` | T-060".
- T-060, test: "the end stores import_completed with repo_count, failed_count and duration_ms".

**Problem and evidence.** It is not true that nobody records the event: T-060 is named three times (R-042, its own test, and the stub table). But T-060 cannot do it with its files. An import ends in `worker`, when its last item ends. That is in `features/sync/application/runs.ts` of T-054. T-060 has only the API routes and the start of the import, and `plan.md` §4.2 lists it as a writer in `web`.

**Proposed text**
- R-042, producer: "T-054".
- Stub table, `record-event.ts`: add T-054 to the callers and remove T-060.
- T-054: requirement R-042 added; test "the end of an import run records `import_completed` once, through `usage/record-event`; a refresh records none". The step that ends the run decides who records, so two items that end together give one event. The event follows the commit, as `plan.md` §4.2 asks for usage events.
- T-060 keeps its test, which proves the whole path.

**Alternative:** add `runs.ts` to the files of T-060. Then two tasks own one file, against the rule in `tasks.md`.

**Affected:** T-054, T-060; R-042, R-005 "100 repositories"; the metric "Activation" of the PRD (§6).

**If rejected:** T-060 stops and asks for the file, or the event is missing and "Activation" cannot be measured. The import itself works.

**Recommendation: accept.**

### IF-4 — Eight stubs are missing from the table
**Connects planned parts.**

**Approved text:** `tasks.md`, "Stubs and slots": "Each file below is created as a neutral stub and replaced by exactly one later task." T-139: "`tools/stubs/stubs.json` lists every stub of the plan".

**Problem and evidence.** `stubs.json` has all of them, the table lacks eight. `tools/stubs/check.test.ts`, line 151, keeps them in `OUTSIDE_THE_TABLE`. All eight are described elsewhere in `tasks.md` (T-040, T-104, and the files of the later tasks).

**Proposed text**, two rows:

| Created by | File | Replaced by |
|---|---|---|
| T-040 | `worker/handlers/{tick,installation-reconcile,app-sync,app-enrich,star-backfill,daily-snapshot,maintenance}.ts` | T-047, T-058, T-053, T-088, T-089, T-088, T-114 |
| T-104 | `app/(owner)/settings/apps/page.tsx` | T-105 |

In the same commit, `OUTSIDE_THE_TABLE` is removed from the test. Tried in a copy: with the rows alone 1 of 18 tests fails; with both changes all 18 pass.

**Affected:** `specs/tasks.md`, `tools/stubs/check.test.ts` (T-139). No requirement.

**If rejected:** nothing breaks. The exception list stays in the test, and the table stays incomplete.

**Recommendation: accept.**

### IF-5 — "421 for every foreign `Host`" is not fully reachable
**Hardly noticeable: only unusual requests are affected.**

This item has two parts, which can be decided apart: **IF-5a**, the wording and the Caddy rules, and **IF-5b**, the request bodies **[Added 2026-12-24]**.

#### IF-5a — Requests that never reach the check

**Approved text**
- `architecture.md`, line 386: "In every environment `web` answers `421` to a request whose `Host` is not the host of `APP_URL`; only `/healthz` and `/readyz` are exempt."
- NR-011: "Then the answer is 421, except for `/healthz` and `/readyz`". SR-19: "A request with a foreign `Host` gets `421`."
- T-011, test: "TRACE is refused".

**Problem and evidence.** `docs/spikes/csp-proxy.md` §5 (Next.js 16.5.3): Next.js answers some requests before `proxy.ts` runs. `//x` and a request with a full URL get `308`, `TRACE` gets `500`. They have no security headers. They also hold no data, and the redirect stays on the same host. `skipTrailingSlashRedirect: true` closes a fourth case, `/x/`.

**[Added 2026-12-24] One more kind.** `/_next/data/<build id>/…` without `.json` at the end gets the `404` page without passing `proxy.ts`, with or without a matcher. The spike had tried only paths that do pass it. The answer holds no data, but has no security headers.

**Can Caddy close the rest?** Yes, for everything that comes through it. Caddy serves only its own site, but without a rule it answers a foreign `Host` with an empty `200`, not `421`. Tried with the image `caddy:2-alpine` (v2.11.9), a local certificate and a stand-in for `web`:

| Request | Site only | With the two rules below |
|---|---|---|
| Foreign `Host`: `/x`, `//x`, `TRACE`, full URL | Empty `200`; does not reach `web` | `421`; does not reach `web` |
| Unknown name in the TLS handshake | Handshake fails | Handshake fails |
| Own host, `TRACE` | Reaches `web` | `405`; does not reach `web` |
| Own host, `//x` | Reaches `web` | Reaches `web`, which answers `308` to its own host. Harmless |

Caddy cannot help where it is not used: in development, in tests, or behind the operator's own proxy. There `web` listens on the loopback address or behind that proxy. Not tried: port 80, HTTP/2 and HTTP/3.

**Proposed text**
- **architecture §8**, line 386: "In every environment `web` answers `421` to a request that reaches `proxy.ts` and whose `Host` is not the host of `APP_URL`; only `/healthz` and `/readyz` are exempt. Next.js answers some requests earlier, without data: paths with a double slash and full URLs (`308` to the same host), `TRACE` (an error), and `/_next/data/<build id>/…` without `.json` (`404`) **[the last one added 2026-12-24]**. The reference proxy refuses them for a foreign `Host`."
- **NR-011**, "Foreign host": "Then the answer is 421, except for `/healthz` and `/readyz`, and for requests that Next.js answers before `proxy.ts` (`//x`, full URLs, `TRACE`, `/_next/data/<build id>/…` without `.json`), whose answers hold no data and do not lead to another host". **SR-19**: the same exception.
- **ADR-0008**, row `proxy`: "Answers `421` to any other host and `405` to `TRACE`".
- **T-011**: "TRACE is refused" means a status of 400 or higher, and no request header comes back.
- **T-152**: two rules in the Caddyfile, `respond 421` in a catch-all site and `respond 405` for `TRACE`. Test in `tests/system/tls.test.ts`: "the proxy answers 421 to a foreign host, also for //x, a full URL and TRACE".

The part for Caddy can be left out without the new wording becoming wrong, except for its last sentence and the row of ADR-0008.

**Affected:** T-011, T-152; NR-011, SR-19.

**If rejected:** T-011 cannot meet the text "every request" and can only report the difference.

**Recommendation: accept, with the Caddy rules.**

#### IF-5b — `proxy.ts` makes Next.js collect every request body first
**[Added 2026-12-24: this whole part.] You notice nothing. Security: protects the memory of `web`.**

**Approved text**
- NR-009, "A large body": "When a request body is larger than 64 KB, or a webhook larger than 5 MB / Then the answer is 413 and reading stops at the limit".
- `threat-model.md`, T8: "Rate limits, body limits, timeouts, coalesced runs, reverse proxy". T11: "5 MB cap while reading".
- `docs/spikes/csp-proxy.md` §5, not an approved text: "T-011 should export no `matcher`", so that the check sees every path.

**Problem and evidence.** Next.js documents it: "When proxy is used, Next.js automatically clones the request body and buffers it in memory", by default up to 10 MB for each request ([proxyClientMaxBodySize][7]). In the installed version, `next/dist/server/next-server.js` (lines 1232 to 1250) waits for the end of the body after `proxy.ts` has answered, for every method except `GET` and `HEAD`. This holds for every path that `proxy.ts` sees, also for unknown paths and for a request that `proxy.ts` refuses.

So the limits that the route kit already has come too late: 10 seconds for a body, and at most 8 webhook bodies at a time (`platform/http/body.ts`, lines 12 and 14). Rate limit, `Origin` check and session check come too late as well.

Measured with a production build of the current code, an almost empty `proxy.ts`, and bodies of 5 MB that stop after 4.9 MB:

| Open requests | Path | Setting | Closed after 15 s | Highest memory of `web` (148 to 154 MB at rest) |
|---|---|---|---|---|
| 60 | Webhook | As approved: `proxy.ts` sees every path | 0 | 447 MB |
| 60 | Webhook | Webhook path left out | 60 | 265 MB |
| 60 | A path that does not exist | Webhook path left out | **0** | **445 MB** |
| 150 | A path that does not exist | Webhook path left out | 0 | 878 MB |
| 150 | A path that does not exist | Webhook path left out, limit 128 KB | 0 | 306 MB |

**Leaving out the webhook alone is therefore not enough.** The same attack works on any other address, without a session. Two changes are needed together.

A request that never finishes is ended by Node.js after 300 seconds with `408` (measured). Next.js offers no setting for this in `next start` that we found.

**Proposed rule**

| Question | Rule |
|---|---|
| Webhook | `proxy.ts` leaves out a request only if its path is exactly `/api/webhooks/github` **and** it has the header `X-Hub-Signature-256`. The 10 s and the 8 places then work again |
| `Host` check and headers of the webhook | The route kit does both, for routes with `access: "signature"`, before anything else: `421` with the code `wrong_host`, which the API contract already declares for this route, and the same security headers on every answer. Both files call the same functions of `platform/http/security-headers.ts`, so the rule exists once and holds in every environment |
| Every other path | `experimental.proxyClientMaxBodySize` is 128 KB instead of 10 MB |
| Caddy | A limit for the size of bodies, and 10 s for a whole body, the value the kit already has. This also ends unfinished requests on other paths early |

**Why 128 KB and not 64 KB?** Above the limit Next.js cuts the body and goes on without an error. With 64 KB, a body of 100,000 bytes reached the route as at most 65,536 bytes, so the kit did not notice that it was too large. It could then act on half of a request. Next.js drops whole pieces, and a piece had at most 64 KB. With 128 KB, more than 64 KB always remained, and the kit answered `payload_too_large` in all 18 tries above 64 KB.

**Does the exception open a way around the check?** 30 addresses, the exact one and variants of it, were tried with a foreign `Host` and the signature header. The table shows `POST`:

| Spelling | Result |
|---|---|
| Upper case, `%67ithub`, `%2F`, `%2567`, trailing slash, `%20`, `%0A`, `%00`, `;a`, `.json`, `.rsc`, `.segments/…` | `proxy.ts` sees it: `421` |
| `/./api/…`, `/x/../api/…`, `?x=1`, `/_next/data/<build id>/api/webhooks/github.json` | Next.js makes it the exact path. The kit sees it: `421` |
| Double slash, backslash, full URL | `308` by Next.js, as in IF-5a |
| `/_next/data/<build id>/api/webhooks/github` | `404` by Next.js, as in IF-5a |
| Headers for prefetch, `x-nextjs-data`, `x-middleware-subrequest`, `x-middleware-next`, `Next-Action`, `x-invoke-path` | `421` for all but `RSC: 1` with a prefetch header. There Next.js answers `307` to the same path |

**Why also the signature header?** With the path alone, a plain `GET`, `PUT` or `OPTIONS` to the webhook address got `405` or `204` from Next.js, without a check and without headers. With the second condition `proxy.ts` handles these. What remains is a sender that adds the signature header on purpose and uses another method than `POST`, or the header `RSC`. Next.js answers it with `400`, `405`, `204` or `307`, without data.

**Do other routes have the problem?** Yes, all of them, as the table shows. The session check does not help, because it runs later. With 128 KB the damage of one request is small, but the request stays open for up to 300 s. We propose to accept this where Caddy is not used, because there `web` listens on the loopback address or behind the operator's own proxy.

**Alternatives**
- *Only raise or lower `proxyClientMaxBodySize`:* it must stay above 5 MB for the webhook, so the memory stays open to the attack.
- *Leave out all of `/api/`:* the 10 s would then hold for every API route. But pages and unknown paths keep the problem, and unknown API paths would lose the check. More exceptions for less.
- *Only Caddy:* does nothing for an operator with another proxy.
- *Do the `Host` check without `proxy.ts`:* the nonce of ADR-0006 needs it.

**Proposed text**
- **architecture §8**, after the sentence of IF-5a: "A signed delivery to `/api/webhooks/github` does not pass `proxy.ts`, because Next.js would hold its body in memory. The route kit gives it the same `Host` check and the same headers." After "Request bodies are limited to 64 KB, except webhooks at 5 MB": "Next.js holds at most 128 KB of any other body before the checks run. The body of a webhook must arrive within 10 seconds, and at most 8 are read at a time."
- **NR-009**, "A large body": "Then the answer is 413, and never more than 128 KB of the body is kept, or 5 MB for a webhook". Behind `proxy.ts` Next.js reads the rest and throws it away, so "reading stops" is true only for the webhook.
- **NR-011**: the scenarios of §5.
- **T8**, mitigation: add "the framework holds at most 128 KB of a body". **T11**: add "10 s for a body, 8 at a time".
- **ADR-0008**, row `proxy`: "request size limit, and 10 s for a request body".

**Tasks**

| Task | Change |
|---|---|
| T-011 | The matcher with two entries, the limit of 128 KB, the check and the headers in the kit. Tests: "a signed delivery with a foreign Host gets 421 from the kit, with all security headers"; "every other spelling of the webhook address gets 421 or an answer of Next.js without data"; "a body over 64 KB gives 413 behind `proxy.ts`, also in small pieces"; "unfinished bodies on an unknown path do not raise the memory by more than their limit"; "no header is sent twice" |
| T-102 | Its route uses `access: "signature"`, so it needs no code of its own. Test on the real route and a production build: "60 deliveries that stop are closed, and a real one is answered meanwhile" |
| T-022 | Caddyfile: size limit above 5 MB for the webhook and above 64 KB for the rest, `read_body` of 10 s |
| T-152 | Test: "the proxy ends a body that stops" |

The matcher must be written as a fixed text in `proxy.ts`, because Next.js reads it at build time:

```ts
export const config = {
  matcher: [
    "/((?!api/webhooks/github$).*)",
    { source: "/api/webhooks/github", missing: [{ type: "header", key: "x-hub-signature-256" }] },
  ],
};
```

**Affected:** T-011, T-022, T-102, T-152; NR-009, NR-011, T8, T11. The notes for T-011 and T-022 in `implementation-report.md` ("Export no `matcher`", "Set `proxyClientMaxBodySize` above 5 MB") become wrong and have to be changed.

**If rejected:** anybody who reaches `web` can fill its memory with unfinished requests, at any address and without signing in. The protection of the webhook that is already built has no effect once T-011 is done.

**Recommendation: accept.**

### IF-6 — ADR-0006 does not name the theme script
**Connects planned parts.**

**Approved text**
- ADR-0006, line 53: "Stored HTML is inserted in one component only, `Prose`. ESLint forbids `dangerouslySetInnerHTML` elsewhere, except in shadcn's chart style block, which contains only our own tokens."
- `architecture.md`, line 389: "For system, a small nonced script sets it before first paint."

**Problem and evidence.** In React an inline script needs `dangerouslySetInnerHTML`, so the two texts contradict each other. The lint configuration of T-002 already allows it in `app/layout.tsx`, on `<script>` only (`eslint.config.mjs`, lines 41 and 128). `implementation-report.md`, line 72, records this as a working assumption, not as an approval.

**Proposed text**, ADR-0006: "… elsewhere, except in two places that hold only our own fixed text: shadcn's chart style block, and the nonced theme script in `app/layout.tsx`, where only `<script>` may use it."

**Affected:** ADR-0006; T-002 (built this way), T-035; NR-010, R-041. No code changes.

**If rejected:** the theme script needs another way, for example a static file. With the choice "system" the page could then flash in the wrong theme. The lint rule would have to become stricter.

**Recommendation: accept.**

### IF-7 — The reference on an error page is not in the log
**The user can notice this change.**

**Approved text**
- `architecture.md` §8: "Users see an error reference, never a stack trace." On errors: "It logs the class, a code from a fixed list or the SQLSTATE and constraint name, the HTTP status, and the stack frames. It never logs the message, the cause's message or other properties."
- `ux-spec.md`, S8: "An error reference ID shows in mono for support". R-044: "Then it shows a reference ID and no message, stack or token".

**Problem and evidence.** The reference of a failed page is Next.js's `error.digest`. Next.js: "It can be used to match the corresponding error in server-side logs." ([error][6]) The serialiser leaves it out (`platform/logging/serialiser.ts`), so the number on the page leads nowhere.

**Is logging it safe?** Mostly, with one check. In the installed version (`next/dist/server/app-render/create-error-handler.js`) the digest is `stringHash(err.message + (err.stack || ''))`; for errors while making the HTML, the component stack takes the place of the stack. `stringHash` gives a whole number of 32 bits.
- The message cannot be calculated back from the number.
- **A guess can be confirmed.** The hash has no secret. Somebody with the log and the source could try names until the number fits. In a small test with a known message pattern and stack, the right name was found among four. The number reveals something only if the message holds a private name, and only to somebody who already reads the logs.
- **The property is not always a hash.** Next.js keeps a digest that an error already has, and its own redirect errors carry text there. So only `^\d{1,10}$` may be logged.
- The same error gives the same number each time. The time of the log line tells the cases apart.

| Option | Result | Cost |
|---|---|---|
| **A. Log the digest if it is 1 to 10 digits** | The reference is found in the log | One field. The small risk above |
| B. Set a random digest on our own errors before they are thrown | No guess possible, one number per case | Every throwing place must be wrapped, and errors of libraries have none |
| C. Show the request ID instead | One number for the page and the request log | The error page runs in the browser and gets only the error. A way to pass the ID was not tried |
| D. Leave it as it is | Nothing changes | The reference has no use, and should then be removed from S8 and R-044 |

**Proposed text** (A), architecture §8: "… the HTTP status, the stack frames, and the digest of Next.js if it is a number of up to 10 digits. The digest is the reference on an error page. …" The rest stays.

**Tasks:** T-108 gets `platform/logging/serialiser.ts` and its test in its file list. T-012, which owns the file, comes before it. Tests: "a digest of digits is logged"; "a digest with other text is not"; "the reference on the page is in the log of a production build". An error that starts in the browser has no digest, so the page then shows no reference.

**Affected:** T-012, T-108, T-120 (log test over all containers); R-044, NR-014, SR-8.

**If rejected:** option D applies.

**Recommendation: accept option A.**

### IF-8 — `next.config.ts` is missing from the files of T-011
**Connects planned parts.** **[Added 2026-12-24]** Two more files are missing if IF-5b is accepted.

**Approved text:** T-011 lists "`proxy.ts`, `platform/http/security-headers.ts`, `platform/http/security-headers.test.ts`, `tests/integration/host-check.test.ts`". `tasks.md`: "A task that turns out to need another file stops and asks the coordinator".

**Problem and evidence.** `docs/spikes/csp-proxy.md` §5 and §7: T-011 needs two settings.
- `images: { unoptimized: true }`. The image optimiser asks the server again without a `Host`, and the check of T-011 refuses that. DevBoard does not need the optimiser, because avatars come from GitHub directly.
- `skipTrailingSlashRedirect: true`, so that `/x/` reaches the check.

**There is a second conflict:** T-016 also lists `next.config.ts` and is in the same parallel group, M0.4. `[P]` means "no shared files with other `[P]` tasks in the same group". Adding the file alone would break that rule.

**Proposed text:** T-011: file `next.config.ts` added, dependency T-016 added, group M0.5. No task depends on T-011, and none in M0.5 lists one of its files.

**[Added 2026-12-24]**
- **T-016 is done** (`specs/tasks.md`), so the second conflict is over in practice. The dependency and the new group only keep the plan correct.
- **A third setting** in the same file, for IF-5b: `experimental: { proxyClientMaxBodySize: … }` with 128 KB.
- **Two more files**, for IF-5b: `app/api/_route/define-route.ts` and `app/api/_route/define-route.test.ts`, for the `Host` check and the headers of the webhook. They belong to T-014, which is done. Dependency T-014 added. T-028 comes later and replaces only the guard files.
- **If IF-5b is rejected,** T-011 needs only `next.config.ts` with the first two settings, and these additions fall away.

**Affected:** T-011, T-016, T-014 **[Added 2026-12-24]**; NR-011. The user sees nothing.

**If rejected:** T-011 cannot be finished as the spike describes, and cannot build IF-5b, or the coordinator has to allow the file case by case.

**Recommendation: accept.**

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | no | FR-2, FR-7, FR-30 and NFR-6 are kept as they are |
| UX / design system | yes, small | One new message on S1, S5 and S6 (IF-1). S8 gets a useful reference (IF-7) |
| Architecture / ADRs | yes | ADR-0002 (IF-1), ADR-0006 (IF-6), ADR-0008 (IF-5a, IF-5b), architecture §8 (IF-5a, IF-5b, IF-7) |
| Requirements / specs | yes | R-003 (IF-1), R-042 producer (IF-3), NR-011 (IF-5a, IF-5b), NR-009 (IF-5b). Tasks: T-011, T-022, T-042, T-047, T-053, T-054, T-058, T-060, T-102, T-108, T-136, T-152 and the stub table. No new R-ID. The API stays as it is |
| Data / migrations | no | `github_connection` already has `permissions` and `status` |
| Security / privacy | yes | Threat model T19 and SR-7 (IF-1), SR-19 (IF-5a), T8 and T11 (IF-5b), a small remaining risk with the digest (IF-7) |
| Standards | no | None |

## 4. Route
Re-enter the workflow at: **architecture**
Reason: ADR-0002, ADR-0006, ADR-0008, architecture §8 and the threat model are approved architecture texts. IF-2, IF-3, IF-4 and IF-8 alone would need only the specification.

Work that can go on meanwhile: all of M0 except T-011 (IF-5, IF-8). T-042 can start, but should not be finished before the decision on IF-1.

## 5. Acceptance criteria
```gherkin
# IF-1, R-003
Scenario: The App was given write access
  Given a connected instance and an installation whose `permissions` hold `contents: write`
  When `installation-reconcile` runs
  Then the connection has the status `excess_permissions`, and nothing is listed, imported or deleted
  And no token is given out, no sync is queued, and no app counts a failure
  And S1, S5 and S6 show a connection error with a link to the App settings, and all data stays readable

Scenario: The permissions are read-only again
  Given the status `excess_permissions`
  When a run finds exactly the four read permissions
  Then the status is `connected`, and the next tick queues the apps that are due

Scenario: The permission check fails
  Given a connected instance
  When GitHub answers the check with an error, or without readable permissions
  Then the status stays, and the next run checks again

Scenario: A change waits for the owner
  Given the App asks for write access and the owner has not accepted it on GitHub
  Then the installation still shows the four read permissions, and sync goes on

# IF-2, R-012
Scenario: The file reaches the overview
  Given a repository whose `.devboard.yml` sets `status: maintained`
  When a sync is stored
  Then the status of the app is Maintained, and after the file is removed the next stored sync brings the derived status back

# IF-3, R-042
Scenario: The end of an import
  When the last item of an import run ends, and another item ends at the same moment
  Then exactly one `import_completed` event is stored, and a refresh stores none

# IF-5, NR-011
Scenario: A foreign host at the reference proxy
  When a request with a foreign `Host` asks for `/x`, `//x`, a full URL, or uses `TRACE`
  Then the proxy answers 421 and `web` receives nothing

# IF-5b, NR-011 and NR-009 [Added 2026-12-24]
Scenario: A delivery for another host
  Given a production build without the reference proxy
  When a signed delivery to `/api/webhooks/github` has a foreign `Host`
  Then the answer is 421 with the code `wrong_host` and every security header, and the body is not read

Scenario Outline: The exception fits one address only
  When a request with a foreign `Host` asks for <address>
  Then no handler runs, and the answer is 421, or one that Next.js gives without data
  Examples:
    | address                                            |
    | /API/webhooks/github                               |
    | /api/webhooks/github/                              |
    | /api/webhooks/%67ithub                             |
    | //api/webhooks/github                              |
    | /_next/data/<build id>/api/webhooks/github.json    |

Scenario: Deliveries that stop
  Given 60 deliveries that stop before their body is complete
  When a real delivery arrives
  Then the real one is answered at once, and all 60 are closed soon after 10 seconds

Scenario: Unfinished requests elsewhere
  When requests with unfinished bodies of 5 MB are sent to any other address
  Then `web` keeps at most 128 KB of each body
  And the reference proxy ends them after 10 seconds

Scenario: A large body behind proxy.ts
  When a body of 64 KB and one byte, or of 3 MB, is sent to an API route
  Then the answer is 413, and no handler sees a part of the body

# IF-7, R-044
Scenario: The reference is in the log
  Given a page that fails on the server in a production build
  Then the reference on the page is a number, and exactly this number is in the log of `web`, without the message of the error
```

IF-4, IF-6 and IF-8 are proved by `pnpm check` and `tools/stubs/check.test.ts`.

## 6. Tasks (draft)
After the decision, for the accepted items only. Two new tasks were needed: T-160 and T-168.
- [x] Edit the approved texts named in §2, through the architecture and specification stages
- [ ] IF-4: change `specs/tasks.md` and `tools/stubs/check.test.ts` in one commit (T-168)
- [x] IF-8: before T-011 starts
- [x] IF-5a, and the 10 seconds of IF-5b: change the Caddyfile, which allowed 60 seconds before (T-160, 08649fd)
- [x] **[Added 2026-12-24]** IF-5b: correct the notes for T-011 and T-022 in `docs/reports/implementation-report.md`
- [x] IF-1: before T-042 is finished; the live steps go into the checklist of T-136
- [x] Check dependencies, shared files and the wiring table of `tasks.md` again. It says that a script did this, but we did not find that script in the repository

## 7. Risks & rollback
- **IF-1, sync stops without a real danger.** An App with one extra read permission stops too. This follows R-003; the message says what to do. See Q-2.
- **IF-1, trust in documentation.** No live App was asked. T-136 has to confirm it before the first release. Until then the fake GitHub stands in.
- **IF-5:** a wrong catch-all rule could lock the owner out of the site. The Compose test of T-152 also requests the right host.
- **IF-5b [Added 2026-12-24]:** `proxyClientMaxBodySize` is marked experimental by Next.js, so an update can rename or change it. The size test and the memory test would then fail. A later Next.js could also read the matcher in another way; the test of the spellings covers that.
- **IF-5b [Added 2026-12-24]:** a later route that needs a body over 64 KB gets it cut at 128 KB. The kit refuses it, so nothing is processed by halves.
- **IF-7:** a later Next.js could build the digest in another way. The pattern check then leaves it out, and the test on the production build fails.
- **Rollback:** each item can be reverted alone. None changes the database.

### Open questions
| ID | Question | Working assumption |
|---|---|---|
| Q-1 | Is the message of IF-1 right? No approved text exists for this state | The wording in §2 |
| Q-2 | Should an extra **read** permission stop the sync, or only write access? R-003 says "more", SR-7 says "read-only" | It stops, as R-003 says |
| Q-3 | Should DevBoard warn while a wider permission waits for acceptance? | No |
| Q-4 | Does lowering a permission on GitHub take effect at once? The pages we read describe added permissions only | Yes. T-136 checks it. If not, sync stays stopped until the owner accepts |
| Q-5 | Where does the "App settings" link lead? Permissions are changed in the App's registration, not on the page of the installation. The API has only `installUrl` and `manageUrl`, without a description | T-059 makes sure that the link in this state leads to the registration |
| Q-6 | What happens if the App has **fewer** than the four permissions? A token cannot be granted what the App lacks, so the request should fail. No approved text covers the message | Not part of this proposal |

### Not verified
- How GitHub behaves with a real App: the permissions in the answers, a waiting change, the webhook. This rests on documentation.
- That a leaked App key cannot raise the App's permissions by itself. We found no such request on GitHub's page for Apps, but did not search the whole API.
- **[Added 2026-12-24]** The Caddy limits of IF-5b. Docker did not start a container during this work, so the size limit and `read_body` were not tried.
- **[Added 2026-12-24]** IF-5b with the development server, with the standalone output and with the finished image. The measurements used `next build` and `next start`, with a trial webhook route.
- Caddy with a public certificate, on port 80, and with HTTP/2 or HTTP/3; Caddy in front of the real `web`.

### Sources
Read on 2026-12-24.

[1]: https://docs.github.com/en/rest/apps/apps
[2]: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
[3]: https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration
[4]: https://docs.github.com/en/apps/using-github-apps/approving-updated-permissions-for-a-github-app
[5]: https://docs.github.com/en/webhooks/webhook-events-and-payloads#installation
[6]: https://nextjs.org/docs/app/api-reference/file-conventions/error
[7]: https://nextjs.org/docs/app/api-reference/config/next-config-js/proxyClientMaxBodySize

- GitHub: [REST endpoints for Apps][1], [installation tokens][2], [changing an App][3], [approving permissions][4], [webhook events][5]
- Next.js: [error files][6], [proxyClientMaxBodySize][7] (read in the documentation that comes with the installed package); source of the installed version 16.5.3
- Repository: `docs/spikes/csp-proxy.md`, `tools/stubs/`, `tools/fake-github/`, `platform/logging/`, `eslint.config.mjs`

## 8. Decision
| Approver | Item | Recommendation | Decision | Date |
|---|---|---|---|---|
| User | **IF-1:** check the permissions of the installation | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-2:** T-053 applies the settings of `.devboard.yml` | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-3:** T-054 records `import_completed` | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-4:** eight stubs in the table | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-5a:** wording of the `Host` check, and two rules in Caddy | Accept both parts | **Accepted, both parts.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-5b [Added 2026-12-24]:** webhook past `proxy.ts`, and 128 KB for all other bodies | Accept | **Accepted, with the correction: the proxy currently allows 60 s for uploads, so its setting changes to the 10 s of this text.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-6:** theme script named in ADR-0006 | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-7:** log the digest (option A) | Accept option A | **Accepted, option A.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| User | **IF-8:** `next.config.ts` for T-011, after T-016; **[Added 2026-12-24]** with IF-5b also `define-route.ts` and its test | Accept | **Accepted.** Source: question dialog, answer "Accept all" | 2026-12-29 |
| Orchestrator | **No approval recorded.** No approval command was run | None | None | None |
