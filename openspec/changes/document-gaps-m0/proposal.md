# Change Proposal — document-gaps-m0

| Field | Value |
|---|---|
| Author | architect subagent |
| Date | 2026-12-24 |
| Type | tech change (approved documents catch up with the build) and four choices |
| Status | **Proposed.** Everything awaits the user's decision. No approved document has been edited |

Checked against `build/devboard` at `5cc8864`. Line numbers refer to that commit.

> **[Added 2026-12-24, second addition]** §9 is new. It adds three decisions: rows B (7 details as they are built), rows E (6 technical rules for later tasks) and DG-5 (wide tables on a phone). It also solves C-1. Group A and DG-1 to DG-4 are unchanged, so an answer to them stays valid.

## Summary for the user
While M0 was built, the approved documents were silent, unclear or contradictory in 19 places (`docs/reports/implementation-report.md` §7). The tasks T-025 (database tables) and T-145 (menus and toasts) found some more. **You need to make five decisions: one for the whole of group A, and four small choices.**

| Decision | Question | We recommend |
|---|---|---|
| **Group A** | May the documents describe 25 details as they are built? Nothing in the app changes | Accept in one go. You can take out single rows |
| **DG-1** | Should dates always look like "23 Dec 2026", or follow the language of each browser? | Always "23 Dec 2026" |
| **DG-2** | When a sync fails, is "GitHub returned an error" enough, or do you want the number, as in "GitHub returned 502"? | Enough without the number |
| **DG-3** | Should the app show progress for the syncs it starts by itself, or only for those you start? | Only for those you start |
| **DG-4** | Should an attack over IPv6 be kept from blocking your sign-in over IPv4? | Yes. A small change of code |

**Nothing here stops the work today.** One open point will stop a later task: the place where DevBoard remembers up to where it has read issues and pull requests (group C, C-1). Its design is being written in T-026, so there is nothing to decide yet.

## 1. Why
A document that says something else than the app misleads whoever tests or changes the app next. The gaps were collected during the build instead of being settled in passing.

**Other proposals.** IF-1 to IF-8 of `implementation-findings-m0` and RF-1 to RF-4 of `outage-and-lifecycle-rules` are not repeated here. Two touch this one:
- The time limit for request bodies (10 s) and the 8 places for webhooks are also in no approved document. They are part of IF-5b. If that is rejected, they still need a line in architecture §8.
- The event for a purge or deletion whose result is unknown waits for RF-4 (A-19).

**Two gaps of the report have changed since it was written.** The health checks now have a counter of their own (gap 8), and `NODE_TLS_REJECT_UNAUTHORIZED=0` is now refused (gap 13). The rows below describe the present code.

## 2. What changes

### Group A — Describe what is built
**One decision for all rows.** The code stays as it is. "Values" are the ones already in the code, chosen by the implementers; none is new here.

- **If a row is rejected:** the document stays silent or wrong there, and somebody has to say what the code should do instead.
- **Recommendation for all rows: accept.**

#### Design documents

| # (gap) | Approved text | Built today | Proposed text | For you |
|---|---|---|---|---|
| **A-1** (1) | design-system §7, Button: "xs (24 px …), sm (32), default (36), lg (44, mobile primary), icon / icon-sm". accessibility.md §2 asks for icon buttons of 24 and 44 px | Also `icon-xs` and `icon-lg` (`button.tsx`, lines 40 and 43) | "… icon-xs (24) / icon-sm (32) / icon (36) / icon-lg (44)" | Nothing new |
| **A-2** (2) | §4 names the layer of the scrim, not its colour | `foreground` in the light theme and `background` in the dark one, at 60% (`dialog.tsx`, line 42) | That sentence, in §4 | The page behind a dialog gets darker |
| **A-3** (3) | §5: "Skeletons use a slow 1.5 s opacity pulse". No token | The literal value `1.5s` (`skeleton.tsx`, line 7) | "The 1.5 s is a fixed value of Skeleton, the one exception to the duration tokens" | Nothing new |
| **A-4** (3) | §7, Progress: "indeterminate (import start)" and "`milestone`", without a look | Unknown progress is a pulsing third in the middle; a complete milestone is green (`progress.tsx`, lines 25 and 21) | Those two sentences | The bar does not pretend to know a value |
| **A-5** (3) | §7, Button: hover, disabled and padding have no values | Hover 90% or 80% of the colour, or `accent`; disabled 50%; padding 12, 14, 16 and 24 px (`button.tsx`, lines 15 to 39) | Those values | Nothing new |
| **A-6** (4) | §7, ToggleGroup: "off, on"; no word on an empty choice | A single choice cannot be emptied (`toggle-group.tsx`, line 42). "On" has a bar at the bottom, as wide as the token for selection bars, 2 px (`toggle.tsx`, line 16) | Those two sentences | A second click does not clear your choice |
| **A-7** (4) | §7: RadioGroup, Switch and ToggleGroup have no invalid state | A red border with `aria-invalid` (`radio-group.tsx`, line 36; `switch.tsx`, line 22; `toggle-group.tsx`, line 50) | "invalid" in the list of states | A wrong field is marked everywhere in the same way |
| **A-8** (5) | ux-spec §6: "`AvatarFallback` of 1–2 initials" | One initial below 32 px, because two wide letters do not fit (`avatar.tsx`, lines 19 and 125) | "one initial at 20 and 24 px, up to two from 32 px" | Only when a picture is missing |
| **A-9** (T-145) | §7, Sonner: four kinds of toast, no icons. §6: "one icon per meaning, never reused for another meaning" | `circle-check` success, `info`, `octagon-x` error, `loader-circle` loading (`sonner.tsx`, lines 60 to 63) | Those icons, and: "`circle-check` also stands for Fresh. The text beside it tells them apart" | Nothing new |
| **A-10** (T-145) | §4: scrims are on the overlay layer, below dialogs | The scrim of a dialog over a dialog is on the layer of dialogs (`dialog.tsx`, line 44) | "A second dialog puts its scrim over the first one" | The first dialog gets darker too, and cannot be clicked |
| **A-11** (T-145) | §7, DropdownMenu: no word on the page behind it | The page stays usable, except when the menu is inside a dialog (`dropdown-menu.tsx`, line 16) | That sentence | Nothing new |
| **A-12** (T-145) | ux-spec, S7: "fuzzy over name/slug/topics" | The search also ignores accents (`command.tsx`, lines 17 to 19) | "… without regard to case and accents" | "cafe" finds "Café" |
| **A-13** (T-145) | accessibility.md: "Alt+T … focuses the toast list" | Not while a dialog is open, because the dialog keeps the focus | "… except while a modal dialog is open" | Close the dialog first. The toast can still be clicked |

#### Texts and dates

| # (gap) | Approved text | Built today | Proposed text | For you |
|---|---|---|---|---|
| **A-14** (10) | No text for a date in the future, which happens when two clocks differ | "just now" (`lib/datetime/age.ts`, lines 19 and 36) | "A date in the future shows as 'just now'" | You never see "in 2 min" for something past |
| **A-15** (11) | No long text below one minute | "0 minutes" (`age.test.ts`, line 66) | "Below one minute the long form is '0 minutes'" | The wording can still change in the review of the texts before the release |

#### Architecture, API and requirements

| # (gap) | Approved text | Built today | Proposed text | For you |
|---|---|---|---|---|
| **A-16** (8) | API contract: `/healthz` and `/readyz` have no `429`. architecture §8 has no limit for them, nor for `/github/setup` | Health checks: 300 a minute, with a counter of their own. `/github/setup` counts as a read (`rate-limit.ts`, lines 54, 65 and 79) | Two rows in the limits table, and `429` for both routes in the contract | Nothing new |
| **A-17** (9) | API contract: the codes `unavailable` and `deletion_id_expired` have no fixed status | 503 and 422 (`problem.ts`, lines 30 and 25) | Those numbers, in the description of the codes | Nothing new |
| **A-18** (12) | architecture §8, "Database pool": "5 s statement timeout in `web`". Nothing for `/readyz`, for the log level of health checks, or for a silent database | `/readyz` gives up after 2 s. Successful checks are logged at `debug`. A connection has 5 s to open, a transaction 10 s, and a loan from the pool ends after 35 s (`app/readyz/route.ts`, lines 6 and 23; `platform/db/index.ts`, lines 15 to 19) | Those values | With a hanging database, a page can wait up to 35 s. "Delete all data" has rules of its own (RF-4) |
| **A-19** (15) | NR-023 lists eight events, but no names or reasons. A body over 5 MB has no event of its own | Fixed lists of names and reasons. A body that is too large is a `webhook_refusal` with the reason `too_large` (`security-events.ts`) | "Names and reasons are the lists in `security-events.ts`. A delivery that is too large counts as a webhook refusal" | Nothing new |
| **A-20** (13) | NR-012: no size limit for answers, no number of redirects, nothing about names that lead to private addresses | 10 MiB; at most 5 redirects, only for `GET` and `HEAD` (`outbound.ts`, lines 10, 13 and 15). Private addresses are not checked | Those values, and: "The hosts are a fixed list. A name of the list that leads to a private address is not noticed, but the server there has no valid certificate" | A file over 10 MiB is refused |
| **A-21** (13) | T12: "TLS verification always on". The variable that switches it off for the whole process is not named | The shared configuration refuses `NODE_TLS_REJECT_UNAUTHORIZED=0`, so no process starts with it (`platform/config/index.ts`, line 77). For `worker` only the check itself is tested, because its entry file is still empty | That sentence, in SR-12 | An operator with an own certificate authority uses `NODE_EXTRA_CA_CERTS` |
| **A-22** (16) | ADR-0002: "AES-256-GCM …, random 96-bit nonce, purpose label as additional data. The key is `APP_ENCRYPTION_KEY` (32 random bytes)" | The file starts with `devboard-seal.v1.A256GCM.`. The 32 bytes are used as they are. RSA keys need 2048 bits or more (`seal.ts`, line 5; `app-key.ts`, line 11) | Those three sentences | **Fixed from the first real key on:** a later change makes existing sealed files unreadable |
| **A-23** (17) | architecture §8: `APP_URL` is needed by `web` and `worker` | Sealing the key also stops without `APP_URL`, because both setup scripts share one configuration (`platform/config/index.ts`, line 33) | "The setup scripts need `APP_URL` as well" | Fill in `.env` before you seal the key |
| **A-24** (18) | constitution §3: "100% of lines and branches" for critical code | A comment that takes code out of the measurement makes the check fail (`tools/coverage/critical.mjs`, line 19) | That sentence | Nothing new |
| **A-25** (T-025, 1, 2, 4 and 6) | architecture §6, table `apps`: "counts". ADR-0007: "drizzle-kit generates each 'up' SQL file" | See the list below | See the list below | Nothing new |

**A-25 in detail**, database (`platform/db/schema/core.ts`):
- **More columns in `apps`:** `is_archived`, `homepage_url`, `contributors` and `commits` (lines 148 to 159). R-011, R-017 and R-024 need them. Counts are empty until they are read. Proposed: name them in §6.
- **`sync_run_items.app_id` is never empty** (line 263), because the items are deleted with their app. The contract allows an empty `appId` "while a repository of an import has no app yet". An import creates its apps when it starts (`plan.md` §4.2), so that does not happen. Proposed: "never empty" in §6. The contract may stay, as it only allows more.
- **`webhook_deliveries.outcome` and `http_validators.resource`** accept only short names of small letters (lines 220 and 354), so no address or sentence fits. Proposed: that sentence, and "the code that writes them keeps the list".
- **The snapshots of drizzle-kit are not in the repository.** They are what drizzle-kit compares with when it writes the next file. Migration `0002_core` was drafted by drizzle-kit and finished by hand, and a test compares the result with the Drizzle tables. Proposed for ADR-0007: "drizzle-kit drafts the tables. The SQL file is what counts, and a test compares it with the Drizzle schema. Snapshots are not kept." The comment in `drizzle.config.ts`, line 4, then needs the same correction.

### Group B — Four choices

### DG-1 — How absolute dates look (gap 6)
**Question: should every browser show "23 Dec 2026, 13:02", or should the form follow the language of the browser?**

| | |
|---|---|
| Approved text | PRD, NFR-11: "in the browser's locale and time zone". The same in `architecture.md`, line 388, and `ux-spec.md`, line 459. But every example is written "22 Dec 2026, 14:05 GMT+7" |
| Built today | Always British English, `en-GB` (`i18n/config.ts`, line 8). The time zone is that of the browser (`i18n/intl-provider.tsx`, line 8) |
| Proposed text | "in British English (`en-GB`), in the browser's time zone", in all three places |
| What changes for you | Nothing against today. A German browser shows "23 Dec 2026", not "23. Dez. 2026" |
| If rejected | T-016 and T-017 are changed. Dates in the language of the browser then stand inside English sentences, and the examples in the requirements hold for one language only |

**Recommendation: accept.** The app is in English only in v1 (NFR-11). When a second language is added, the dates follow it.

### DG-2 — The number in "GitHub returned 502" (gap 7)
**Question: is "GitHub returned an error" enough?**

| | |
|---|---|
| Approved text | `ux-spec.md`, line 355: "Last sync failed: GitHub returned 502. [Retry]" |
| Built today | "GitHub returned an error" (`messages/en.json`, line 93). The API and the database hold a code such as `github_error`, not the number |
| Proposed text | "Last sync failed: GitHub returned an error. [Retry]" |
| What changes for you | You do not see whether it was 500, 502 or 504. In each case the answer is the same: wait or retry. Lost access keeps its own text, "GitHub returned 404: repository access revoked" |
| If rejected | One more field in the API contract, one more column in two tables, and changes in T-053, T-078 and T-101. The new column must accept only numbers |

**Recommendation: accept.**

### DG-3 — Progress of syncs that nobody started by hand (T-025, 3)
**Question: should the app show progress only for a sync that you start, or also for the automatic ones?**

| | |
|---|---|
| Approved text | API contract: `activeRun.kind` is `import`, `refresh_all` or `refresh_app` (lines 2040 and 2128). `architecture.md` §6: a run has "Trigger, scope", without values |
| Built today | Trigger `scheduled`, `manual`, `webhook` or `import`; scope `all` or `app` (`core.ts`, lines 228 and 229). No API uses them yet. A run that the timer or a webhook started has no name in the contract |
| Proposed text | architecture §6: the values above. And: "The API shows only runs that the owner started: `import` is `import`, `manual` with `all` is `refresh_all`, `manual` with `app` is `refresh_app`. Runs with the trigger `scheduled` or `webhook` are never the active run" |
| What changes for you | No progress for automatic syncs. You see them by the age of the data, which gets small again. With 50 apps and the default interval one starts about every 14 seconds, so a display would come and go all the time. Whether a single app says "Syncing…" is not touched by this |
| If rejected | The contract gets two more kinds, and the design has to say how they look. T-054, T-100 and T-101 change |

**Recommendation: accept.** Needed before T-100. T-054 should know it too.

### DG-4 — A flood over IPv6 can block sign-in for everybody new (gap 14)
**Question: should the counters for IPv4 and IPv6 be kept apart?**

| | |
|---|---|
| Approved text | `architecture.md`, line 391: limits "per client IP address". NR-009 says nothing about unknown addresses, IPv6 networks or a full memory |
| Built today | Clients without a trusted address share one counter. An IPv6 network of the size `/64` counts as one client. At most 5,000 clients are remembered in each group; when it is full, all new clients share one counter (`client-ip.ts`, lines 5 to 9; `rate-limit.ts`, lines 19 and 131) |
| The weak point | One person can easily hold more: a block of the common size `/48` contains 65,536 such networks. If they use more than 5,000, every new client shares 10 sign-ins a minute, and you may be refused. It ends about a minute after the attack. Existing sessions stay valid, but a new address meets the same limit for pages |
| Proposed text | The three built rules, and: "IPv4 and IPv6 have separate memories, so a flood over one cannot block clients of the other" |
| What changes for you | An attacker on IPv6 cannot lock you out if you come over IPv4. If you use IPv6 yourself, you are still exposed |
| Cost | The implementer of the last fixes to the limiter estimates about 10 lines, plus tests, and up to twice its memory |
| If rejected | The three built rules are written down, and the weak point goes to "Known limits". Nothing breaks |

**Recommendation: accept.** Not needed for another task, but before the first release.

### Group C — No decision needed now

| # | Gap | Why no decision |
|---|---|---|
| **C-1** | **No table stores up to where issues and pull requests are synced** (T-025, 5). ADR-0005, line 41: "GraphQL reads items updated since the stored cursor". `architecture.md` §6 has no field for it, and `core.ts` has none | A real gap, but T-026 is describing a solution now. See below |
| **C-2** | A repeated parameter of the sign-in callback gives `422` (gap 9). The contract allows only `303`, `421` and `429` | The contract is right. In a browser, `422` would show raw text. The route does not exist yet, so T-029 builds it as approved: back to `/sign-in` with an error code. It must not use the query check of the route kit, which refuses with `422` (`validate.ts`, line 24) |
| **C-3** | Tabs have a URL each, but are buttons and not links (gap 19) | The approved text asks for this: design-system §7, "APG: Tabs (automatic activation; focus stays on the tab)". A tab cannot be opened in a new browser tab with the middle button. Its address can still be copied and shared |
| **C-4** | Values of T-145: 5 s and 10 s for toasts, errors that stay, the focus outline, no submenus | The approved design covers them. `radix-ui/internal`, an import that Radix does not promise to keep, is a risk for updates and belongs in the implementation report |

**C-1 — what any solution must do.** This is a frame for the design of T-026, not a design:
- The value is stored for each app, in the same transaction as the data it belongs to. Otherwise a crash between the two loses items for good.
- It is never later than the data that was really read. An empty value means: read everything.
- It holds a time or an opaque mark, and no names. It disappears with the app (purge, revoked access, "Delete all data").
- The daily full pass of ADR-0005 stays, because it finds what the cursor misses.

Possible places are a field of `apps`, a row beside the validators, or a value calculated from the stored items. **To be filled in:** the chosen place, the text for §6, the migration, and the test. It then needs your approval, because §6 is approved.

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | only DG-1 | NFR-11, the words "browser's locale" |
| UX / design system | yes | design-system §4 to §7; ux-spec §6, S3, S7; accessibility.md §2 and the table of keys (A-1 to A-13, DG-2) |
| Architecture / ADRs | yes | architecture §6 and §8; ADR-0002 (A-22), ADR-0007 (A-25) |
| Requirements / specs | yes | NR-009, NR-012, NR-018, NR-023; constitution §3 (A-24); API contract: `429` and two statuses (A-16, A-17). No R-ID is added or removed |
| Data / migrations | no | DG-1 to DG-4 need none as recommended. C-1 will need one, or a change of `0003_content` before it is merged |
| Security / privacy | yes | SR-12 (A-21), a named remaining risk (A-20), DG-4 |
| Standards | no | None |

**Which tasks wait?**

| Item | Task | Blocked today? |
|---|---|---|
| C-1 | T-053, and T-052 for the part that stores the value | T-053 is already blocked by RF-1. T-052 is not started and waits for T-026 anyway |
| DG-3 | T-100, T-101; good to know for T-054 | No, all are later |
| DG-2 | T-078, T-101 | No. They use the built text until then |
| Group A, DG-1, DG-4 | None | No |

## 4. Route
Re-enter the workflow at: **product** for DG-1, because NFR-11 is in the PRD. The rest needs **design** (A-1 to A-13, DG-2) and **architecture** (A-16 to A-25, DG-3, DG-4), then specification.
Reason: the earliest approved text that changes. Without DG-1 the earliest stage is design.

All of M0 can go on meanwhile.

## 5. Acceptance criteria
```gherkin
# Group A
Scenario: The documents match the code
  When the accepted rows are written into the approved documents
  Then each value in a document equals the value in the named file, and no file with code changes, except the comment in `drizzle.config.ts`
  And the API contract check and the type generation pass with the new `429` and the fixed statuses

# DG-1, NFR-11
Scenario: The same date in every browser
  Given a browser set to German, in the time zone GMT+7
  Then the date reads "22 Dec 2026, 14:05 GMT+7"

# DG-2
Scenario: A failed sync
  Given the last sync ended with a 502 of GitHub
  Then S3 says "Last sync failed: GitHub returned an error." with "Retry"

# DG-3
Scenario: An automatic sync runs
  Given a run with the trigger `scheduled` or `webhook` is running, and no other
  When the browser asks for `/v1/sync-status`
  Then `activeRun` is empty

Scenario: The owner starts a refresh meanwhile
  Given a run with the trigger `scheduled` is running
  When "Refresh all" is used
  Then `activeRun.kind` is `refresh_all`

# DG-4, NR-009
Scenario: A flood over IPv6
  Given 5,000 IPv6 networks have used up the memory for sign-in
  When a new client signs in over IPv4
  Then it has its own limit of 10 a minute
```

## 6. Tasks (draft)
After the decision, for the accepted items only:
- [ ] Edit the approved texts, through the stages of §4
- [ ] A-16 and A-17: change `specs/api/openapi.yaml`, then generate the types again
- [ ] A-25: correct the comment in `drizzle.config.ts`
- [ ] DG-4: a new small task for `platform/http/rate-limit.ts` and its test. T-015, which owned them, is done. The file is critical code, so 100% of its lines and branches need tests
- [ ] C-2: a note for T-029 in `specs/tasks.md`
- [ ] C-1: add the solution of T-026 to this proposal, then ask the user
- [ ] Close the rows of `docs/reports/implementation-report.md` §7

## 7. Risks & rollback
- **Accepting group A in one go** can hide a row that you would decide in another way. The rows with an effect that you can notice are A-6, A-8, A-13, A-18, A-20 and A-23.
- **A-22** is the only row that cannot be changed later without cost.
- **A-20:** the statement about certificates rests on the TLS check of A-21.
- **DG-4:** more memory for the limiter. An attack from both kinds of addresses still fills both.
- **Rollback:** each item can be reverted alone. None changes stored data.

### Not verified
- Colours, sizes and the behaviour of components were read in the code, not looked at again in a browser. A-10, A-11 and A-13 rest on the hand-back of T-145.
- The 14 seconds of DG-3 are calculated: 50 apps in 12 minutes (ADR-0005).
- The effect of the flood in DG-4 was read in the code and not tried against a running server. The size of the change is an estimate.
- That a server at a private address has no valid certificate for a listed host (A-20) is how TLS works. It was not tested.

### Sources
- `docs/reports/implementation-report.md` §7; hand-backs of T-025, T-145 and the second security review
- The files named in §2, at `5cc8864`

## 8. Decision
| Approver | Item | Recommendation | Decision | Date |
|---|---|---|---|---|
| User | **Group A:** A-1 to A-25, describe what is built | Accept all | Pending | Pending |
| User | **DG-1:** dates always in the form "23 Dec 2026" | Accept | Pending | Pending |
| User | **DG-2:** "GitHub returned an error", without a number | Accept | Pending | Pending |
| User | **DG-3:** progress only for syncs that the owner starts | Accept | Pending | Pending |
| User | **DG-4:** separate counters for IPv4 and IPv6 | Accept | Pending | Pending |
| User | **Rows B:** B-1 to B-7, describe what is built [Added 2026-12-24, second addition] | Accept all | Pending | Pending |
| User | **Rows E:** E-1 to E-6, technical rules for later tasks, with C-1 [Added 2026-12-24, second addition] | Accept all | Pending | Pending |
| User | **DG-5:** wide tables scroll inside their own box [Added 2026-12-24, second addition] | Accept | Pending | Pending |
| None | **C-1 to C-4:** nothing to decide now. C-1 comes back with a solution | None | None | None |
| Orchestrator | **No approval recorded.** No approval command was run | None | None | None |

## 9. Second addition
[Added 2026-12-24, second addition]

Checked against `build/devboard` at `dc18b14`. The tables of T-026 are not merged yet. Their lines refer to its branch, commit `bb36816`.

**Names.** "Rows B-1 to B-7" are new and describe what is built. They have nothing to do with the heading "Group B" in §2, whose items are DG-1 to DG-4.

| Decision | Question | We recommend |
|---|---|---|
| **Rows B** | May the documents describe 7 more details as they are built? Nothing in the app changes | Accept in one go |
| **Rows E** | May 6 technical rules for later tasks be added? None of them is built yet | Accept in one go |
| **DG-5** | Wide tables on a phone: break words, or swipe sideways inside the table? | Swipe sideways |

Rows B and E are technical. Only DG-5 is a matter of taste.

### Rows B — Describe what is built
**One decision for all rows. Recommendation: accept.** If a row is rejected, somebody has to say what the code should do instead.

| # | Approved text | Built today | Proposed text | For you |
|---|---|---|---|---|
| **B-1** (T-028, 1) | ADR-0003 does not say what the owner check does while the database is down. NR-015: "pages show S8 without internals" | The API answers `500`, with or without a valid session, and pages throw the error that leads to S8. Nobody gets in (`require-owner.ts`, line 21; `owner-page.ts`, line 21; `define-route.ts`, line 198) | ADR-0003: "If the database cannot be read, the check fails with `500`, not `401`" | You see an error page and are not sent to sign in for no reason |
| **B-2** (T-028, 2) | ADR-0003, line 34: "Idle limit 7 days". Nothing on how often the last use is saved | At most once an hour (`session.ts`, line 11; `sessions.ts`, lines 37 and 44 to 49) | "The last use is saved at most once an hour, so a session can end up to 1 hour early, never late" | After almost 7 days without a visit you may have to sign in up to an hour earlier |
| **B-3** (T-028, 3) | ADR-0003, line 33, lists the attributes of the cookie, but no lifetime | `Max-Age` of 30 days (`session.ts`, line 45) | "`Max-Age` is the absolute limit, 30 days. The server alone enforces the idle limit" | You stay signed in after you close the browser, within the same limits |
| **B-4** (T-028, 5) | ADR-0003, line 44: "Requests with a body must be `application/json`" | `415` only where the contract has a body. Elsewhere a body is never read (`define-route.ts`, line 242; `body.ts`, line 19) | "… on routes that take a body. Other routes never read one" | Nothing new. The CSRF check applies to every change as before |
| **B-5** (T-036, 3) | design-system §2 has no icon for two states: an app that was never synced, and a status that cannot be read | `circle-minus` for "Not synced yet", `circle-question-mark` for "Sync status unavailable" (`freshness-indicator.tsx`, lines 27 and 28) | Two rows in that table, both in the quiet colour of "Fresh" | Two more icons, always with their text or name |
| **B-6** (T-036, 6) | design-system §7, EmptyState: "compact (in table/card)", without sizes | Tile 40 px, icon 20 px, heading 16 px (`empty-state.tsx`, lines 50, 54 and 65) | Those values | Nothing new |
| **B-7** (T-036, S6) | ux-spec, line 393 (S6): "icon + '4 min ago'". R-036: "Synced 4 min ago" | "Synced 4 min ago" everywhere (`messages/en.json`, `sync.synced`) | ux-spec: "Synced 4 min ago" | The same words in every place |

### Rows E — Technical rules for later tasks
**One decision for all rows. Recommendation: accept.** These rows describe nothing that exists. They fill gaps that the tasks would otherwise have to guess.

| # | Gap | Proposed rule | Task | For you |
|---|---|---|---|---|
| **E-1** (C-1) | No document says where the "stored cursor" of ADR-0005 is | Use `apps.last_synced_at` minus 10 minutes, with the six rules below. No new column | T-049, T-052, T-053 | Nothing you can see. At worst an item appears a day late |
| **E-2** (T-026) | `releases` has no `renderer_version`, although ADR-0006 and NR-010 ask to render stored sources again. It also cannot say why notes are missing, although both texts exist ("larger than 1 MB", "took too long to process") | Two columns that may be empty, `renderer_version` and `warning_code`, with the same types and check as in `repo_documents`. See below | See below | Release notes follow later safety fixes, and a missing text has the right reason |
| **E-3** (T-036) | `EmptyState` needs a heading and a sentence, but seven texts, and `onboarding.scope.empty` as an eighth, are one text | The rule and texts below | T-081 and the later panels | The same words. One sentence is new |
| **E-4** (T-036) | `Prose` takes "from {source}" from the texts of the roadmap (`prose.tsx`, line 48), also for release notes | A neutral key `common.source` with the same text | T-081 | Nothing |
| **E-5** (T-028, note on T-059) | `/github/setup` needs a session, but the contract has no answer without one, and no `500` | "Without a session: `303` to `/sign-in`." Add `500` to the contract. See below | T-059 | If your session ends while you are on GitHub, you land on the sign-in page and not on a page of raw text |
| **E-6** (T-028, 4) | No document says what happens to old sessions when `OWNER_GITHUB_ID` changes. **The code has a gap, see below** | "A sign-in by another account than the stored owner first deletes all sessions, in the same transaction" | T-029 | Nobody who owned this DevBoard before gets back in |

#### E-1 — Up to where issues and pull requests are read
**This is a purely technical matter.** You could not see a difference between the two ways. It needs your approval only because ADR-0005 is approved.

**GitHub's side, checked in its public GraphQL schema on 2026-12-24:** issues can be filtered by "updated at or after" (`IssueFilters.since`). Pull requests cannot. They can only be sorted by the time of their last update, so they are read newest first until the first one that is older than the limit.

**Does `last_synced_at` do the job?**

| Question | Answer |
|---|---|
| Is it the start time of a stored sync? | Yes, by ADR-0005 and R-031. The column has no writer yet |
| Does it move when only a part was stored? | Not by the approved rules: everything of an app is stored in one transaction, and a sync that an outage or a limit ends stores nothing. One case is not covered: GraphQL can answer `200` with errors and a part of the data. Rule 2 |
| More items than fit on one page? | Safe only if all pages are read. Rule 2 |
| An item that changes during the sync? | Its time is later than the start, so the next sync reads it |
| Different clocks? | Up to 10 minutes are covered. If the database clock is further ahead of GitHub's, changes are missed until the daily full pass |
| A renamed or transferred repository? | The ID stays the same, so the row and its time stay valid. If access is lost, the app is deleted, and a later import starts from the beginning |
| An interrupted import? | The time is still empty, so everything is read again. An import reads several repositories together, so the start must be the time before the first of these requests. Rule 1 |
| A sync that finds nothing new? | **The weak point.** The time then moves although no item was read. If GitHub's first answer shows a change before its GraphQL answer does, the item is skipped. Rule 4 |
| Does the daily full pass repair what was missed? | **Not as written.** ADR-0005 only says that it ignores the validators. It would still read only recent changes. R-031 needs more: a review that did not change `updated_at` must be found. Rule 5 |

**Proposed text for ADR-0005:**
1. "The limit is `last_synced_at` minus 10 minutes. Empty means: read all open items. `last_synced_at` is taken before the first request whose answer is stored."
2. "All pages up to the limit are read. A missing page, or an answer with errors, makes the sync fail, and nothing is stored."
3. "Items are read in every state, so a closed item is noticed. Reading one twice changes nothing."
4. "The issues probe returns the item that changed last. If that item is newer than the limit and the read did not return it in at least that version, the new validator is not stored. The next sync then reads again."
5. "The daily full pass ignores the limit as well as the validators and reads all open items."
6. "An item that is open in DevBoard, but missing from that complete list, is read by its number. If GitHub no longer has it in this repository, it is deleted." Without this rule, an issue that was deleted or moved on GitHub would wait in the inbox for ever, because it never counts as updated.

**The alternative: a column of its own**, `apps.items_synced_until`, written only when items were really read.

| | `last_synced_at` (recommended) | Own column |
|---|---|---|
| Migration | None | A small one |
| A sync that finds nothing new | Needs rule 4 | The limit stays where it is. The missed item comes with the next change, or with the full pass |
| Rules 1, 2, 3, 5 and 6 | Needed | Needed as well |
| Risk | One value has two uses. Whoever changes the meaning of the age later also changes what is read | Two times that can drift apart |

**Recommendation: `last_synced_at`.** The column would save only rule 4, and rule 4 finds the item with the next sync instead of the next change. If T-053 shows that rule 4 does not work, the column can be added later without loss: empty means read everything.

`architecture.md` §6 gets one more sentence at `last_synced_at`: "also the limit for reading issues and pull requests (ADR-0005)".

#### E-2 — Two columns for release notes
- **Why not without columns?** Nothing would say which notes were rendered by an old version, and "too large" could only be guessed from an empty field.
- **Migration:** if T-026 is not merged when you decide, the columns go into its `0003_content`, and there is no further migration. If it is merged, a new small task adds them in a migration of its own, with the next free number, before T-052. T-026 need not wait. Nothing is deployed, so no data is at risk.
- **Later tasks:** T-052 stores the two values. T-051 renders old release notes again together with old documents, because only its file may mark HTML as safe. T-084 shows the text for the code.
- **Codes:** `too_large` and `too_slow`.

#### E-3 — Empty states
**Rule:** the first sentence is the heading, without its full stop. The rest is the sentence below. A text without a second sentence stays a plain line inside its panel and does not use `EmptyState`. The keys are `empty.heading` and `empty.body`, as in `overview.empty`.

| Key | Heading | Sentence |
|---|---|---|
| `appDetail.roadmap.empty` | No roadmap found | DevBoard looked in ROADMAP.md, docs/roadmap.md, docs/product/roadmap.md, the PRD's Release plan, and GitHub milestones. |
| `appDetail.journeys.empty` | No user journeys found | Checked docs/product/prd.md, docs/ux/user-journeys.md, docs/design/ux-spec.md. |
| `appDetail.releases.empty` | No published releases yet | Releases you publish on GitHub appear here. |
| `syncCenter.empty` | No apps to sync | Import repositories, or unhide an app, to start syncing. |
| `onboarding.scope.empty` | No repositories were shared with DevBoard | Adjust the GitHub App's repository access, then come back. |
| `appDetail.community.empty` | No open issues or pull requests | **New:** New issues and pull requests appear here after the next sync. |
| `appDetail.trends.empty` | Plain line: "No history yet". R-026 shows it beside the current value, so the panel is not empty | None |
| `responseTime.empty` | Plain line: "No community issues or PRs were answered in this period." It has 55 characters, and a heading may have 50 | None |

The requirements that quote these texts then name the heading and the sentence separately.

#### E-5 — Return from GitHub without a session
The contract already allows `303`. The route kit answers `401` today (`guards/owner.ts`, line 8), and a browser shows that as raw text, the same problem as in C-2. T-059 therefore needs a small option in the route kit, which is critical code and needs tests for 100% of its lines and branches.

**Alternative:** only add `401` and `500` to the contract. That needs no new code, but leaves you on the raw text.

The two sign-in routes, `/auth/github/start` and `/auth/github/callback`, have no `500` in the contract either. T-029 has to send failures back to `/sign-in`, as in C-2.

#### E-6 — Sessions of a previous owner
**Built today:** a session counts only while the stored profile has the ID in `OWNER_GITHUB_ID` (`sessions.ts`, line 41). After a change of the setting, the old sessions are refused.

**The gap:** a session row does not say whose it is (`core.ts`, lines 89 to 97). When the new owner signs in, the stored profile gets the new ID. From then on **the old sessions of the previous owner are valid again**, until they are 7 days unused or 30 days old. This was read in the code, not tried out. Nobody can sign in yet, so nobody is affected today.

**Proposed:** the rule in the table, for T-029. `endAllSessions()` already exists (`sessions.ts`, line 76). Without the rule, the comment in line 27 of that file is wrong. This row should not be taken out.

### DG-5 — Wide tables from your repositories on a phone
**Question: should a wide table in a roadmap or in release notes break words so that it fits, or keep its words whole and let you swipe sideways inside the table?**

| | |
|---|---|
| Approved text | None for such tables. NR-019: "320 to 1440 px and up without overflow", which is about the page. design-system §8 turns DevBoard's own tables into lists, but these come from your files |
| Built today | Everything wraps, also inside words, so nothing scrolls (`prose.tsx`, lines 16 to 18, 27 and 28). T-036 reports that seven columns at 320 px break inside words |
| What WCAG 2.2 says | Criterion 1.4.10 (Reflow) forbids scrolling in two directions, except for content that needs two dimensions. It names "data tables (not individual cells)" as such content. So both ways are allowed, but the text of a single cell must still fit the screen. A box that scrolls must also work with the keyboard (2.1.1) |

| Way | Good | Bad |
|---|---|---|
| **1. Swipe inside the table** (recommended) | Words stay whole, and the page itself never moves sideways | You see only a part of a wide table at once. Needs a focusable, named box around each table |
| 2. Break words (today) | Everything is visible, no more work | Wide tables are hard to read on a phone |
| 3. Turn rows into lists | Good to read when the first row holds the names | Unreliable for tables that other people wrote. The most work |

**Proposed text**, design-system §7, Prose: "Code wraps. A table keeps its words whole. If it is then wider than the text, it scrolls inside its own box, which has a name and can be reached by keyboard. A cell is never wider than the box."

**What changes for you:** only wide tables on narrow screens. Small tables look as they do now.

**Cost:** T-050 adds the box as one of its own changes to the HTML, and the sanitiser must let it pass. `prose.tsx` gets new rules for tables and a browser test at 320 px. T-050 has not started, so this is the cheap moment. **If rejected:** way 2 is written down, and nothing is built.

### No decision needed
| # | Gap | Why no decision |
|---|---|---|
| **C-1** | The sync cursor | Now solved by E-1 |
| **C-5** | Nothing deletes expired session rows yet (T-028, note on T-114) | The approved text asks for it: architecture §6 limits them to 7 and 30 days, and NR-013 says that "every period of architecture §6 is applied by the daily `maintenance` run". T-114 builds it, with a test for sessions. Until then the rows hold only a hash and open nothing |

### Impact
- **Documents:** ADR-0003 (B-1 to B-4, E-6), ADR-0005 (E-1), architecture §6 (E-1, E-2), design-system §2 and §7 (B-5, B-6, DG-5), ux-spec S1, S3 and S6 (B-7, E-3), R-018, R-019, R-021, R-024, R-004 and R-034 where they quote the texts (E-3), API contract (E-5). The PRD does not change.
- **Route:** design (B-5 to B-7, E-3, DG-5) and architecture (the rest), then specification.

| Item | Must be decided before | Blocked today? |
|---|---|---|
| E-1 | T-049, T-052, T-053 | T-053 is also blocked by RF-1. Rule 5 needs the column `last_full_sync_at` of T-156, which waits for RF-1 too |
| E-2 | T-052, then T-051 and T-084 | T-052 waits for T-026 anyway |
| E-3, E-4 | T-081, T-084 and the later panels | No |
| E-5 | T-059 | No |
| **E-6** | **T-029** | No, but T-029 is the first task that lets anybody in |
| DG-5 | T-050 | No. T-050 waits for T-026 |
| Rows B | None | No |

### Acceptance criteria
```gherkin
# E-1, R-031, NR-016
Scenario: An item changes during a sync
  Given an issue that is updated after the sync started and after its page was read
  Then the next sync stores the new version

Scenario: A part of the items cannot be read
  When a page is missing or GraphQL answers with errors
  Then nothing is stored, and `last_synced_at` and the validators stay as they were

Scenario: GraphQL is behind the probe
  Given the probe shows an issue that the GraphQL answer does not hold yet
  Then the validator of the probe is not stored, and the next sync finds the issue

Scenario: The full pass finds what has no new date
  Given a review that did not change `updated_at`, and an open issue that was deleted on GitHub
  When the daily full pass has run
  Then the review is stored and the issue is gone from the inbox

# E-2, NR-010, R-021
Scenario: Release notes after a new pipeline version
  When `renderer_version` changes
  Then stored release notes are rendered again without a request to GitHub

Scenario Outline: Release notes that cannot be shown
  Given notes that <problem>
  Then the tab says <text>
  Examples:
    | problem                    | text                                                              |
    | are larger than 1 MB       | The release notes aren't shown: they are larger than 1 MB.        |
    | take more than 5 seconds   | The release notes aren't shown: they took too long to process.    |

# E-5, R-003
Scenario: Return from GitHub without a session
  When `/github/setup` is opened without a session
  Then the answer is `303` to `/sign-in`

# E-6, NR-008
Scenario: The owner changes
  Given a session of the previous owner
  When `OWNER_GITHUB_ID` changes and the new owner signs in
  Then the old session is refused, before and after that sign-in

# DG-5, NR-019, NR-025
Scenario: A table with seven columns at 320 px
  Then no word that fits the box is broken, the page does not scroll sideways, and the table scrolls by touch and by keyboard
```

### Tasks (draft)
After the decision, for the accepted items only:
- [ ] Edit the approved texts, through the stages above
- [ ] E-1: tests and rules in `specs/tasks.md` for T-049 (order, all pages, errors), T-052 (validator) and T-053 (limit, full pass, missing items)
- [ ] E-2: the two columns, in `0003_content` or in a new small task before T-052
- [ ] E-3 and E-4: add `messages/en.json` and `prose.tsx` to the files of T-081
- [ ] E-5: `500` in `specs/api/openapi.yaml`, and the route kit in the files of T-059
- [ ] E-6: one more test for T-029
- [ ] DG-5: the box in T-050, the rules in `prose.tsx`

### Risks and what was not verified
- **E-1:** how long GitHub's GraphQL can be behind its REST answers is not documented on the pages read. The 10 minutes are a choice, not a measured value. T-136, the live check, can measure it.
- **E-1, rule 6:** how GraphQL answers for an issue that was moved to another repository was not checked. T-049 has to find out.
- **E-6** was found by reading. No test was run for it.
- **B-1:** S8 is not built yet (T-108), so only the error behind it was checked.
- **DG-5:** the broken words were reported by T-036 and not looked at again.
- No test, build or browser was run for this addition, because only this document changed.

**Sources:** hand-backs of T-026, T-028 and T-036. GitHub: https://docs.github.com/public/fpt/schema.docs.graphql. WCAG 2.2, 1.4.10: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html. Both read on 2026-12-24.
