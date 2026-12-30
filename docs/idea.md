# App Idea

## One-sentence concept
DevBoard is a web dashboard for a solo open-source maker (or a small team) to see and manage every app they have built or are building on GitHub — roadmap, user journeys, status, releases, links and community activity — synced from each repository into one organised portfolio view, because once you ship many repos, tracking them across GitHub tabs no longer works.

## Target users
- **Primary:** an indie/open-source developer who builds many apps (dozens over time), publishes each on GitHub, and needs one place to know what is happening across all of them. Technically expert, comfortable with git, GitHub, CLI and Markdown.
- **Secondary (Assumption):** small teams or collaborators who build apps with the same AI-app-workflow and want a shared read-only portfolio view.

## Problem
- Information about each app is spread across GitHub (issues, PRs, releases, stars, contributors), repo files (README, roadmap, PRD, user journeys, workflow state) and the maker's head.
- Today the maker copes by opening many GitHub tabs, keeping ad-hoc notes, or forgetting what state each app is in; neglected issues/PRs from contributors go unanswered and releases drift.
- Evidence: the user plans to build "rất nhiều app open source" and explicitly asked for one dashboard that organises "tất cả mọi thứ" synced from git.

## Core user journeys
1. As a maker, I want to connect my GitHub account/repositories and have DevBoard import all my apps automatically, so that I don't enter data by hand.
2. As a maker, I want a portfolio overview of all apps with status (idea / building / released / maintained / archived), latest release, health (open issues, PRs waiting, last commit) and links, so that I see at a glance where attention is needed.
3. As a maker, I want an app detail page that shows its feature roadmap, user journeys, workflow stage, releases/changelog, links (repo, npm/package, live site, docs) and community activity (issues, PRs, contributors, stars over time), so that everything about one app lives in one place.
4. As a maker, I want an inbox of community contributions across all apps (new issues, PRs awaiting review, first-time contributors), so that I respond quickly and keep contributors engaged.
5. As a maker, I want data to stay in sync (scheduled + on-demand refresh, webhooks where possible), so that the dashboard is trustworthy without manual work.

## Platforms
Responsive web app; desktop browsers first (latest Chrome, Firefox, Safari, Edge), usable on mobile for quick checks.

## Brand & feel
- Adjectives: focused, trustworthy, developer-native.
- Design system: shadcn/ui + Inter + Lucide (workflow default), light and dark themes.
- Admired products (Assumption): Linear, Vercel dashboard, GitHub Projects.

## Constraints
- Open source (MIT), built by the user with the AI-app-workflow; solo maintainer.
- Integrations: GitHub API (REST/GraphQL) as primary source; repository files (README, docs/product/prd.md, roadmap, docs/ux user journeys, workflow/state.json from AI-app-workflow repos) parsed when present. Assumption: GitHub only in v1 (no GitLab).
- Auth: GitHub OAuth / GitHub App; tokens never exposed to the client or logged; least-privilege scopes (read-only by default).
- Hosting (Assumption): low-cost/free tier, self-hostable (e.g. Docker); final target decided by the user at the deployment gate.
- Must respect GitHub API rate limits (caching, conditional requests, incremental sync).
- Accessibility: WCAG 2.2 AA. Privacy: only stores repo metadata; no third-party tracking.

## Success metrics
- Import: connect GitHub and see all public repos as apps in < 2 minutes.
- Overview loads in < 2 s (p75) for 50+ apps from cached data.
- Sync freshness: data no older than 15 minutes for scheduled sync; on-demand refresh < 30 s per app.
- Maker answers community issues/PRs faster: median first response time trend visible and improving (Assumption: target < 48 h).
- Weekly active use by the maker (self-dogfooding) for 4 consecutive weeks.

## Monetization
N/A — free, open-source tool (MIT).

## Out of scope
- Writing code, editing issues or merging PRs inside DevBoard (links out to GitHub instead) in v1.
- Non-GitHub hosts (GitLab, Bitbucket) in v1.
- Multi-tenant SaaS billing, teams/permissions beyond a single owner in v1.
- Deep analytics of end-user product usage (only GitHub/community signals).

## Open questions
- Where do roadmap and user journeys come from: repo files (which paths/formats), GitHub Projects/milestones, or entered in DevBoard — or a mix?
- Single-user self-hosted vs. hosted multi-user from day one?
- Should DevBoard read AI-app-workflow `workflow/state.json` to show each app's lifecycle stage?
- Which package registries to show (npm, PyPI, Docker Hub) and which link types matter?
- Notifications (email/Slack) for new contributions — v1 or later?
