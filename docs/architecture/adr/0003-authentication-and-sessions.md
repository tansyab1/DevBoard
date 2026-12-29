# ADR-0003: Authentication and sessions

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: B-1 to B-4, E-6 (`openspec/changes/document-gaps-m0`). Later on the same day, also accepted by the user: "Sign out everywhere" (question dialog, 2026-12-29; `openspec/changes/outage-and-lifecycle-rules`, decided part) and the account picker (answer "yes to both"; `openspec/changes/decisions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The DevBoard maintainer can revise it |

## Context
Only one configured GitHub account may enter (FR-1). A refused account must not get a session. Sign-out must invalidate the session on the server (FR-28, NFR-6). GitHub sign-in is OAuth 2.0 with PKCE; it does not issue an ID token, so identity comes from `GET /user`.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| **A. `oauth4webapi` for the protocol, opaque sessions in PostgreSQL** | Certified OAuth/OIDC client library, no dependencies. We store no OAuth token. Small surface | We own about one file of session code |
| B. Better Auth 1.7 | Full framework with database sessions | Built around user and account tables that hold provider tokens. Adds sign-up and account endpoints that this product must then switch off |
| C. Auth.js | Common with Next.js | Same model as B. Refusing non-owners relies on callbacks |
| D. `arctic` | Has a GitHub helper | npm marks the package as no longer supported |
| E. Stateless encrypted cookie | No table | Cannot be invalidated on the server. Fails FR-28 |

## Decision
We will use option A.

**Sign-in**
1. `GET /auth/github/start` creates `state` and a PKCE verifier, stores them in a 10-minute `HttpOnly` cookie, and redirects to GitHub with `code_challenge_method=S256`. Only the button "Sign in with another account" on `/access-denied` also makes it send `prompt=select_account`, so that GitHub shows its account picker. The ordinary sign-in does not.
2. `GET /auth/github/callback` checks `state`, exchanges the code, calls `GET /user`, then revokes the user token with `DELETE /applications/{client_id}/token`. A failed revoke is logged and does not stop sign-in; the token is already out of memory and expires within 8 hours.
3. The numeric `id` must equal `OWNER_GITHUB_ID`. A login name is not used, because names can be changed and claimed by someone else.
4. For any other account, no session row is written. A 60-second `HttpOnly` cookie carries the refused login and avatar URL to `/access-denied`. GitHub may refuse the account first, because the App is private; then this page is never reached, which is also safe. The automated FR-1 test of the page uses the fake GitHub, and a manual check with a second account records what GitHub does (ADR-0002).

**Session**
- The token is 32 bytes from `crypto.randomBytes`. Only its SHA-256 hash is stored in `sessions`.
- The cookie is `__Host-devboard_session`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`. `Max-Age` is the absolute limit, 30 days. The server alone enforces the idle limit.
- Idle limit 7 days, absolute limit 30 days (assumption A-AR2). The last use is saved at most once an hour, so a session can end up to 1 hour early, never late.
- Each sign-in creates a new token and deletes the previous session of that browser. Sign-out deletes the row. "Sign out everywhere" deletes all rows of `sessions` in one transaction, so every browser is refused at its next request. A notice cookie (`HttpOnly`, 60 seconds) lets the sign-in page confirm it.
- A sign-in by another account than the stored owner first deletes all sessions, in the same transaction. Otherwise the sessions of a previous owner would count again once `OWNER_GITHUB_ID` has changed.
- When `APP_URL` is `http`, which only `DEVBOARD_ENV` `development` and `test` allow, the cookie is named `devboard_session`, without the `__Host-` prefix and `Secure`. Production refuses to start unless `APP_URL` is `https` (`architecture.md` §8).

**Authorisation**
- There is one role, the owner. Every page and route handler calls `requireOwner()` from `features/auth/application`. `proxy.ts` only sets headers and redirects early; it is never the check that protects data. If the database cannot be read, the check fails with `500`, not `401`.
- A test lists every route and fails if one is neither protected nor on the public list: `/sign-in`, `/access-denied`, `/auth/github/start`, `/auth/github/callback`, `/api/webhooks/github`, `/api/v1/instance/deletion/{deletionId}` (read only, ADR-0007), `/healthz`, `/readyz`.

**CSRF**
- State-changing requests must have `Sec-Fetch-Site: same-origin`. If the header is missing, `Origin` must equal the origin of `APP_URL`. If both are missing, the request is refused.
- Requests with a body must be `application/json` on routes that take a body. Other routes never read one. `SameSite=Lax` is a second layer. No `GET` changes data, except the sign-in callback, which `state` protects.

## Consequences
- Positive: no OAuth token at rest. A database dump does not give usable sessions. Sign-out takes effect at once.
- Negative / trade-offs:
  - Session code needs careful tests, because no framework covers it.
  - If the owner loses the GitHub account, access is restored only by changing `OWNER_GITHUB_ID` on the host.
- Follow-ups: tests for rotation, expiry, sign-out, a refused account, a wrong `state` and a cross-site request (SR-1 to SR-4 in `threat-model.md`).

## Sources
- GitHub web flow and PKCE: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
- Token revocation: https://docs.github.com/en/rest/apps/oauth-applications
- `oauth4webapi` certification: https://github.com/panva/oauth4webapi
- Fetch Metadata with an Origin fallback: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
- Next.js Proxy is not an authorisation layer: https://nextjs.org/docs/app/api-reference/file-conventions/proxy
