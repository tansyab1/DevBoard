# Change Proposal — open-questions-2026-12-29

| Field | Value |
|---|---|
| Author | Architecture stage worker, for the coordinator |
| Date | 2026-12-29 |
| Type | rules for rare cases, the logo, and one correction of a text |
| Status | **Accepted** by the user on 2026-12-29 (§8), H only in part (§7). The approved documents hold the texts. The code follows with the tasks of §6 |

## 1. Why
The build of T-044 to T-048 and T-165 showed cases that no approved text settled. They were listed as questions H to X in the implementation report. There was no Q.

## 2. What changes
"As built" means that the code already does it, and only the text was missing.

| # | Before | After |
|---|---|---|
| H | The text contradicted itself for the first test with only one other healthy app | Two apps, no answer of the test, but one of `GET /rate_limit`: no pause. Written for the case that the code has: one of the two already has a failure in a row. See §7 for the other case |
| I | Nothing said whether `GET /rate_limit` may end a pause that a request without a repository opened | Only an answer to the same request ends it. As built |
| J | Nothing said whether failures at the same moment may share a test | Failures of the same kind of request share one test. As built |
| K | Nothing said what follows if the test cannot be sent | No pause, and the sync ends without a failure. As built |
| L | No logo | Direction A, the three rows. B and C are not chosen |
| M | Architecture §8 does not name the 5-second check for a client that is gone | It does (`client_connection_check_interval`). As built (3715a6a) |
| N | Nothing said for which app a refused token counts | A `401` counts against no app |
| O | Nothing said what follows if the budget is used up during an outage | The test waits until GitHub's hour resets. As built |
| P | An open breaker also stops `installation-reconcile`, the only job that can find the permissions correct again, so such a pause might never end | `installation-reconcile` may run during such a pause |
| R | "Access error" was not defined | Only a `404` for the repository itself gives "Sync failed" at once. Everything else needs three failures in a row |
| S | Nothing said what a never-synced app shows after a long partial outage | It does not keep "Sync failed". As built |
| T | Nothing said whether a sync without room in the budget changes the app's place | It is no attempt; the app keeps its place |
| U | Nothing said whether another repository under the old name of the app counts | It counts as a failed sync |
| V | A link that does not lead to `github.com` could not be stored | DevBoard builds the address on `github.com` from owner, name and number or tag |
| W | Nothing said what follows if GitHub refuses the search for earlier items | No badge |
| X | "500+" may never show, because GitHub links only 500 addresses of authors | It stays, and T-136 looks at the real GitHub |

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | no | — |
| UX / design system | yes | L: design system 0.5.0 (§6), `ux-spec.md` App shell and S0, `accessibility.md` §5, `design/logo/` |
| Architecture / ADRs | yes | ADR-0002, ADR-0004, ADR-0005, architecture §6 and §8, threat T19 |
| Requirements / specs | yes | R-006, R-021, R-024, R-027, R-032, R-036; the tasks of §6 |
| Data / migrations | no | No new column |
| Security / privacy | yes | P: the permission check goes on during an outage. V: a stored link never leads to another host |
| Standards | no | — |

## 4. Route
Re-enter the workflow at: **design** for L, **architecture** for the rest.
Reason: the earliest documents that change.

## 5. Acceptance criteria
In `specs/requirements.md`:
- **R-032:** "One failing and one healthy app" (H), "Requests without a repository" (I), "Several apps fail at the same moment" (J), "The test cannot be made" (K), "GitHub refuses the token" (N), "An outage with the budget used up" (O), "Too many permissions during a pause" (P), "No room is no attempt" (T)
- **R-036:** "What is an access error" (R, U), "A new app during a long partial outage" (S)
- **R-006:** "A renamed repository" (U)
- **R-021:** "A link that does not lead to github.com" (V)
- **R-027:** "First-time contributor" (W)

L is checked by the tests of T-173. M and X have no criterion.

## 6. Tasks (draft)
- [x] Edit the approved texts
- [x] I, J, K, O and S are built (T-044 to T-046), and so is M (T-165)
- [ ] L: T-173, reference images in T-128
- [x] N in the gateway: T-045 (85bc579)
- [ ] N in the sync: T-053, T-157
- [ ] P: T-153, T-058
- [ ] R and U: T-053, T-099
- [ ] T: T-047, T-157
- [x] V in the REST reads: T-048 (b3ca87e)
- [ ] V in the GraphQL read of the items, and in the store: T-049, T-052
- [ ] W: T-092
- [ ] X: T-136

## 7. Risks & rollback
- **H is settled only in part.** The question spoke of "two working apps" and of "no pause, as built". The code records no pause only if one of the two already has a failure in a row. If both are healthy when one of them fails, it opens the breaker, and a test expects this (`breaker.test.ts`, "with 2 healthy apps, the failed one among them, rate_limit cannot keep it closed"). The two halves of the sentence cannot both hold there, so the text describes what is built and marks it as open.
- **P** covers a pause that DevBoard opened itself. A pause that GitHub asked for still stops every request (ADR-0005).
- **U:** no approved text names this case to the owner. "GitHub returned 404: repository access revoked" would be wrong. Until the user decides on a text, "GitHub returned an error" shows.
- **N:** if GitHub refuses the token for a long time, no app is in the sync error state. The owner sees the age of the data and, after 30 minutes, the stale banner. The answer does not say whether more should show.
- **L:** no trademark search has been made.
- **Rollback:** each item can be reverted alone. None changes stored data.

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User | **H to P and R to X:** accepted as recommended. Source: the question "Do you accept my recommendations for all 16?", each shown in a table with its recommendation, answer "ok", passed on by the coordinator | 2026-12-29 |
| Orchestrator | **No approval recorded.** No approval command was run | None |
