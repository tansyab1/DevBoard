# Change Proposal — architecture-stage-exceptions

| Field | Value |
|---|---|
| Author | product-manager subagent |
| Date | 2026-12-23 |
| Type | enhancement (exceptions to existing requirements) and three text clarifications |
| Status | Proposed. The user decided exceptions A, B and C; their wording awaits user review. Clarifications D, E and F were not put to the user. The edits are already in the documents (see §4) |

## 1. Why
The architecture stage found three requirements that cannot or should not hold without an exception, and three texts that conflict with the design or are unclear.

- **A. Freshness (NFR-3, FR-23).** The PRD said that data is never older than 15 minutes. In a simulation, normal use peaks at 13.2 minutes. Data passes 15 minutes if the background worker is down for about 2 minutes, or if GitHub forces a pause of about 3 minutes. No schedule can avoid that (ADR-0005, "Freshness simulation").
- **B. Private packages (FR-16).** Looking up the published version of a private repository's package would send its name to a public registry (threat T21).
- **C. Delete all data (NFR-2).** Every write had to finish within 500 ms. "Delete all data" took 1.5 to 2.9 s in a test with 100 apps left (ADR-0007).
- **D. `.env.example` (NFR-6), unconfirmed clarification.** The PRD said that the file "lists names only". The one-command start needs safe default values in it, such as `APP_URL=https://localhost`.
- **E. Outbound hosts (NFR-7), unconfirmed clarification.** The PRD allowed only the GitHub API, npm and PyPI. Sign-in also needs `github.com` for the OAuth token exchange (ADR-0006).
- **F. Network capture (FR-30), unconfirmed clarification.** The test allowed only GitHub, npm and PyPI hosts, and did not say whether browser traffic counts. The browser also loads avatars from `avatars.githubusercontent.com`, which NFR-7 does not list (ADR-0006).

## 2. What changes
| Item | Before | After |
|---|---|---|
| A. Freshness | 15 minutes or less, no exception | 15 minutes or less in normal running. Time when the worker is stopped or GitHub forces a pause does not count. The app always shows the data's true age |
| B. Private packages | Version looked up for every detected package | No lookup for private repositories. The app shows a short note instead of the version and link |
| C. Delete all data | 500 ms, like every write | Exempt from the 500 ms limit. It stays a single all-or-nothing step with a visible progress state. Every other write keeps the limit |
| D. `.env.example` (unconfirmed) | "lists names only" | "lists every name and contains no secret value" |
| E. Outbound hosts (unconfirmed) | GitHub API, npm registry, PyPI | The same, and `github.com` only for the sign-in token exchange |
| F. Network capture (unconfirmed) | No request other than to the allow-listed GitHub, npm and PyPI hosts | The server contacts only the hosts in NFR-7. The browser loads resources only from the instance and `avatars.githubusercontent.com`. Pages the owner opens do not count |

Three points of the wording go beyond the words the user was shown, and need attention in their review:
- **A:** a "pause forced by GitHub" is written as "a rate-limit response or an outage". G3 already excluded outages. A delay caused only by DevBoard's own 50% budget is not excluded in NFR-3 and FR-23.
- **B:** the registry link is left out as well as the version, because following the link would send the private name to the registry.
- **C:** no upper time limit is stated. The architecture uses 30 seconds as a design value.

One older phrase is ambiguous and was left unchanged. Goal G3 excludes "rate-limit exhaustion". That can mean GitHub's own limit, or also a delay caused only by DevBoard's 50% budget. NFR-3 and FR-23 do not exclude the second case, and the brief names only outages, pauses forced by GitHub and worker stops. The user should say which meaning G3 has.

## 3. Impact
| Area | Affected? | Details |
|---|---|---|
| PRD / product scope | yes | `docs/product/prd.md`: NFR-2, NFR-3, NFR-6, NFR-7, FR-16, FR-23, FR-30, goal G3, the data freshness metric in §6, one change line in §10. `docs/product/brief.md`: the data freshness metric |
| UX / design system | yes | `docs/design/ux-spec.md`: a private-package state in S3; the failure texts of "Delete all data" and of a purge, and the webhook help text, in S5; a stale banner in S2 that names no cause, because the UI cannot tell whether the worker is stopped. No new screen, component or token |
| Architecture / ADRs | yes | Status text only: A-AR6, A-AR8, Q-1, Q-2, Q-4 to Q-6, constraint 6 in §8 and the delete-all budget line in `architecture.md`, and one sentence in ADR-0005. This proposal does not change the technical design; the architect has updated the ADRs separately |
| Requirements / specs | no | The specification stage has not started, so no R-IDs exist. It will derive them from the new text |
| Data / migrations | no | None from this proposal. Nothing is built |
| Security / privacy | yes | B keeps private package names inside the instance. The threat model already plans this (T21, SR-12) and is unchanged. D still forbids secret values in the file. E adds one fixed host for one purpose; ADR-0006 already lists it. F names the one host the browser may load avatars from; no new host is allowed |
| Standards | departure, **pending** | No standard is changed. D departs from `standards/security.md` §1, which asks for an `.env.example` "with names only": the file would also hold safe example values, and never a secret. The departure needs the user's confirmation of D and is not approved. Once confirmed, it must be recorded in `specs/constitution.md`; if D is rejected, the example values move to the README. The exception to the write limit (C) must be recorded in `specs/constitution.md` too |

## 4. Route
Re-enter the workflow at: **product**

Reason: the PRD is the earliest approved artifact that must change.

What happened instead: the product stage was not re-entered. The orchestrator's `route` command only works from the maintenance stage, and the project was in the architecture stage. The edits were therefore applied in place, without `route` and without a new product or design gate review. The earlier product and design approvals were given for the previous wording.

## 5. Acceptance criteria
```gherkin
Scenario: Normal running
  Given 50 visible apps, a running worker and no pause forced by GitHub
  When scheduled sync runs for 2 hours
  Then no app's data gets older than 15 minutes

Scenario Outline: A stop does not count toward the 15 minutes
  Given 50 visible apps
  When <stop> lasts 10 minutes
  Then every app's age minus the length of the stop stays at 15 minutes or less
  And the displayed age equals the real time since the last sync, with the stop included

  Examples:
    | stop                       |
    | a worker stop              |
    | a pause forced by GitHub   |

Scenario: Private repository with a package
  Given an app whose GitHub repository is private and has a package name
  When DevBoard syncs the app
  Then no request goes to npm or PyPI
  And the app shows a short note without a version or registry link

Scenario: Public repository with a package
  Given an app whose GitHub repository is public and has a published package
  When DevBoard syncs the app
  Then the app shows the registry link and the latest published version

Scenario: Delete all data takes longer than 500 ms
  Given an instance with 100 apps
  When the owner confirms "Delete all data"
  Then a progress state is visible until the deletion ends
  And all data is deleted in a single step

Scenario: Delete all data fails halfway
  Given an instance with 100 apps
  When the deletion fails before it completes
  Then all data is still there
  And the owner is told that nothing was deleted

Scenario: Other writes keep their limit
  Given an instance with 200 apps
  When any write other than "Delete all data" is measured
  Then its 95th percentile is under 500 ms

Scenario: Example configuration (unconfirmed clarification)
  When `.env.example` is checked
  Then it lists every configuration name
  And it contains no secret value

Scenario: Outbound hosts (unconfirmed clarification)
  When the server sends a request to `github.com`
  Then it is the sign-in token exchange
  And a server request to a host outside the NFR-7 list is refused

Scenario: Network capture (unconfirmed clarification)
  Given a network capture during an end-to-end run of J1 to J5
  Then the server contacts only the hosts listed in NFR-7
  And the browser loads resources only from the DevBoard instance and `avatars.githubusercontent.com`
  And pages the owner opens, such as GitHub's sign-in page, are not counted
```

## 6. Tasks (draft)
- [x] Update the PRD and the brief
- [x] Update the contradicting UX texts
- [x] Update the status text in the architecture documents
- [ ] User reviews the exact wording of A, B and C
- [ ] User confirms or rejects clarifications D, E and F
- [ ] User decides what "rate-limit exhaustion" in G3 means
- [ ] Specification stage derives requirements and tests, and records exception C in `specs/constitution.md`

## 7. Risks & rollback
- **A:** a long stop leaves old data on screen. The true age is always shown, and the stale warning still appears after 30 minutes (FR-26). The figures come from a simulation, not from the built app.
- **B:** makers with public packages built from private repositories do not see the published version.
- **C:** the owner waits a few seconds. The measurement comes from one machine, with 100 apps.
- **D:** a real secret could be added to the file by mistake. The rule forbids it, and secret scanning in CI is already planned.
- **E:** one more host is reachable from the server. It is fixed, and used only for sign-in.
- **F:** GitHub sees the owner's IP address when avatars load. This is already listed as RR-5 in the threat model and still awaits the maintainer.
- **Rollback:** each item can be reverted on its own by restoring the old text in the files listed in §3. Without A or C, the current design does not meet the PRD.

## 8. Decision
| Approver | Decision | Date |
|---|---|---|
| User, in the Claude Code session | **A: "Add exception".** Described to them as: 15 minutes applies in normal running; time when the worker is stopped or GitHub forces a pause is excluded; the app always shows the data's true age | 2026-12-23 |
| User, in the Claude Code session | **B: "Skip for private".** Described to them as: private package names never leave the instance; private apps show a short note instead of a published version | 2026-12-23 |
| User, in the Claude Code session | **C: "Allow longer".** Described to them as: only "Delete all data" is exempt; it stays a single all-or-nothing step with a visible progress state; every other write keeps the 500 ms limit | 2026-12-23 |
| User | **Exact wording of A, B and C: pending their review** | Pending |
| User | **D: not put to them.** Unconfirmed clarification, awaiting their review | Pending |
| User | **E: not put to them.** Unconfirmed clarification, awaiting their review | Pending |
| User | **F: not put to them.** Unconfirmed clarification, awaiting their review | Pending |
| Orchestrator | **No approval recorded** for this change. No approval command was run | None |
