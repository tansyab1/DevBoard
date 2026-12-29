# Change Proposal — decisions-2026-12-29

| Field | Value |
|---|---|
| Author | Architecture stage worker, for the coordinator |
| Date | 2026-12-29 |
| Type | small design and tech changes that the build asked for |
| Status | **Accepted** by the user on 2026-12-29 (§8). The approved documents hold the texts. The code follows with the tasks of §6 |

## 1. Why
The build of T-030, T-042 and T-156 showed five points that no approved text settled, or settled in a way that does not work.

## 2. What changes
| # | Before | After |
|---|---|---|
| S-1 | S0b has the link "What is DevBoard?" to the README. No document gives its address, and the address of the repository would show the owner's account name to strangers | S0b has no such link |
| S-2 | "Sign in with another account" leads straight back to the same refusal, because GitHub agrees at once | It makes GitHub show its account picker (`prompt=select_account`). The ordinary sign-in stays as it is |
| S-3 | A token with wrong permissions is discarded and S1, S5 and S6 show a connection error. No text says what is stored | The sync stores nothing of what it read, the three screens show the connection error of the last sync, the connection gets no new status, and the sync does not count as a failure of its app |
| S-4 | After "Delete all data" the worker revokes its token within one tick. During a rate-limit pause no request may leave | During the pause it drops the token from memory at once and does not revoke it. The token is read-only and ends within an hour |
| S-5 | `last_full_sync_at` is the "last daily full pass" | It is the time the pass started |

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | no | — |
| UX / design system | yes | `ux-spec.md` S0b, S1, S5, S6 |
| Architecture / ADRs | yes | ADR-0002, ADR-0003, ADR-0005, ADR-0007, architecture §6 and §7 |
| Requirements / specs | yes | R-002, R-003, R-039; T-053, T-059, T-061, T-099, T-101, T-136, T-154, T-157, T-169, T-171 |
| Data / migrations | no | `apps.last_error_code` exists |
| Security / privacy | yes | S-1 keeps the owner's name from strangers. S-4 leaves a read-only token valid for at most an hour |
| Standards | no | — |

## 4. Route
Re-enter the workflow at: **design** for S-1 and S-2, **architecture** for the rest.
Reason: the earliest documents that change.

## 5. Acceptance criteria
In `specs/requirements.md`: R-002 "Choosing another account" and "No way to the owner"; R-003 "The token answer lists write access"; R-039 "The worker forgets its token" and "The token during a pause".

## 6. Tasks (draft)
- [x] Edit the approved texts
- [x] S-1 and S-2: T-171 is built; the live check is still open, in T-136
- [ ] S-3: T-053, T-157, T-059, T-061, T-154, T-099, T-101
- [ ] S-4: T-169
- [ ] S-5: T-053, T-157

## 7. Risks & rollback
- **S-2:** GitHub documents `prompt` as "Forces the account picker to appear if set to `select_account`" ([source](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), read on 2026-12-29). It was not tried with the real GitHub.
- **S-3:** on S1 the error can only appear once a sync has run, so not during the very first connection.
- **S-3, details that the user was not asked:** the app is tried again at its next slot, because otherwise every tick would queue it again; and the error goes away with the next sync that succeeds. T-157 tests both.
- **Rollback:** each item can be reverted alone. None changes stored data.

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User | **S-1 and S-2:** accepted. Source: answer "yes to both" to the two questions of T-030, passed on by the coordinator | 2026-12-29 |
| User | **S-3 and S-4:** accepted. Source: question dialog, answer "Accept both", passed on by the coordinator | 2026-12-29 |
| User | **S-5:** start of the pass. Source: question dialog, answer "Start", passed on by the coordinator | 2026-12-29 |
| Orchestrator | **No approval recorded.** No approval command was run | None |
