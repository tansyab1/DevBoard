# ADR-0002: GitHub App integration and credential handling

| Field | Value |
|---|---|
| Status | Proposed. Takes effect when the `architecture_approved` gate passes |
| Date | 2026-12-23 |
| Amended | 2026-12-29, accepted by the user: IF-1, A-22 (`openspec/changes/implementation-findings-m0`, `openspec/changes/document-gaps-m0`). Later on the same day, also accepted by the user (question dialog, 2026-12-29): a token with wrong permissions, and the token during a pause (`openspec/changes/decisions-2026-12-29`). Then accepted with the answer "ok": P (`openspec/changes/open-questions-2026-12-29`) |
| Deciders | Architecture stage (BMAD architect role, autopilot). The user confirmed the personal-account limit on 2026-12-23. The DevBoard maintainer can revise the rest |

## Context
FR-2 needs read-only access with per-repository choice. NFR-6 needs GitHub tokens and the App private key kept server-side and encrypted at rest. The PRD leaves "GitHub App or OAuth App" for this stage to confirm.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| **A. GitHub App, installation tokens** | Fine-grained read permissions. The owner picks repositories on GitHub. Tokens last one hour. Rate limit grows with repository count. Webhooks included | The self-hoster registers an App once |
| B. OAuth App | Simple registration | Scopes are coarse: reading private repositories needs `repo`, which also grants write. Fails FR-2 |
| C. Fine-grained personal access token | No registration | Long-lived secret pasted by hand. No webhooks. Shares the owner's personal rate limit |

**Where the private key lives**

| Option | Pros | Cons |
|---|---|---|
| **A. Sealed file, worker only** | A leaked file, backup or web process is not enough to act as the App | One extra setup command |
| B. Plain environment variable in both processes | Simplest | The internet-facing process holds the strongest secret. Not encrypted at rest, so it fails NFR-6 |
| C. Encrypted in the database | Could be set from the UI | Needs an unauthenticated first-run endpoint. Puts a credential in every database dump |

## Decision
We will use a **private GitHub App** (`public: false`) owned by the instance owner.

**Permissions.** Repository permissions Metadata, Contents, Issues and Pull requests, all `read`. No organisation or account permissions. FR-18's star history needs only Metadata: GitHub lists `GET /repos/{owner}/{repo}/stargazers/history` under Metadata, read, for installation tokens. The stargazer list, which FR-18 used before, is different. GitHub announced that it will be limited to admins and collaborators from July 2026 (effective date not confirmed), and its permission page lists it under Contents, **write**. DevBoard does not call it and does not ask for write access (ADR-0005).

**Events.** `repository`, `push`, `release`, `issues`, `issue_comment`, `pull_request`, `pull_request_review`. GitHub sends `installation`, `installation_repositories` and `github_app_authorization` to every App without a subscription.

**One installation.** A private App can only be installed on the account that owns it, so the MVP supports one installation and personal-account repositories only. The worker finds it with `GET /app/installations` and accepts it only if `account.id` equals `OWNER_GITHUB_ID`. The `installation_id` that GitHub adds to the setup URL is ignored, because GitHub documents that it can be spoofed.

**Credentials.**

| Credential | Held by | At rest | Lifetime |
|---|---|---|---|
| App private key | `worker` only | `github-app.key.sealed`: AES-256-GCM through Node's `crypto`, random 96-bit nonce, purpose label as additional data. The key is `APP_ENCRYPTION_KEY` (32 random bytes) from the environment or a secret file. The 32 bytes are used as they are. The file starts with `devboard-seal.v1.A256GCM.`. The private key must be an RSA key of 2048 bits or more | Until rotated |
| App JWT | `worker` memory | Never stored | At most 10 minutes |
| Installation token | `worker` memory | Never stored | 1 hour, set by GitHub |
| User access token | `web` memory, during the sign-in callback | Never stored. Revoked right after `GET /user` | Seconds |
| Client secret, webhook secret | `web` only | Environment or secret file | Until rotated |

- `pnpm github:seal-key` turns the downloaded PEM into the sealed file. In production (`DEVBOARD_ENV=production`, `architecture.md` §8) the worker refuses to start with an unsealed key.
- `web` never calls the GitHub API as the App. It queues a job and reads the result from the database.
- Each installation token is requested with the four read permissions explicitly. If the response shows any `write` permission, the worker discards the token, stops syncing and shows a connection error. This only guards against an answer that breaks GitHub's contract, because the answer lists the permissions of the token, not of the App. The sync that got such a token stores none of what it read, and does not count as a failure of its app. Only the error code `connection_error` is kept, so that S1, S5 and S6 show the connection error of the last sync. The connection gets no new status.
- **The real check** reads `permissions` of the installation in every `installation-reconcile`, before it lists repositories. Anything but the four read permissions sets the connection to `excess_permissions`: no token is given out and no sync is queued until a later run finds the permissions correct. A failed check changes nothing. This needs no extra request, because the job reads the installation anyway. The job also runs while the circuit breaker of ADR-0005 is open; otherwise such a pause could never end, because no token is given out for its test. Stopping does not protect a leaked key while the access exists; only the owner can remove the access, on GitHub.
- Tokens are treated as opaque strings. GitHub is rolling out a longer `ghs_` format, so nothing checks their length.
- Registration uses GitHub's manifest flow through a local script, `pnpm github:register`, or the manual steps in the README. No running instance exposes a setup endpoint.

## Consequences
- Positive:
  - The database never contains a GitHub credential, so a dump cannot leak one.
  - Taking over the web process does not give the App private key.
  - Sign-in does not depend on refresh tokens, so GitHub's change on 2027-01-05 (new Apps get expiring user tokens only) has no effect.
- Negative / trade-offs:
  - Repositories owned by an organisation are not supported in the MVP, because the App belongs to the personal account. The user confirmed this limit on 2026-12-23 (A-AR1 in `architecture.md` §10). Onboarding and the README state it.
  - GitHub limits who can authorise a private App. Its wording is clear for organisations and unclear for personal accounts, so GitHub may refuse another account before DevBoard sees it. FR-1 is safe either way (ADR-0003).
  - Someone who has both the sealed file and `APP_ENCRYPTION_KEY` has the private key. Storing them apart is a deployment check.
- Follow-ups:
  - Before the first release, try to sign in with a second GitHub account and note in the QA report whether GitHub or DevBoard refuses it.
  - The README documents registration, sealing and key rotation: create a new key on GitHub, seal it, restart the worker, delete the old key.
  - "Delete all data" revokes the current installation token, or only drops it while GitHub has asked for a pause, and tells the owner to uninstall the App (ADR-0007).

## Sources
- App visibility: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/making-a-github-app-public-or-private
- Setup URL warning: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url
- Permissions per endpoint: https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
- Events: https://docs.github.com/en/webhooks/webhook-events-and-payloads
- Installation tokens: https://docs.github.com/en/rest/apps/apps
- User tokens: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
- Manifest flow: https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
- Key storage advice: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app
