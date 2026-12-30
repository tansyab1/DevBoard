# Change Proposal — open-questions-2026-12-29

| Field | Value |
|---|---|
| Author | Architecture stage worker, for the coordinator |
| Date | 2026-12-29 |
| Type | rules for rare cases, the logo, and one correction of a text |
| Status | **Accepted** by the user on 2026-12-29 (§8). H was asked twice (§7). The approved documents hold the texts. The code follows with the tasks of §6 |

## 1. Why
The build of T-044 to T-048 and T-165 showed cases that no approved text settled. They were listed as questions H to X in the implementation report. There was no Q. Three points followed on the same day: H again, the parse process of T-163, and the first response of the owner (T-049). A last point came from the build of T-114: its guard against a wrong clock.

## 2. What changes
"As built" means that the code already does it, and only the text was missing.

| # | Before | After |
|---|---|---|
| H | The text contradicted itself for the first test with only one other healthy app | Only two working apps, one fails, the other gives no answer, but `GET /rate_limit` does: never a pause, also if both were healthy until then. Each app counts its own failures. The code did otherwise when the question was asked (§7); T-153 brings it in line |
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
| Parse process | ADR-0006, architecture §10 and T13 name a process, 512 MB of heap, no environment variables and `SIGKILL` | They also name the protections that T-163 added, and what hostile code could still do. As built |
| First response | ADR-0005 stops reading comments as soon as any response of the owner is known, so an earlier comment behind the first 20 can be missed | If a review is found and there are more comments, DevBoard reads on until the first response is certain, within the approved 5 extra pages |
| Guard of the clean-up | Nothing said what the nightly `maintenance` does with a wrong clock. The builder of T-114 added a guard that no approved text asked for | The guard stays: if no usage event and no daily total exists for the 14 UTC days before today, `maintenance` adds up and deletes nothing, except expired sign-ins, which it still removes. §7 names its limits |

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | no | — |
| UX / design system | yes | L: design system 0.5.0 (§6), `ux-spec.md` App shell and S0, `accessibility.md` §5, `design/logo/` |
| Architecture / ADRs | yes | ADR-0002, ADR-0004, ADR-0005, ADR-0006, architecture §6, §8 and §10, threats T13 and T19 |
| Requirements / specs | yes | R-006, R-021, R-024, R-027, R-030, R-032, R-036, R-042, NR-013; the tasks of §6 |
| Data / migrations | no | No new column |
| Security / privacy | yes | P: the permission check goes on during an outage. V: a stored link never leads to another host |
| Standards | no | — |

## 4. Route
Re-enter the workflow at: **design** for L, **architecture** for the rest.
Reason: the earliest documents that change.

## 5. Acceptance criteria
In `specs/requirements.md`:
- **R-032:** "One failing and one healthy app" and "Only two working apps" (H), "Requests without a repository" (I), "Several apps fail at the same moment" (J), "The test cannot be made" (K), "GitHub refuses the token" (N), "An outage with the budget used up" (O), "Too many permissions during a pause" (P), "No room is no attempt" (T)
- **R-036:** "What is an access error" (R, U), "A new app during a long partial outage" (S)
- **R-006:** "A renamed repository" (U)
- **R-021:** "A link that does not lead to github.com" (V)
- **R-027:** "First-time contributor" (W)
- **R-030:** "A comment before a review" (first response)
- **R-042:** "No record of the last 14 days" (guard of the clean-up)

L is checked by the tests of T-173. M and X have no criterion.

## 6. Tasks (draft)
- [x] Edit the approved texts
- [x] I, J, K, O and S are built (T-044 to T-046), and so is M (T-165)
- [ ] H: T-153
- [x] Parse process: built in T-163
- [ ] First response: T-049
- [ ] L: T-173, reference images in T-128
- [x] N in the gateway: T-045 (85bc579)
- [ ] N in the sync: T-053, T-157
- [ ] P: T-153, T-058
- [ ] R and U: T-053, T-099
- [ ] T: T-047, T-157
- [x] V in the reads: T-048 (b3ca87e), T-049 (daa58ec)
- [ ] V in the store: T-052
- [ ] W: T-092
- [ ] X: T-136
- [x] Guard of the clean-up: T-114 (6422f7c, b06ac05)

## 7. Risks & rollback
- **H was asked twice.** The first question wrongly called "no pause" the state "as built". At that time the code recorded no pause only if one of the two apps already had a failure in a row; if both were healthy, it opened the breaker (`breaker.test.ts`, "with 2 healthy apps, the failed one among them, rate_limit cannot keep it closed"). The second question named this, and the user chose "never a pause". T-153 changes the code and this test.
- **H, reading of this stage:** "never a pause" also covers the repeated test, so with only two healthy apps left an answer of `GET /rate_limit` ends a pause that is open. It also covers two healthy apps beside others that are failing already.
- **H, price:** with two healthy apps a real partial outage counts as failures of the apps, and no pause is recorded.
- **P** covers a pause that DevBoard opened itself. A pause that GitHub asked for still stops every request (ADR-0005).
- **U:** no approved text names this case to the owner. "GitHub returned 404: repository access revoked" would be wrong. Until the user decides on a text, "GitHub returned an error" shows.
- **N:** if GitHub refuses the token for a long time, no app is in the sync error state. The owner sees the age of the data and, after 30 minutes, the stale banner. The answer does not say whether more should show.
- **Guard of the clean-up, limits,** as the user was told before the answer: it helps for one night only. If the clock is far ahead, the job stops on the first night but can delete old data on the second. After more than 14 days without any activity, old data stays until DevBoard records something again.
- **Guard of the clean-up, corrected description (2026-12-29, after the answer).** "Without any activity" was not exact. The totals that `maintenance` writes each night count as records too, so an idle instance whose worker runs goes on cleaning up. Old data stays only if the worker did not run for more than 14 days and nothing else was recorded, or if the clock is wrong. The behaviour is the one that the user decided to keep, so this is no new decision. The coordinator tells the user the exact version.
- **L:** no trademark search has been made.
- **Rollback:** each item can be reverted alone. None changes stored data.

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User | **H to P and R to X:** accepted as recommended. Source: the question "Do you accept my recommendations for all 16?", each shown in a table with its recommendation, answer "ok", passed on by the coordinator | 2026-12-29 |
| User | **H corrected, the texts on the parse process, and the first response of the owner:** accepted. Source: the question "Do you accept all three?", each shown with its recommendation, answer "yes", passed on by the coordinator | 2026-12-29 |
| User | **The 14-day guard of the nightly clean-up (T-114):** kept. Source: the question "Do you want to keep this 14-day protection in the nightly clean-up?", asked after its limits (§7) were explained, answer "yes, keep it", passed on by the coordinator. The other findings of the review of T-114 are fixes, not decisions | 2026-12-29 |
| Orchestrator | **No approval recorded.** No approval command was run | None |
