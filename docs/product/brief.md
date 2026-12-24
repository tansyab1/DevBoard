# Product Brief — DevBoard

| Field | Value |
|---|---|
| Owner | DevBoard maintainer (product owner); drafted by the product stage (BMAD analyst role) |
| Status | In review |
| Date | 2026-12-23 |
| Source | `docs/idea.md` |

## 1. Vision
A solo open-source maker who ships dozens of apps can see the whole portfolio in one place: what each app is, where it stands, what shipped, and which contributors are waiting for an answer. DevBoard does this without asking the maker to copy anything by hand, because every fact comes from git and GitHub. The maker stops running their projects from a pile of browser tabs and their memory. Community contributions get answered, releases stay on track, and no app is quietly forgotten.

## 2. Problem statement
**Who:** an indie or open-source developer with many GitHub repositories, most of them built with the AI-app-workflow, each with its own README, PRD, roadmap and workflow state.

**What:** the facts about each app are scattered:
- **GitHub:** issues, PRs, releases, stars, contributors.
- **Repo files:** README, `docs/product/prd.md`, roadmap and user-journey docs, `workflow/state.json`.
- **The maker's head.**

Nothing joins these sources across repos, so the maker can't answer basic questions quickly: "which apps are still being built?", "what did I last release, and when?", "which PRs from outside contributors are still waiting on me?"

**Current alternatives and why they fall short:**
- *Many GitHub tabs and notifications:* these show one repo at a time. The notification firehose mixes everything together and has no idea of an app's lifecycle stage, roadmap or links.
- *GitHub Projects:* you have to curate issues by hand, and it shows nothing about releases, package links, PRD journeys or workflow stage.
- *Ad-hoc notes (Notion, Markdown):* they fall out of date as soon as they are written, and duplicate what is already in git.

**Evidence:** the idea author plans to build "rất nhiều app open source" (very many open-source apps) and explicitly asked for one dashboard that organises everything, synced from git (`docs/idea.md`, Problem). Beyond that, the persona pains below are *assumptions*, recorded in §8 and in the PRD §9. They have not been validated with outside users.

## 3. Target users & personas
| Persona | Context | Goals | Pain points |
|---|---|---|---|
| **Maya, the prolific maker** (primary) | Solo indie/OSS developer. Has 10 to 60+ public repos on one GitHub account, many built with the AI-app-workflow. Expert with git, the CLI and Markdown. Checks status on a desktop and sometimes on a phone. | Know where every app stands at a glance. Answer contributors quickly. Keep releases flowing. Spend zero time on data entry. | Context is spread across tabs. Contributor issues and PRs get forgotten. Can't remember what state each app is in. Hand-kept notes go stale. |
| **Kai, the collaborator** (secondary, *Assumption*) | Works with the maker on some apps that use the same workflow. Wants to see the portfolio without being able to change anything. | See status and roadmap for shared apps. | Has to ask the maker, or dig through repos. *Served after the MVP* (read-only sharing is in the PRD's Later release plan). |

## 4. Value proposition
1. **Zero data entry, git as the source of truth.** Connect GitHub once and every repo becomes an app card. Roadmap, journeys, links and lifecycle stage come from files that already exist in the repo.
2. **Built for the portfolio, not one repo at a time.** One overview ranks apps by a transparent attention score (PRs waiting, unanswered issues, sync errors, stale releases; formula in PRD FR-8). One inbox gathers community contributions from every app.
3. **Native to the AI-app-workflow.** DevBoard reads `workflow/state.json`, PRD journeys (J-IDs) and roadmaps produced by the workflow. Each app's lifecycle stage shows with no setup. Generic tools can't do this.

## 5. Market & competitors
| Alternative | Strengths | Weaknesses | Our angle |
|---|---|---|---|
| GitHub web UI + notifications | Authoritative, free, always current | Shows one repo at a time. The notification firehose has no portfolio view and no lifecycle or roadmap concept. | Aggregate across repos, with an attention-ranked overview and inbox |
| GitHub Projects | Native boards, custom fields | You curate items by hand. No releases, package links, PRD journeys or workflow stage. | Derive everything automatically from repo files and metadata |
| Linear / Jira | Strong planning UX | Built for teams and paid. Duplicates GitHub data. Not for OSS community signals. | Free, self-hosted, OSS-focused, reads straight from git |
| Ad-hoc Notion / Markdown notes | Flexible | Stale as soon as written. All manual. | Always synced. Nothing to keep up to date. |
| OSS dashboards (e.g. repo-stats sites, OSS Insight) | Rich community analytics | Focus on analytics for one repo. No roadmap or lifecycle. Not your private working view. | A working cockpit for a maker's own portfolio, not analytics |

## 6. Success metrics (north star + guardrails)
- **North star:** the maker uses DevBoard for weekly portfolio review. **Target:** active every week for 4 consecutive weeks of self-dogfooding (from `docs/idea.md`). **Stretch** (*Assumption*, an autopilot tightening): at least 5 active days a week.
- **Supporting:**
  - **Time to first import:** connecting GitHub to seeing every selected public repo as an app takes under 2 minutes (for up to 100 repos).
  - **Overview load time:** under 2 s at p75 with 50+ apps, served from cached data.
  - **Data freshness:** at least 99% of scheduled checks find every healthy app synced within 15 minutes while up to 10% of the apps are failing or recovering, excluding full and partial GitHub outages, pauses forced by GitHub and time when the background worker is stopped. An on-demand refresh of one app finishes in under 30 s.
  - **Response time to contributors:** median time to the maker's first reply on community issues and PRs is shown in DevBoard and trends down. Target: under 48 h (*Assumption*).
- **Guardrails:**
  - **Sync reliability:** sync job failure rate below 2% per week.
  - **Rate limits:** GitHub secondary-rate-limit errors stay at 0 in normal operation, and DevBoard never uses more than 50% of the hourly primary API budget.
  - **Token safety:** zero incidents of a token exposed to the client or written to logs.
  - **Accessibility:** zero serious or critical axe violations.

## 7. MVP boundary
- **In:**
  - Self-hosted single-owner instance (Docker), signed in with GitHub.
  - Read-only GitHub connection that imports the selected repos as apps.
  - Portfolio overview with derived status, latest release, health signals and links.
  - App detail page with roadmap, journeys, workflow stage, releases, links and community activity, parsed from conventional repo files with GitHub fallbacks.
  - Cross-app community inbox.
  - Scheduled sync, on-demand sync and webhook sync, with a freshness indicator.
  - Light and dark themes. WCAG 2.2 AA.
- **Out:**
  - Writing to GitHub: no commenting, merging or issue editing. DevBoard links out instead.
  - GitLab and Bitbucket.
  - Repositories owned by a GitHub organisation. Only the maker's personal account is supported.
  - Hosted multi-tenant SaaS, teams, roles and billing.
  - Email or Slack notifications.
  - Editing roadmaps or journeys inside DevBoard.
  - Analytics on end users of the apps.
  - Package registries other than npm and PyPI.
  - Shared read-only portfolio for collaborators (a later release).

## 8. Risks & assumptions
| Assumption / risk | Impact | How we validate / mitigate |
|---|---|---|
| *Assumption:* the maker's repos mostly follow AI-app-workflow file conventions, so roadmap and journeys can be parsed | High | Use the documented path conventions plus GitHub milestones as a fallback. Show raw Markdown when parsing fails. Show "not found" states that name the file paths DevBoard looked for. |
| GitHub API rate limits block a full portfolio sync | High | Conditional requests (ETag), GraphQL batching, incremental sync, webhooks, and a budget cap of 50% of the hourly limit. Covered by NFRs and the architecture stage. |
| GitHub tokens leak (client, logs, DB dump) | High | Server-side only, encrypted at rest, least-privilege read-only permissions, ASVS L2 controls (PRD NFR-5/NFR-6). Threat model in the architecture stage. |
| *Assumption:* there is one owner per instance (self-hosted) for the MVP | Med | Single-owner authorisation model. Multi-user is deferred and recorded in the PRD release plan. |
| *Assumption (corrected):* GitHub exposes star history as daily counts (`/stargazers/history`, Metadata read). GitHub announced that the stargazer list with timestamps will be limited to admins and collaborators from July 2026 (effective date not confirmed). | Low | Backfill the daily counts within the 50% rate-limit budget (PRD FR-18). Until it completes, history is labelled "partial". Forks, issues and contributors trends start at the first sync. |
| Solo maintainer capacity: scope creep stalls the MVP | High | Tight MVP of 5 journeys with explicit non-goals. Everything else goes to the Later release. |
| *Assumption:* the target of under 48 h to first response is meaningful for a solo maker | Low | Show the trend first. Revisit the target after 4 weeks of dogfooding. |
