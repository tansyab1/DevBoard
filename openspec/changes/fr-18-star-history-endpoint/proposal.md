# Change Proposal — fr-18-star-history-endpoint

| Field | Value |
|---|---|
| Author | product-manager subagent |
| Date | 2026-12-23 |
| Type | tech change (data source of an existing requirement) |
| Status | Proposed. The approach is decided; the wording awaits user review. The edits are already in the documents (see §4) |

## 1. Why
FR-18 read past stars from GitHub's stargazer list (`GET /repos/{owner}/{repo}/stargazers`). A read-only DevBoard can no longer rely on that list:

- GitHub announced on 2026-06-30 that the list will be limited to admins and collaborators, and that some users may get empty responses or `403` ([changelog][1]). The API reference dates the restriction to July 2026 ([starring][3]); the effective date is not confirmed.
- GitHub's permissions page lists the endpoint under Contents, access **write** ([permissions][2]). It also notes that another permission may apply. The restriction to admins and collaborators holds either way.
- DevBoard is approved as read-only (FR-2, NFR-6). The architecture gate review reported the conflict as Finding 1 (`docs/reports/gates/architecture.md`).

GitHub offers a separate star-history endpoint, `GET /repos/{owner}/{repo}/stargazers/history`. It is listed under Metadata, access **read** ([permissions][2]).

## 2. What changes
| Topic | Before | After |
|---|---|---|
| Source | Stargazer list with `starred_at` timestamps | Star-history endpoint with star counts per day |
| Permission | Assumed to work read-only; it does not | Metadata read |
| Coverage | At most 5,000 stargazers per repository | The repository's whole history, no cap |
| "Partial history" label | Shown for repositories above the cap | Shown while the backfill is incomplete or after it has failed |
| Empty or all-zero answer | Not covered | A failed backfill if the repository has stars, never zero stars |
| Totals that differ | Not covered | The chart says so if the history total differs from the current star total, read at the same moment. A star that arrives during the backfill is not a difference |
| Precision | Exact time of each star | Day only, on GitHub's calendar, which may not match UTC |
| Personal data | The list identifies who starred | No stargazer identity is requested or stored |

Unchanged: priority (Should), journey (J3), daily snapshots, the data-table alternative and the 50% rate-limit budget.

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | yes | `docs/product/prd.md`: FR-18, its assumption in §9, one change line in §10. `docs/product/brief.md`: one risk row. Scope is the same |
| UX / design system | yes | `docs/design/ux-spec.md`: text for the "Partial history" explanation and the differing-totals note on the Trends tab. `docs/design/accessibility.md`: chart summary example. No new screen, component or token |
| Architecture / ADRs | yes | Done on 2026-12-23. ADR-0005, ADR-0002 and `architecture.md` (FR-18 row, Q-1) use the endpoint and refer to this proposal. The wording change asked for in `architecture.md` Q-4 is applied: the history is compared with the current star total, read at the same moment |
| Requirements / specs | no | The specification stage has not started, so no R-IDs exist. It will derive them from the new FR-18 |
| Data / migrations | no | Nothing is built. The planned tables `star_history_days` and `star_backfills` are in the architecture |
| Security / privacy | yes | Lower exposure: no write permission and no stargazer identities. This change did not review or edit the threat model |
| Standards | no | None changed |

## 4. Route
Re-enter the workflow at: **product**

Reason: the PRD is the earliest approved artifact that must change.

What happened instead: the product stage was not re-entered. The orchestrator's `route` command only works from the maintenance stage, and the project was in the architecture stage. The edits were therefore applied in place, without `route` and without a new product or design gate review. The earlier product and design approvals were given for the previous wording.

## 5. Acceptance criteria
```gherkin
Scenario: Past stars are filled in
  Given a fixture repository with 120 stars spread over several weeks
  When the backfill completes
  Then the daily increases of the cumulative star series match the fixture's daily counts
  And the chart shows no "partial history" label

Scenario: The backfill is running or has failed
  Given a repository whose backfill is not complete
  When the owner opens the star chart
  Then the chart starts at the first sync
  And it shows a "partial history" label

Scenario: GitHub returns no history for a repository that has stars
  Given a repository with 120 stars
  When the endpoint returns an empty or all-zero history
  Then the backfill is marked as failed
  And the chart does not show zero stars

Scenario: The totals differ
  Given a current star total of 120, read together with the history
  When the completed history adds up to 118
  Then the chart says that the totals differ

Scenario: A star arrives during the backfill
  Given a backfill in progress
  When the repository gets a new star before the backfill completes
  Then the chart does not report a difference because of that star

Scenario: The rate-limit budget is reached
  Given a backfill in progress
  When the rate-limit budget is reached
  Then the backfill pauses and resumes later

Scenario: No stargazer identity
  When a backfill runs
  Then no request goes to the stargazer list
  And no login or user ID from a star is stored
```

## 6. Tasks (draft)
- [x] Update FR-18 and its assumption in the PRD, and the risk row in the brief
- [x] Update the UX and accessibility text
- [ ] User reviews the exact wording
- [x] Architect updates the FR-18 row and Q-1 in `architecture.md`, and the ADR-0005 text that describes the old PRD
- [ ] Specification stage derives requirements and tests from the new FR-18
- [ ] Before the first release, call the endpoint once with a real read-only installation, for a public and a private repository

## 7. Risks & rollback
- **Not tested live.** The endpoint's behaviour is known only from GitHub's documentation. If it fails in practice, the chart starts at the first sync with the "partial history" label, and daily snapshots continue.
- **Day boundaries.** GitHub does not guarantee that days align with UTC, so a star may appear one day off.
- **Totals may differ.** GitHub does not say whether the history leaves out removed stars. The chart shows the difference and does not scale the data.
- **Rollback:** revert the edits to the four documents listed in §3. The old wording cannot be built with a read-only App, so a rollback also needs another choice, such as no backfill.

Sources: [changelog][1], [permissions][2], [starring][3]

[1]: https://blog.github.com/changelog/2026-06-30-upcoming-access-restrictions-to-public-api-endpoints-and-ui-views/
[2]: https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
[3]: https://docs.github.com/en/rest/activity/starring

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User, in the Claude Code session | **Approach chosen:** "Use star-history endpoint". It was described to them as: use `/stargazers/history`, read access to metadata only, past history stays, and FR-18's acceptance text gets rewritten to match what the endpoint returns | 2026-12-23 |
| User | **Exact wording: pending their review.** They have not seen it | Pending |
| Orchestrator | **No approval recorded** for this change. No approval command was run | None |
