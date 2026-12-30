# Change Proposal — v1-scope-decisions

| Field | Value |
|---|---|
| Author | product-manager subagent |
| Date | 2026-12-24 |
| Type | enhancement (limits of an existing requirement, and one small feature) |
| Status | Proposed. The user decided the substance of A, B and C on 2026-12-24; the exact wording awaits their review. The edits are already in the documents (see §4) |

## 1. Why
- **A. Failing repositories (FR-23, NFR-3).** The PRD gave healthy apps a 15-minute limit with no exception for other repositories that keep failing while GitHub works. The question to the user quoted a simplified model of an **earlier draft** of the sync rules: it held the limit with 20 or 30 of 200 repositories broken, but not reliably with 60 of 200, or while many repositories recovered together (up to 31 minutes). That draft was dropped. The figures of the current rules are in `openspec/changes/outage-and-lifecycle-rules/proposal.md` §3.
- **B. Partial GitHub outages (FR-23, NFR-3).** On 2026-12-23 the user excluded pauses forced by GitHub, which the PRD wrote as "a rate-limit response or an outage". It did not say whether an outage of only part of GitHub counts.
- **C. "Sign out everywhere" (FR-28).** After losing a laptop, the owner had no button to end its session. `specs/security/asvs-l2.md` lists this as a gap (V7.4.5, V7.5.2).

## 2. What changes
| Item | Decision and source |
|---|---|
| A | Question dialog, 2026-12-24, option "Up to 10% broken": the limit must hold while up to 10% of apps are failing or recovering (20 of 200). Beyond that, DevBoard does its best and shows the true age |
| B | Question dialog, 2026-12-24, option "Yes, leave it out": a partial outage is excluded like a full one, and the true age is always shown. The user was told that random request failures that look like an outage may in rare cases also be left out, and that this is stored separately |
| C | Question dialog, 2026-12-24, option "Add it to v1": a button that ends all DevBoard sessions |
| G3 reading | Chat reply "confirm", 2026-12-23: only GitHub's own limit is excluded; delays from DevBoard's 50% budget count as late |

**Not stated by the user; needs attention in the review:**
- "10%" means at least 1 app on small instances. Unconfirmed interpretation.
- A failing app's own data is outside the limit until its first successful sync. Unconfirmed interpretation. The PRD counts an app as failing from a failed sync on.
- The freshness metric does not count checks made while more than 10% of the apps are failing or recovering. Unconfirmed interpretation; the user was not asked about the metric.
- "Sign out everywhere" asks for no confirmation, because nothing is deleted.

### Old and new PRD text
**G3**
- Old: **G3 (fresh data).** At least 99% of scheduled freshness checks find every visible app synced within the last 15 minutes. GitHub outages and rate-limit exhaustion are excluded, because then DevBoard serves cached data under a stale banner (NFR-9). Time when the background worker is stopped is excluded too (NFR-3). An on-demand refresh of one app finishes in under 30 s at p95.
- New: **G3 (fresh data).** At least 99% of scheduled freshness checks find every healthy visible app synced within the last 15 minutes, while up to 10% of the visible apps are failing or recovering (FR-23). Full and partial GitHub outages and exhaustion of GitHub's own rate limit are excluded, because then DevBoard serves cached data under a stale banner (NFR-9). Delays caused only by DevBoard's own 50% budget count as late. Time when the background worker is stopped is excluded too (NFR-3). An on-demand refresh of one app finishes in under 30 s at p95.

**FR-23, requirement**
- Old: The system shall run an incremental scheduled sync of all visible apps at an interval of at most 15 minutes (configurable, minimum 5). In normal running, no visible app's data gets older than 15 minutes. Time when the background worker is stopped, or when GitHub forces a pause (a rate-limit response or an outage), does not count toward the 15 minutes. The app always shows the data's true age. It uses conditional requests so unchanged data costs no API budget.
- New: The system shall run an incremental scheduled sync of all visible apps at an interval of at most 15 minutes (configurable, minimum 5). In normal running, no healthy visible app's data gets older than 15 minutes while up to 10% of the visible apps (at least 1 app, *Assumption*) are failing or recovering. Beyond that, DevBoard does its best. An app counts as failing or recovering from a failed sync until its next successful sync, and its own data is outside the limit for that time (*Assumption*). Time when the background worker is stopped, or when GitHub forces a pause (a rate-limit response, or a full or partial outage), does not count toward the 15 minutes. In a partial outage only part of GitHub fails, for example one type of request for every app. In rare cases, random request failures that look like an outage may be left out too. Time left out this way is stored separately. The app always shows the data's true age. It uses conditional requests so unchanged data costs no API budget.

**FR-23, acceptance**
- Old: In a soak test of 50 apps over 2 h without such a stop, every app's last-synced age stays at 15 minutes or less. In two further tests, one with the worker stopped for 10 minutes and one with a 10-minute pause forced by GitHub, every app's age minus the length of the stop stays at 15 minutes or less. During and after the stop, the displayed age equals the real time since the last sync, with the stop included. Unchanged resources return 304, verified in logs or metrics.
- New: In a soak test of 50 apps over 2 h without such a stop, every app's last-synced age stays at 15 minutes or less. In a test with 200 apps of which 20 keep failing and then recover together, every healthy app's age stays at 15 minutes or less. In three further tests, one with the worker stopped for 10 minutes, one with a 10-minute pause forced by GitHub and one where one type of request fails for every app for 10 minutes, every app's age minus the length of the stop stays at 15 minutes or less. With more than 10% of the apps failing, the displayed age is still the true age. During and after the stop, the displayed age equals the real time since the last sync, with the stop included. Unchanged resources return 304, verified in logs or metrics.

**NFR-3, requirement**
- Old: Initial import of **100 repos in under 2 min**. On-demand single-app refresh **under 30 s**. Scheduled freshness **15 min or less** in normal running. Time when the background worker is stopped, or when GitHub forces a pause (a rate-limit response or an outage), does not count toward the 15 minutes, and the app always shows the data's true age (FR-23). Sync uses **50% or less of the hourly GitHub primary rate limit**, through conditional requests (ETag/If-Modified-Since), GraphQL batching and incremental cursors. Every outbound call has a timeout. Retries use exponential backoff with jitter and apply only to idempotent GETs.
- New: Initial import of **100 repos in under 2 min**. On-demand single-app refresh **under 30 s**. Scheduled freshness **15 min or less** for healthy apps in normal running, while up to 10% of the visible apps are failing or recovering. Beyond that, DevBoard does its best. Time when the background worker is stopped, or when GitHub forces a pause (a rate-limit response, or a full or partial outage), does not count toward the 15 minutes, and the app always shows the data's true age (FR-23). Sync uses **50% or less of the hourly GitHub primary rate limit**, through conditional requests (ETag/If-Modified-Since), GraphQL batching and incremental cursors. Every outbound call has a timeout. Retries use exponential backoff with jitter and apply only to idempotent GETs.

**§6 Data freshness, definition**
- Old: Share of scheduled-sync checks where every visible app was synced within the last 15 min, with the exclusions in G3
- New: Share of scheduled-sync checks where every healthy visible app was synced within the last 15 min, with the exclusions in G3. Checks made while more than 10% of the visible apps are failing or recovering are not counted (*Assumption*, §9; FR-23)

**FR-28, requirement**
- Old: The system shall let the owner sign out (invalidating the server session) and "Delete all data", which removes stored tokens, synced data and snapshots, and tells the maker how to uninstall the GitHub App.
- New: The system shall let the owner sign out (invalidating the server session), "Sign out everywhere" (one button in Settings that ends every DevBoard session, including the current one) and "Delete all data", which removes stored tokens, synced data and snapshots, and tells the maker how to uninstall the GitHub App.

**FR-28, acceptance**
- Old: After sign-out, the old session cookie is rejected. After deletion, the database holds no repo data or tokens (verified by test).
- New: After sign-out, the old session cookie is rejected. With sessions in two browsers, "Sign out everywhere" in one makes both old cookies rejected, and the owner lands on the sign-in page with a message. After deletion, the database holds no repo data or tokens (verified by test).

**§9 and §10:** one new assumption row for the three unconfirmed interpretations, and two new change records. Older records are unchanged.

### The confirmation of 2026-12-23
The user replied "confirm" in chat to a shortened list. It named the wording of FR-16, FR-18, FR-23, NFR-2, NFR-3 and NG8, the G3 reading, and clarifications D (`.env.example`, NFR-6), E (outbound hosts, NFR-7) and F (network capture, FR-30). The FR-23 and NFR-3 wording confirmed then is the "Old" text above, not the new text.

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | yes | `docs/product/prd.md`: G3, FR-23, FR-28, NFR-3, the §6 freshness metric, §9, §10. `docs/product/brief.md`: the freshness metric |
| UX / design system | yes | `docs/design/ux-spec.md`: S5 Account (button, pending, success, error), the S0 notice, and the lists that name sign-out. `docs/design/accessibility.md`: the S0 and S5 rows in §4. Existing components only |
| Architecture / ADRs | yes, not edited here | ADR-0003 (ending all sessions), ADR-0005 and `architecture.md` §6 (freshness, failing apps, partial outages, the separate record). The architect owns these. The sync rules are in `openspec/changes/outage-and-lifecycle-rules/proposal.md` |
| Requirements / specs | yes, not edited here | `specs/` must follow the new FR-23, FR-28 and NFR-3. The spec author owns it |
| Data / migrations | yes, not edited here | The separate record of excluded time is for the architect to define. Nothing is built |
| Security / privacy | yes | C closes a gap after a lost device. The threat model was not edited |
| Standards | no | None changed |

## 4. Route
Re-enter the workflow at: **product**

Reason: the PRD is the earliest artifact that must change.

What happened instead: the product stage was not re-entered. The orchestrator's `route` command only works from the maintenance stage. The edits were applied in place, without a new product or design gate review. The earlier product and design approvals do not cover this wording.

## 5. Acceptance criteria
```gherkin
Scenario: Up to 10% of the apps fail and recover
  Given 200 visible apps and a running worker, while GitHub works
  When 20 apps keep failing and then recover together
  Then no healthy app's data gets older than 15 minutes

Scenario: More than 10% of the apps fail
  Given 200 visible apps
  When more than 20 apps keep failing
  Then every app still shows the true age of its data

Scenario: One failing app on a small instance (unconfirmed interpretation)
  Given 5 visible apps
  When 1 app keeps failing
  Then no healthy app's data gets older than 15 minutes

Scenario: Partial GitHub outage
  Given one type of GitHub request fails for every app for 10 minutes
  When the outage ends
  Then every app's age minus the length of the outage stays at 15 minutes or less
  And the displayed age includes the outage
  And the excluded time is stored separately

Scenario: Delay from DevBoard's own budget
  Given GitHub's own rate limit is not reached
  When DevBoard's 50% budget delays a sync past 15 minutes
  Then the freshness metric counts it as late

Scenario: Sign out everywhere
  Given the owner is signed in with two browsers
  When they choose "Sign out everywhere" in one of them
  Then the old session cookies of both browsers are rejected
  And the owner lands on the sign-in page with a message

Scenario: Sign out everywhere fails
  Given the request fails
  When Settings shows the error
  Then it says that other devices may still be signed in
  And it offers "Try again"
```

## 6. Tasks (draft)
- [x] Update the PRD, the brief, the UX spec and the accessibility plan
- [ ] User reviews the exact wording and the four points in §2
- [ ] Architect updates ADR-0003, ADR-0005 and `architecture.md` §6
- [ ] Spec author updates requirements, API and tasks

## 7. Risks & rollback
- **A:** the model figures were not rerun for this proposal, and the model is not product code. Whether 20 apps recovering together stays within 15 minutes must be shown by a test with the real code.
- **A:** an app that fails because of a DevBoard error is also outside the limit. The sync reliability guardrail in §6 of the PRD still counts its failed syncs.
- **B:** excluded time could hide a DevBoard problem that looks like an outage. The separate record makes it visible.
- **C:** if the answer is lost, DevBoard cannot say whether every session ended. The error text says so.
- **Rollback:** restore the old text above. Each item can be reverted on its own.

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User, question dialog | **A: "Up to 10% broken"** | 2026-12-24 |
| User, question dialog | **B: "Yes, leave it out"** | 2026-12-24 |
| User, question dialog | **C: "Add it to v1"** | 2026-12-24 |
| User, chat | **"confirm"** to the shortened list in §2, which includes the G3 reading | 2026-12-23 |
| User | **Exact wording of A, B and C, and the four points in §2: pending their review** | Pending |
| Orchestrator | **No approval recorded** for this change. No approval command was run | None |

The decisions and the reply were passed on by the coordinating session.
