# UX Specification — DevBoard

| Field | Value |
|---|---|
| Owner (UX) | Design stage, BMAD UX designer role (autopilot). DevBoard maintainer is the product owner. |
| Status | In review |
| Inputs | `docs/product/prd.md` (J1–J5, FR-1…FR-30, NFR-1…NFR-14), `docs/product/brief.md`, `docs/idea.md`, `docs/reports/gates/product.md` |
| Design files | Code-first. Tokens in `design/tokens.json`; the system is in `docs/design/design-system.md`; accessibility is in `docs/design/accessibility.md`. No Figma file. |

**Autopilot design assumptions.** No user was available, so these decisions are recorded here for the PO to revise:

- **A-UX1.** Desktop-first, with a persistent left `Sidebar` at ≥ 1024 px. At 768–1023 px it is a 48 px icon rail, and expanding it opens the full navigation as a left `Sheet` over the content. Below 768 px there is no sidebar or navigation `Sheet`: `BottomTabBar` is the primary navigation (PRD NFR-12: usable on mobile for quick checks).
- **A-UX2.** The overview is a dense **table** at ≥ 768 px and a single-column **card list** below 768 px. Both show every FR-5 field at every width. It is not a card grid: the maker scans and compares 50–200 rows, so a table fits better (anti-goal: uniform card grids).
- **A-UX3.** App detail uses **tabs** (Overview · Releases · Community · Trends). Each tab is its own URL segment, so it can be shared and survives a reload (FR-8 URL-state principle).
- **A-UX4.** Onboarding is a 3-step linear flow (Connect → Choose scope → Import). Import settings (fork/archived toggles, FR-3) come before import starts.
- **A-UX5.** GitHub avatars load in the browser from `avatars.githubusercontent.com` at a fixed size, with an initials fallback. If the architecture stage chooses a same-origin image proxy, the design does not change. See §6 "Avatars and external images", which addresses the accepted minor finding in `docs/reports/gates/product.md`.
- **A-UX6.** Every table row's primary action opens DevBoard's own detail view. Every GitHub item (issue, PR, release) links out in a new tab with an external-link icon and "(opens GitHub)" in its accessible name. PRD NG1 means there are no write actions.
- **A-UX7.** There is no usability testing with real participants in autopilot. §8 lists the planned validation, and that validation has not been run.
- **A-UX8.** Images inside repo Markdown are not loaded in the MVP; they render as links. The only external image host is `avatars.githubusercontent.com`. Architecture confirms this in the CSP `img-src` (see §6 "Untrusted content display" and "Avatars and external images").
- **A-UX9.** Hiding an app needs no confirmation, because it is fully reversible. It applies at once and offers Undo in a 10 s toast; Settings › Apps is the way back with no time limit. Purge stays behind an `AlertDialog` (FR-4).
- **A-UX10.** After a purge only the repository ID is kept (FR-4), so DevBoard no longer knows the name. The Hidden apps list shows "Purged repository" plus the ID and the state "Purged": no old name and no purge date, because neither is stored.
- **A-UX11.** After "Delete all data" succeeds the session is gone too, so the owner lands on S0 with a confirmation and the GitHub App uninstall link (FR-28).
- **A-UX12.** Overview rows have a minimum height of 48 px (compact) or 56 px (comfortable) and grow with their content, because a description line does not fit in a 36 px row and FR-5 requires it at every width. Below 1440 px the shortest compact row measured 53 px. Single-line tables stay at 36 px.
- **A-UX13.** The attention-score breakdown is a `Popover` opened by click, tap or Enter, not a hover tooltip, so its links and full list are reachable by everyone. This departs from the literal word "tooltip" in FR-8 of the PRD; the content is the same. The specification must write the FR-8 scenarios for a popover (opened by click, tap or Enter; closed by Esc). The product owner can confirm or reverse this.
- **A-UX14.** Only single-line, fixed-height bars are sticky. The Overview toolbar scrolls away with the page; `/` and `⌘K` bring search back from anywhere.

## 1. UX principles
Derived from the brand attributes **focused, trustworthy, developer-native** (see `design-system.md` §1).

1. **Attention first, everything else one click away.** The default view answers "where do I act now?" (attention score, FR-8). Detail is progressive: row → app detail → GitHub.
2. **Show provenance and freshness, always.** Every derived fact says where it came from ("from ROADMAP.md", "set in .devboard.yml") and how fresh it is ("synced 4 min ago"). Trust comes from visible sources, not polish.
3. **Status is text + icon + colour, never colour alone.** Every status, health and freshness signal carries a label and a Lucide icon. Colour only reinforces it.
4. **Never a dead end.** Every empty, error and stale state names the cause and offers the next action (retry, clear filter, open settings, open GitHub).
5. **Keyboard-native density.** Dense but readable tables, `⌘K` command palette, `/` to search, `g o` / `g i` go-to shortcuts. Developers work at the speed of the keyboard.

## 2. Information architecture
```
DevBoard
├── /sign-in                         S0  Sign in with GitHub (public)
│   └── /access-denied               S0b Non-owner account (FR-1)
├── /onboarding                      S1  First-run: Connect → Scope → Import (J1)
│   ├── ?step=connect                    GitHub App install, read-only permission summary (FR-2)
│   ├── ?step=scope                      Fork / archived toggles, repo count preview (FR-3)
│   └── ?step=import                     Progress n of N, result (FR-3)
├── /  (Overview)                    S2  Portfolio table, sort/filter/search in URL (J2)
│   └── ?sort=&status=&attention=&q=&view=
├── /apps/:owner/:repo               S3  App detail (J3)
│   ├── /                (Overview tab)  Roadmap · Journeys · Workflow stage · Links · Packages
│   ├── /releases        (Releases tab)  10 latest releases (FR-15)
│   ├── /community       (Community tab) Issues/PRs, contributors, response time (FR-17, FR-22)
│   └── /trends          (Trends tab)    Stars/forks/issues/contributors over time (FR-18)
├── /inbox                           S4  Cross-app community inbox (J4)
│   └── ?app=&type=&first=&dismissed=
├── /settings                        S5  Settings
│   ├── /sync                            Interval, rate-limit budget, webhooks status (FR-23, FR-25, FR-27)
│   ├── /apps                            Visible apps (hide) and hidden apps (unhide, purge) (FR-4)
│   ├── /appearance                      Theme (FR-29), table density, single-key shortcuts
│   └── /account                         GitHub connection, sign out, sign out everywhere, delete all data (FR-28)
├── Sync center (Sheet, global)      S6  Freshness per app, refresh all, errors (J5, FR-24, FR-26)
├── Command palette (Dialog, ⌘K)     S7  Jump to app, go to screen, refresh, hide app, toggle theme
└── /404, global error               S8  Not found / unexpected error
```
Primary navigation (`Sidebar` at ≥ 768 px, `BottomTabBar` below): **Overview**, **Inbox** (with count badge), **Settings**. Global top bar at ≥ 768 px: page title and breadcrumb, search trigger (`⌘K`), freshness indicator (opens S6), "Refresh all", theme toggle, and the owner avatar menu (keyboard shortcuts, sign out). Below 768 px the top bar keeps the title, search and freshness; "Refresh all" is in S6, the theme in Settings › Appearance, and sign out in Settings › Account.

## 3. User flows
For each PRD journey: the happy path plus the key alternative and error paths.

### J1 — Connect GitHub and import apps
```mermaid
flowchart LR
  A[S0 Sign in with GitHub] --> B{Owner account?}
  B -->|no| X[S0b Access denied: no session, sign in with another account]
  B -->|yes, first run| C[S1 Connect: install GitHub App, read-only summary]
  B -->|yes, returning| O[S2 Overview]
  C --> D{Install completed?}
  D -->|cancelled / failed| C2[Inline error + Retry install + help link]
  D -->|ok| E[S1 Scope: all or selected repos, forks off, archived on]
  E --> F[S1 Import: progress n of N, live region]
  F --> G{Result}
  G -->|all imported| O
  G -->|some failed| H[Partial: imported count + failed list + Retry failed]
  G -->|0 repos granted| I[Empty: no repos granted, link to adjust GitHub App access]
  H --> O
  O --> P[Hide app: S2 row menu, S3 header menu, S7 command or S5 Apps]
  P --> P1{Saved?}
  P1 -->|yes| P2[App leaves overview, inbox and sync; toast with Undo]
  P1 -->|no| P3[App stays visible; error toast with Retry]
  P2 -->|Undo within 10 s| O
  P2 -->|later| P4[S5 Settings › Apps: Hidden apps]
  P4 -->|Unhide| P5[App restored and synced]
  P4 -->|Purge data| P6[AlertDialog confirm, then only the repo ID is kept]
  P6 -->|Unhide and re-import| P5
  O --> Q[S5 Account: sign out / sign out everywhere / delete all data with typed confirmation]
```

### J2 — Portfolio overview
```mermaid
flowchart LR
  A[S2 Overview, sorted by attention desc] --> B{Data state}
  B -->|loading| L[Skeleton rows, header and toolbar interactive]
  B -->|no apps| E[Empty: no visible apps, Import repos / Show hidden apps]
  B -->|stale > 30 min| S[Stale banner + cached data + Refresh all]
  B -->|ok| C[Scan table: status, attention, release, health, links]
  C --> D[Sort / filter status / search, URL updates]
  D --> F{Results?}
  F -->|none| G[Empty: no matches, Clear search / Clear filters]
  F -->|some| C
  C --> H[Activate attention score: Popover breakdown]
  C --> I[Open row: S3 App detail]
  C --> J[Open external link: GitHub / live site / package]
  C --> K[Row menu: all links, Refresh app, Hide app with Undo]
```

### J3 — App detail
```mermaid
flowchart LR
  A[S3 Header: name, status + source, topics, stars, links] --> B[Overview tab]
  B --> R{Roadmap source found?}
  R -->|yes| R1[Rendered roadmap + 'from path' label]
  R -->|no| R2[Empty: lists the 5 sources checked]
  B --> J{Journeys parseable?}
  J -->|table| J1[Structured journeys table]
  J -->|not a table| J2[Sanitised Markdown fallback + note]
  J -->|no file| J3[Empty: paths checked]
  B --> W{workflow/state.json?}
  W -->|valid| W1[Stage timeline]
  W -->|invalid / > 1 MB| W2[Warning callout, section hidden]
  W -->|absent| W3[No workflow section]
  A --> T[Releases / Community / Trends tabs]
  T --> T1{Trends history}
  T1 -->|partial backfill| T2[Chart + 'partial history' label + table view]
  A --> Y[.devboard.yml invalid: parse warning callout in header]
  A --> M[More actions menu: Hide app, then S2 with Undo toast]
  A --> Z{App available?}
  Z -->|hidden| Z1[S8 hidden variant: Unhide app]
  Z -->|unknown| Z2[S8 not found: Go to overview]
```

### J4 — Community inbox
```mermaid
flowchart LR
  A[S4 Inbox, longest waiting first] --> B{Items?}
  B -->|0| C[Positive empty: All caught up + last synced time]
  B -->|some| D[Filter by app / type / first-time, URL updates]
  D --> E{Matches?}
  E -->|0| F[Empty: no items match, Clear filters]
  E -->|some| G[Item: type icon, title, app, author + first-time badge, waiting time]
  G --> H[Open on GitHub, new tab, inbox_item_opened]
  G --> I[Dismiss until new activity, Undo toast]
  A --> K[Response time panel: median 30 / 90 d vs 48 h target, text + chart]
  A --> X[Error: inbox failed to load, Retry; cached items kept if present]
```

### J5 — Sync and freshness
```mermaid
flowchart LR
  A[Top bar freshness: synced n min ago] --> B{State}
  B -->|fresh ≤ 30 min| B1[Neutral text + check icon]
  B -->|stale > 30 min| B2[Warning chip + stale banner on data screens]
  B -->|error| B3[Error chip: n apps failed]
  A --> C[Open S6 Sync center Sheet]
  C --> D[Refresh all / Refresh one app]
  D --> E[Row shows Syncing… with progress, button disabled, aria-busy]
  E --> F{Result}
  F -->|ok| G[Toast, announced once: Synced app in 12 s]
  F -->|error| H[Error row: reason + Retry; toast persists until dismissed]
  F -->|rate limited| I[Deferred: budget 50% reached, resumes at time; no retry button]
  C --> J[Settings › Sync: interval, budget meter, webhook status]
```

## 4. Screen inventory
States: D = default, L = loading, E = empty, Er = error, P = partial/stale. ✓ = designed in §5.

| Screen ID | Name | Journeys | Primary action | States designed (default/loading/empty/error/partial) | Breakpoints |
|---|---|---|---|---|---|
| S0 | Sign in | J1 | Sign in with GitHub | D ✓ (plus "all data deleted" notice) / L ✓ (redirecting) / E n/a (no data) / Er ✓ (OAuth failed) / P n/a | 320 / 768 / 1024 / 1440 |
| S0b | Access denied | J1 | Sign in with another account | D ✓ / L n/a / E n/a / Er ✓ (is the error state) / P n/a | 320 / 768 / 1024 / 1440 |
| S1 | Onboarding (Connect → Scope → Import) | J1 | Install GitHub App · Start import | D ✓ / L ✓ / E ✓ (0 repos granted) / Er ✓ (install failed, import failed) / P ✓ (some repos failed) | 320 / 768 / 1024 / 1440 |
| S2 | Portfolio overview | J1, J2, J5 | Open app needing attention · Hide app | D ✓ / L ✓ / E ✓ (no apps; no matches) / Er ✓ / P ✓ (stale; per-app sync error) | 320 / 768 / 1024 / 1440 |
| S3 | App detail (4 tabs) | J1, J3, J5 | Open repo / scan roadmap · Hide app | D ✓ / L ✓ / E ✓ (per section) / Er ✓ (load failed; not found or hidden via S8; section parse warnings) / P ✓ (partial star history; registry lookup failed; private package not checked) | 320 / 768 / 1024 / 1440 |
| S4 | Community inbox | J4 | Open item on GitHub | D ✓ / L ✓ / E ✓ (all caught up; no matches) / Er ✓ / P ✓ (stale; some apps failed) | 320 / 768 / 1024 / 1440 |
| S5 | Settings (Sync · Apps · Appearance · Account) | J1, J2, J5 | Save interval · Hide · Unhide · Purge · Delete all data | D ✓ / L ✓ / E ✓ (no visible or hidden apps; webhooks not configured) / Er ✓ (save, hide, purge, sign out everywhere or delete failed; budget unavailable) / P ✓ (budget near limit) | 320 / 768 / 1024 / 1440 |
| S6 | Sync center (Sheet) | J5 | Refresh all / retry failed | D ✓ / L ✓ (syncing) / E ✓ (no apps) / Er ✓ (failures list) / P ✓ (deferred by rate limit) | 320 / 768 / 1024 / 1440 |
| S7 | Command palette (Dialog) | J1, J2, J3, J4, J5 | Jump to app or action | D ✓ / L ✓ / E ✓ (no results) / Er ✓ (search unavailable falls back to commands) / P n/a | 320 / 768 / 1024 / 1440 |
| S8 | Not found / hidden app / global error | all | Go to Overview / Unhide / Retry | D ✓ (is the error state) / L n/a / E n/a / Er ✓ / P n/a | 320 / 768 / 1024 / 1440 |

**FR traceability.** Each row names the UI that satisfies the requirement and where its states are specified.

| FR | Screen → element |
|---|---|
| FR-1 | S0 sign-in button; S0b access denied |
| FR-2 | S1 Connect permission list; S5 Account "Manage on GitHub" |
| FR-3 | S1 Scope switches and count preview; S1 Import progress |
| FR-4 | **Hide:** S2 `AppActionsMenu` (table row and card), S3 header `AppActionsMenu`, S7 "Hide this app", S5 Apps › Visible apps. **Unhide / purge:** S5 Apps › Hidden apps; S8 hidden variant. Rules in §6 "Hide, unhide and purge" |
| FR-5 | S2 table and `AppCard`; the field-by-width table in S2 |
| FR-6 | `StatusBadge` on S2 and S3 |
| FR-7 | S3 status source note, links row and parse warning; S2 `.devboard.yml` source text and links |
| FR-8 | S2 sort `Select`, sortable headers, status filter, URL state; `AttentionScore` breakdown |
| FR-9 | `NeedsAttentionBadge` on S2; `AttentionStrip` count and filter |
| FR-10 | S2 search input and no-matches state |
| FR-11 | S3 header |
| FR-12 | S3 Overview tab › Roadmap |
| FR-13 | S3 Overview tab › User journeys |
| FR-14 | S3 Overview tab › Workflow stage (`StageTimeline`) |
| FR-15 | S3 Releases tab |
| FR-16 | S3 Overview tab › Packages; S2 package link |
| FR-17 | S3 Community tab |
| FR-18 | S3 Trends tab |
| FR-19 | S4 item list, `InboxItem`, `FirstTimeBadge` |
| FR-20 | S4 filters, order, "All caught up" |
| FR-21 | S4 Dismiss, Undo, "Show dismissed" |
| FR-22 | S4 Response time card (portfolio); S3 Community stat row (per app) |
| FR-23 | S5 Sync › interval; S6 per-app age |
| FR-24 | S6 Refresh / Refresh all; S2 row menu and S3 header Refresh |
| FR-25 | S5 Sync › webhooks status |
| FR-26 | `FreshnessIndicator` (top bar, S2, S3, S6); stale banner; S6 failures |
| FR-27 | S5 Sync › `BudgetMeter`; S6 deferred state |
| FR-28 | Owner menu and S5 Account: sign out; S5 Account: sign out everywhere, delete all data; S0 signed-out-everywhere and deleted notices |
| FR-29 | Top bar theme menu; S5 Appearance; S7 "Toggle theme" |
| FR-30 | No UI by design. Events fire from S0 (`session_started`), S1, S2, S4 and S6 |

## 5. Screen specs

### App shell (shared by S2–S8)
- Purpose: primary navigation, global search, freshness and account access on every signed-in screen.
- Layout: shadcn `Sidebar` (collapsible="icon", 240 px expanded / 48 px rail) + `SidebarInset`. The top of the sidebar holds the logo: the horizontal logo when it is open, the symbol in the rail (DS §6). A sticky 48 px top bar holds `Breadcrumb`, the search trigger (`Button` variant outline, `kbd` "⌘K"), the `FreshnessIndicator` (custom, opens S6, and reads "Importing 37 of 100" while an import runs), "Refresh all" (`Button` variant ghost with icon `refresh-cw`), the theme toggle (`DropdownMenu`) and the owner `Avatar` menu. Content max width is 1440 px with a `space.page-gutter` gutter.
- Components used: `Sidebar`, `Breadcrumb`, `Button`, `DropdownMenu`, `Avatar`, `Tooltip`, `Sheet`, `Command`, `Sonner`, `Badge`, `Kbd`, custom `FreshnessIndicator`, `BottomTabBar`, `RouteProgress`, `ShortcutDialog` (DS §7).
- Responsive: ≥ 1024 the sidebar is expanded (the user can collapse it to the rail; persisted in a cookie, see "Display settings" in §6). 768–1023 always shows the 48 px rail; its expand button (or ⌘B) opens the 240 px navigation as a left `Sheet` over the content, which closes on navigation, Esc or outside click. < 768 has no sidebar and no navigation `Sheet`: `BottomTabBar` (Overview, Inbox with count, Settings; 56 px high plus safe-area padding) is fixed at the bottom, and the top bar shows the title, a search icon button and the freshness icon button (44 px, with accessible names).
- Content: nav labels "Overview", "Inbox", "Settings"; the Inbox count badge is hidden at 0 and reads "99+" above 99. In the rail the badge is a dot, with the number in the tooltip and in the name of the link.
- Interactions: "Refresh all" starts the sync and shows "Syncing…" in the freshness indicator; navigation shows `RouteProgress` after 300 ms.
- States: L = the shell renders at once, with a `Skeleton` in place of the count badge and freshness text; Er = if freshness can't be read, the indicator says "Sync status unavailable" and still opens S6; P = stale, failed or importing, shown by the indicator.
- Accessibility: skip link "Skip to main content" first in the tab order. The logo is an image with the name "DevBoard"; it is not a link and not in the tab order. Landmarks are `header` (top bar), `nav` (label "Primary": the sidebar or `BottomTabBar`, only one of which is rendered at a time), `main`. Focused elements are never obscured (2.4.11): each screen's sticky bars and the scroll padding derived from them are listed in `accessibility.md` §2.

### S0 — Sign in
- Purpose: authenticate the configured owner (FR-1).
- Layout: a split 5/7 grid at ≥ 1024. The left is the sign-in panel (the horizontal logo, `display` headline "Your whole portfolio, synced from git.", one paragraph, the primary `Button` lg "Sign in with GitHub" with the neutral Lucide `log-in` icon; Lucide no longer ships brand icons and the text already names GitHub). The right is a static, token-rendered **product preview** (a miniature overview table with three status rows) on a `muted` surface with a subtle 1px dot-grid texture: atmosphere from the product itself, not a gradient blob. < 1024: single column, preview hidden.
- Components used: `Button`, `Card`, `Alert` (error, info).
- Content: microcopy under the button: "Read-only access. DevBoard never writes to GitHub." Error copy: "GitHub sign-in didn't complete. Try again — if it keeps failing, check that the GitHub App is installed for this instance."
- Interactions: on click the button shows a loading state ("Redirecting to GitHub…", spinner, `aria-busy`), with a 150 ms press scale of 0.98.
- States: L = button loading; Er = `Alert` variant destructive above the button; after "Delete all data" (`?deleted=1`), an `Alert` variant info above the button: "All DevBoard data was deleted. To disconnect fully, uninstall the GitHub App in your GitHub settings." with the link "Open GitHub App settings (opens GitHub)" (FR-28, A-UX11). After "Sign out everywhere" (`?signedOut=all` together with the notice cookie that the server sets for 60 seconds; without the cookie S0 shows no notice), the same `Alert` variant info says "You're signed out everywhere. Every DevBoard session has ended." (FR-28). Focus moves to that alert in both cases.
- Responsive: 320 has a 16 px gutter and a full-width button (44 px high); 768 is a centred 480 px column; 1024/1440 use the split layout.
- Accessibility: `h1` is the headline. The preview is `aria-hidden` (decorative). The button has a visible label.

### S0b — Access denied
- Purpose: a non-owner GitHub account is denied and no session is created (FR-1).
- Layout: a centred 480 px `Card` with the icon `shield-x`, `h1` "This DevBoard belongs to another account", body "You signed in as **@login**. Only the instance owner can use it.", primary "Sign in with another account". There is no other link: the address of the repository would show the owner's account name to strangers.
- Components used: `Card`, `Button`, `Avatar`.
- Content: as in Layout; no reason is given beyond "another account", so nothing about the owner leaks.
- Interactions: the primary button restarts GitHub sign-in, makes GitHub show its account picker, and shows the same loading state as S0. The button on S0 does not ask for the picker.
- States: this screen is itself the error state.
- Responsive: the card is full width minus the gutter at 320; otherwise centred.
- Accessibility: `main` > `h1`; focus moves to the `h1` on load.

### S1 — Onboarding (Connect → Scope → Import)
- Purpose: J1. Install the read-only GitHub App, choose scope and import with progress (FR-2, FR-3).
- Layout: a centred 640 px column with a 3-step `Stepper` (custom, built on an `ol`, step n of 3 shown as text) at the top, and one `Card` per step. The eye goes to the step title first, the primary action second and the permission list third.
  - **Connect:** a permission summary list, each row with a `lock` icon and "Read" `Badge`: Metadata, Contents, Issues, Pull requests (FR-2). Below it, the text "DevBoard reads repositories owned by your personal GitHub account. Organisation repositories aren't supported." Primary "Install GitHub App (read-only)". Secondary "Why these permissions?" opens a `Collapsible`.
  - **Scope:** a radio group (`RadioGroup`): "All repositories" / "Only selected repositories (chosen on GitHub)". `Switch` "Include forks" (off) and `Switch` "Include archived repositories" (on). A live count preview: "42 repositories will be imported (3 forks excluded)". Primary "Start import", secondary "Back" (`Button` ghost, before the primary in the tab order).
  - **Import:** a `Progress` bar plus text "Importing 37 of 100 repositories" (polite live region, announced every 10 items and at completion), and a scrolling list of the last 5 imported repos with status icons. When done, primary "Open overview" and a summary "100 apps imported in 1 min 12 s. Star history is backfilling in the background."
- Components used: `Card`, `Button`, `RadioGroup`, `Switch`, `Label`, `Progress`, `Badge`, `Collapsible`, `Alert`, `Skeleton`.
- Content: empty copy (0 repos granted): "No repositories were shared with DevBoard. Adjust the GitHub App's repository access, then come back." with button "Open GitHub App settings" (external). Error copy (install failed): "The GitHub App installation didn't finish. Retry, or install it from GitHub and return here." Partial copy: "96 of 100 imported. 4 repositories failed: [list with reason]." with "Retry failed".
- States: L = on return from GitHub the Connect card shows "Checking the installation…" with the button loading, and the Scope count is an inline `Skeleton`; E = 0 repos granted; Er = install failed (copy above), or the App has too much access: "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub." with a link to the App settings, or the last sync got a token with wrong permissions: "DevBoard couldn't connect to GitHub" with the same link, or the import stopped: `Alert` destructive "The import stopped after 37 of 100 repositories. The imported apps are safe. [Resume import]"; P = some repositories failed.
- Interactions: the count preview updates 200 ms after a toggle change (`Skeleton` inline while it is computing). "Back" on Scope returns to Connect, which then shows "GitHub App installed" and "Continue"; the scope choices are kept. The Import step has no Back, because the import has started; after an import, scope changes are made in Settings and on GitHub. Leaving during import is allowed: import continues server-side and the top bar `FreshnessIndicator` shows "Importing 37 of 100" at every width.
- Responsive: at 320 the stepper shows only "Step 2 of 3 · Scope" text, cards are full-bleed with a 16 px padding, and the buttons are full-width, primary first, at the end of the card (in the page flow, not sticky). ≥ 768 shows the full stepper with labels.
- Accessibility: `h1` "Set up DevBoard" > `h2` per step. Focus moves to the step `h2` on step change. `Progress` has `aria-valuenow` and a text equivalent. Switches have visible labels and descriptions linked by `aria-describedby`.

### S2 — Portfolio overview
- Purpose: J2. See every app and where to act (FR-5…FR-10, FR-26), and hide apps that don't matter (J1, FR-4).
- Layout (≥ 1024), top to bottom:
  1. **Page header row:** `h1` "Overview" + app count ("48 apps") at left; at right the freshness line "Synced 4 min ago" (muted text).
  2. **Attention strip** (`AttentionStrip`): not a uniform KPI-card row. One horizontal band with a large `3xl` tabular numeral "7 apps need attention" (`circle-alert` icon + text) dominating the left 40%, then three smaller inline stats separated by vertical dividers: "12 PRs awaiting review", "9 unanswered issues", "2 sync errors". "Apps need attention" links to `/?attention=true`; the PR and issue stats link to `/inbox?type=pr` and `/inbox?type=issue`; "sync errors" is a button that opens S6 filtered to Failed. A stat at 0 is plain muted text, not a link. When the main count is 0 the numeral is replaced by a `check-check` icon and "Nothing needs attention". This is the hierarchy anchor: one big number, then supporting numbers.
  3. **Toolbar (not sticky; scrolls with the page):** search `Input` with the visible label "Filter apps" (inline before the field at ≥ 768, above it below; icon `search`, placeholder "Name, description or topic", `/` shortcut), status filter `ToggleGroup` (All · Idea · Building · Released · Maintained · Archived, each with its status icon and a count), sort `Select` (Attention · Name · Last activity · Latest release), `Switch` "Full descriptions" (off by default, remembered per browser), view toggle (Table / Cards) at ≥ 768. With `?attention=true` a removable chip "Needs attention" (`Button` subtle xs with an `x` icon, name "Remove filter: Needs attention") follows the filters.
  4. **Data table** (TanStack via shadcn `Table` + DataTable pattern). Its header row is one 36 px line and sticks under the top bar. The table is not wrapped in an `overflow-x-auto` element (shadcn's default), because that would stop the header sticking to the page. Columns in the **wide layout (≥ 1440, token `breakpoint.wide`)**:
     - **App:** line 1 is the name (semibold `sm`) and `owner/repo` (mono `xs` muted, ellipsis). Names wrap and are never truncated. Line 2 is the description (`xs` muted, 1 line, CSS ellipsis; "—" with sr-only "No description" if missing). Flagged rows add a **signals line** below with `NeedsAttentionBadge`, at every table width, so the badge never takes space from the name or description.
     - **Status:** `StatusBadge`; under it the visible text `.devboard.yml` (mono `xs` muted, sr-only prefix "Status set in") when the file overrides the status (FR-7).
     - **Attention:** `AttentionScore` (numeric score in tabular semibold + a 48 px mini meter; a `Popover` lists the breakdown "+5 PR #42 waiting 10 d…").
     - **Latest release:** tag in mono `xs` over its relative date ("—" with sr-only "No releases"). Tags of up to 14 characters fit on one line; longer tags wrap and are never cut.
     - **Open issues** and **PRs to review:** right-aligned, tabular. These are FR-5's open issues count and PRs awaiting review count.
     - **Last commit:** relative time in `<time>` with the ISO-8601 value; under it "Sync failed" (`circle-x` icon + underlined text button, 24 px high) when the app's last sync failed, opening S6 filtered to that app (FR-26).
     - **Links and actions:** up to 3 icon links (repository, live site, package), then `AppActionsMenu`.
  - **Full descriptions without hover:** the "Full descriptions" switch removes the clamp from every description, so rows grow to fit. It works by keyboard, touch and pointer. The complete text is always in the DOM for screen readers, and S3 shows it in full. Descriptions have no hover tooltip.
  - **`AppActionsMenu`** (icon button `ellipsis`, name "Actions for owner/repo") has two groups. *Links:* every link the app has (repository, live site, docs, package, custom). *App:* "Refresh app" and "Hide app" (`eye-off`). See §6 "Hide, unhide and purge".
  - A flagged row has a 2 px inline-start bar in `component.*.table.row-attention-indicator` **and** the `NeedsAttentionBadge` text with its reason in the accessible name. 
  - Rows are at least 48 px high (compact); Settings › Appearance offers comfortable (56 px). Rows grow for a signals line, a third Status line, or wrapped text. Lists over 100 rows are virtualised (NFR-2) with measured row heights; the focused row and at least 5 rows on each side stay mounted, so Tab and Shift+Tab always find the next row.

  **FR-5 fields by width.** No field is dropped at any width. There are two table layouts and one card layout:

  | FR-5 field | Wide table, ≥ 1440 (`breakpoint.wide`) | Compact table, 768–1439 | `AppCard`, < 768 |
  |---|---|---|---|
  | Name | App, line 1 | App, line 1 | Line 1 |
  | Description | App, line 2 | App, line 2 | Line 2, clamped to 2 lines |
  | Status | Own column | "Status" column, line 1 (score on line 2, `.devboard.yml` on line 3) | Line 1, `StatusBadge` |
  | Latest release (tag, date) | Own column | Own column | Facts list, "Latest release" |
  | Open issues count | Own column | "PRs / issues" column, line 2: "2 issues" | Facts list, "Open issues" |
  | PRs awaiting review | Own column | "PRs / issues" column, line 1: "3 PRs" | Facts list, "PRs to review" |
  | Last commit date | Own column | Own column | Facts list, "Last commit" |
  | Primary links | 3 icon links + menu | Repository icon link + menu with all links | Repository + live site icon links + menu with all links |

  **Column widths, measured.** Fixed widths in px, including 8 px of cell padding on each side. "Needs" is the widest measured content; "has" is the width inside the padding. App takes the rest.

  | Column | Compact: width | Needs / has | Wide: width | Needs / has | Widest content |
  |---|---|---|---|---|---|
  | Status | 114 | 93.7 / 98 | 114 | 93.7 / 98 | `.devboard.yml`; "Maintained" badge |
  | Attention | in Status | — | 112 | 83.2 / 96 | "128" + meter; header + sort icon |
  | Latest release | 120 | 100.8 / 104 | 120 | 100.8 / 104 | "v2.0.0-beta.14" |
  | PRs / issues | 92 | 73.6 / 76 | — | — | "1,240 issues" |
  | Open issues | — | — | 88 | 70.8 / 72 | header |
  | PRs to review | — | — | 96 | 77.5 / 80 | header |
  | Last commit | 100 | 81.7 / 84 | 112 | 88.0 / 96 | "Sync failed"; header + sort icon |
  | Links and actions | 72 | 56 / 56 | 136 | 120 / 120 | 2 or 4 icon buttons, 8 px gaps |

  | Viewport | Content | Toolbar height | Sticky stack | App text width = flagged-row description | Description characters shown | Row heights, compact / comfortable | Page overflow |
  |---|---|---|---|---|---|---|---|
  | 320 | 273 | 252 (4 stacked controls) | 48 top + 56 bottom | card, 2 lines | — | — | 0 |
  | 768 | 658 | 112 (3 rows) | 84 | **144 (minimum)** | about 25 | 53–114 / 56–114 | 0 |
  | 1023 | 903 | 112 (3 rows) | 84 | 389 | about 68 | 53–72 / 56–72 | 0 |
  | 1024 | 712 | 112 (3 rows) | 84 | 198 | about 35 | 53–93 / 56–93 | 0 |
  | 1439 | 1120 | 72 (2 rows) | 84 | 606 | about 107 | 53–72 / 56–72 | 0 |
  | 1440 | 1121 | 72 (2 rows) | 84 | 327 | about 57 | 48–93 / 56–93 | 0 |

  The flagged-row description must never be narrower than 144 px. With "Full descriptions" on, the whole text shows and rows reach 186 px at 768, 147 at 1024 and 129 at 1440.

  *How this was measured (2026-12-23):* a throwaway HTML mock-up, kept outside the repo, in headless Chrome 159 with the Latin files of Inter and JetBrains Mono from Fontsource, the built `theme.css`, a 15 px scrollbar and an 800 px viewport height. It had 60 apps with long content: a 34-character name, a 115-character description, "104 wk ago" and 4-digit counts. Its assumptions: 32 px controls (44 px below 768), a 240 px search field, 8 px row and 12 px column gaps in the toolbar, outlined squares in place of Lucide icons, an 88 px placeholder for the attention strip, and no virtualisation. It shows that the layout rules work; the built UI is checked again in implementation and QA.

- Components used: `Table`, `Input`, `ToggleGroup`, `Select`, `Popover`, `Tooltip`, `Badge`, `Button`, `DropdownMenu`, `Skeleton`, `Alert`, `Card`, `Switch`, `Separator`, `Sonner`, custom `AttentionStrip`, `AppCard`, `AppActionsMenu`, `StatusBadge`, `AttentionScore`, `NeedsAttentionBadge`, `FreshnessIndicator`, `EmptyState`.
- Content:
  - Empty (no visible apps): heading "No apps to show", body "Import repositories from GitHub, or restore apps you've hidden.", actions "Import repositories" (primary) and "Show hidden apps".
  - Empty (no matches): "No apps match "foo" in Building." with actions "Clear search" and "Clear filters".
  - Error: `Alert` destructive "Couldn't load your apps. Your data is safe — this is a display error. [Retry]". If cached data exists it is shown under a stale banner instead (NFR-9).
  - Stale: a full-width `Alert` variant warning under the header: "Data is 42 min old because syncing is behind. Showing cached data. [Refresh all] [Sync details]".
- States: L = the header, toolbar and table head render at once; the strip is a `Skeleton` numeral with 3 `Skeleton` lines, and the table has 10 two-line `Skeleton` rows (5 card skeletons < 768) with `aria-busy="true"` on the region. E = no apps, or no matches. Er = the `Alert` replaces the strip and table. P = stale banner, or a per-app "Sync failed".
- Interactions: sort, filter and search write to the URL (`?sort=attention&status=building&q=cli`). Search filters on each keystroke (≤ 100 ms for 200 apps, FR-10), with no debounce for local data. Row hover shows the `accent` background; the whole row is a link to S3 (the App name is the real `<a>`; the other tab stops are the score, the icon links, the actions menu and "Sync failed" when present). The score is a button; click, tap or Enter opens its breakdown `Popover`, which lists every line and links to the items. Esc closes it and returns focus to the score. Hiding an app follows §6 "Hide, unhide and purge".
- Responsive:
  - **1440 (`breakpoint.wide`):** wide layout, every column separate, sort buttons in the headers of App, Attention, Latest release and Last commit.
  - **1024:** compact layout. Score moves under the status without its meter, PRs and issues share a column, links show the repository icon plus the menu, and the slug is hidden (the link's accessible name keeps `owner/repo`). Headers have no sort buttons; the sort `Select` covers every sort, and `aria-sort` stays on the sorted column where it has its own header.
  - **768:** the same compact layout; only the App column is narrower. The strip wraps into 2 rows.
  - *Text spacing and larger text:* date, count and tag cells wrap instead of overflowing. With the WCAG 1.4.12 spacing values, no cell ran into the next one at 768 or 1024.
  - **320:** `AppCard` list, one column. In order: name link + `StatusBadge`; `.devboard.yml` source text when set; description (2 lines, or in full with the switch on); attention score; `NeedsAttentionBadge` with its reason and "Sync failed" when present; a 2×2 `dl` of facts (Latest release, Last commit, PRs to review, Open issues); a row of 44 px icon buttons (Repository, Live site if set, `AppActionsMenu`). The name link covers the card's free area; the buttons sit above it. The status filter becomes a `Select`; the sort is a `Select`. No horizontal scrolling.
- Accessibility: `h1` "Overview"; the strip is a `section` with `h2` (sr-only "Attention summary"); the table has a `caption` (sr-only "48 apps, sorted by attention score, highest first"); sortable headers use `aria-sort`; the result count is announced in a polite live region on filter, search or sort change only ("12 apps shown"), not after a hide (the toast announces that). Merged cells read as text: "3 PRs to review, 2 open issues". In the card list each name is an `h3`.

### S3 — App detail
- Purpose: J3. Everything about one app (FR-11…FR-18).
- Layout:
  - **Header (full width):** a breadcrumb "Overview / owner/repo"; `h1` app name (`2xl`, semibold, −0.011em) + `StatusBadge` + source note ("Derived" or "set in .devboard.yml" in `xs` muted, with an `info` icon button, name "How status is derived", that opens a `Popover` explaining the rule); description (base, max 72ch); a meta row (stars, forks, licence, topics as `Badge` variant outline, last commit "23 h ago · 22 Dec 2026, 14:05 GMT+7", freshness "Synced 3 min ago · 23 Dec 2026, 13:02 GMT+7" + "Refresh" icon button + `AppActionsMenu` with "Hide app"); a links row (`Button` variant outline sm with icons: Repository, Live site, Docs, npm/PyPI with version, custom links; each external with an `external-link` icon). A `.devboard.yml` parse warning shows as an `Alert` warning under the header: "`.devboard.yml` couldn't be parsed (line 4: unknown key `stauts`). Using derived values."
  - **Tabs** (`Tabs`, underline style, one 44 px line, sticky under the top bar; it scrolls sideways and never wraps): Overview · Releases (count) · Community (count) · Trends.
  - **Overview tab:** an asymmetric 8/4 grid at ≥ 1024. The left (8) holds **Roadmap** (rendered Markdown in a prose container max 72ch or a milestones list with `Progress` per milestone; source label "from docs/roadmap.md") and then **User journeys** (structured `Table`: J-ID mono, persona, story, priority `Badge`). The right (4) holds a **Workflow stage** card (vertical stage timeline: 9 stages from intake to maintenance, current stage highlighted with `primary` indicator + "Current" text, approved gates with a `check` icon + "Approved" text, pending with a `circle-dashed` icon) and a **Packages** card (npm/PyPI name, latest version, link; "Version unavailable — registry lookup failed" if the lookup failed; for a private repository, the name with "Version not checked for private repositories" and no version or link, FR-16).
  - **Releases tab:** a vertical list, newest first: tag (mono, semibold) + relative and absolute date as visible text + "Latest" badge on the first, release notes as sanitised Markdown collapsed to 6 lines with "Show more" (`Collapsible`), "View on GitHub" link.
  - **Community tab:** a stat row (open issues, open PRs, contributors, median first response 30 d / 90 d vs the 48 h target as text: "Median first response: 31 h (30 days) · target 48 h"); two side-by-side lists at ≥ 1024 (10 most recent issues / PRs, each with type icon, title, author `Avatar` + login, `FirstTimeBadge`, age with its absolute date as visible text); top 10 contributors (`Avatar`, login, contribution count).
  - **Trends tab:** 4 `Chart` panels (Stars cumulative area, Forks, Open issues, Contributors line charts) in a 2×2 grid at ≥ 1024. Each panel has a title, current value as `2xl` tabular text, a range label ("History since 3 Dec 2026" or a "Partial history" `Badge` + explanation: "Star history is still loading from GitHub" or "Star history could not be loaded. Showing data since 3 Dec 2026"), a note on the Stars panel when the totals differ ("GitHub's history adds up to 118 stars; the current total is 120."), and a **Chart / Table** `ToggleGroup` that swaps the chart for an accessible `Table` of the same data (FR-18).
- Components used: `Breadcrumb`, `Badge`, `Button`, `Tabs`, `Card`, `Table`, `Progress`, `Collapsible`, `Avatar`, `Popover`, `Tooltip`, `Alert`, `Chart` (Recharts), `ToggleGroup`, `Skeleton`, `Separator`, `DropdownMenu`, custom `StatusBadge`, `FreshnessIndicator`, `AppActionsMenu`, `StageTimeline`, `Prose`, `EmptyState`, `FirstTimeBadge`.
- Content (empty states): Roadmap "No roadmap found. DevBoard looked in ROADMAP.md, docs/roadmap.md, docs/product/roadmap.md, the PRD's Release plan, and GitHub milestones." Journeys "No user journeys found. Checked docs/product/prd.md, docs/ux/user-journeys.md, docs/design/ux-spec.md." Journeys fallback note "Couldn't read a journeys table, so the section is shown as written." Workflow warning "workflow/state.json was ignored: it is larger than 1 MB / doesn't match the expected schema." Releases "No published releases yet. Releases you publish on GitHub appear here." Community "No open issues or pull requests. New issues and pull requests appear here after the next sync." Files that cannot be shown: "{file} wasn't read: it is larger than 1 MB.", "{file} wasn't read: it took too long to process." and "{file} wasn't read: it couldn't be processed." Release notes: "The release notes aren't shown: they are larger than 1 MB.", "The release notes aren't shown: they took too long to process." and "The release notes aren't shown: they couldn't be processed." An unknown or hidden app renders S8.
- States:
  - L (first load, nothing cached): the breadcrumb and tab list render at once with the slug from the URL; the header shows `Skeleton` lines for name, description and meta; the active tab shows skeletons in its own layout (8/4 blocks, list rows, or 4 chart panels). The region has `aria-busy="true"`.
  - Er (load failed, not a 404): the breadcrumb stays, and an `Alert` destructive replaces the header and tabs: "Couldn't load owner/repo. Your data is safe — this is a display error. [Retry] [Go to overview]". If one tab fails, only that panel shows "Couldn't load releases. [Retry]" and the other tabs keep working.
  - P: cached data with the stale banner; "Partial history" (FR-18); "Version unavailable" or "Version not checked for private repositories" (FR-16). A failed last sync shows a danger `FreshnessIndicator` in the meta row plus "Last sync failed: GitHub returned an error. [Retry]".
- Interactions: tabs activate automatically with the arrow keys and update the URL; focus stays on the tab, and Tab moves into the panel. "Refresh" shows inline progress in the header freshness text ("Syncing…") and the result toast announces it once. "Hide app" goes to S2 with the Undo toast (§6). Charts show a crosshair `Tooltip` on hover/focus; keyboard users use the table view.
- Responsive: 1440/1024 use the 8/4 grid; 768 stacks to one column with Workflow + Packages moved above Journeys as a 2-column card row; 320 is a single column, tabs become a horizontally scrollable `TabsList` with visible overflow fade and arrow-key support, the links row wraps into 2-column full-width buttons, the journeys table becomes a stacked definition list per journey, and charts are 1 per row at 200 px high.
- Accessibility: `h1` app name > `h2` per section (Roadmap, User journeys, Workflow stage, Packages) inside each tab panel; Markdown headings are demoted to start at `h3`; external links say "(opens GitHub)" or "(opens external site)"; the stage timeline is an `ol` with `aria-current="step"`.

### S4 — Community inbox
- Purpose: J4. Respond to contributors quickly (FR-19…FR-22).
- Layout: a 9/3 grid at ≥ 1024. The left holds the toolbar (app `Combobox` filter built on `Command` + `Popover`, type `ToggleGroup`: All · Issues · PRs, `Switch` "First-time contributors only", `Switch` "Show dismissed") and the item list. The toolbar wraps when it does not fit and is not sticky. The right holds a **Response time** card, sticky at ≥ 1024 in its own column (so it never covers the list) when the viewport is at least 600 px high: median first response 30 d and 90 d as `3xl` tabular numerals with "target 48 h" and a met / not-met text label with icon, plus a small bar chart per window with a 48 h target line and a table toggle.
  - **Inbox item row** (`InboxItem`, 56 px): a type icon (`git-pull-request` / `circle-dot`) + type text sr-only; title (1 line, truncate) and `#123` mono; meta line: app name, author `Avatar` 20 px + login, `FirstTimeBadge` ("First-time contributor", `sparkles` icon), then the absolute start of the wait ("since 20 Dec 2026, 14:05 GMT+7"; the meta line wraps and the row grows if it does not fit); right side: waiting time as text ("waiting 3 d", in `warning-foreground` + `hourglass` icon when over the FR-9 threshold), "Open on GitHub" icon button, "Dismiss" icon button (FR-21, Could). With "Show dismissed" on (`?dismissed=true`), dismissed items appear in place with a "Dismissed" `Badge` (secondary), muted text and a "Restore" button instead of Dismiss; they never count towards the badge or "14 items".
- Components used: `Command`, `Popover`, `ToggleGroup`, `Switch`, `Card`, `Avatar`, `Badge`, `Button`, `Tooltip`, `Chart`, `Table`, `Skeleton`, `Alert`, `Sonner`, custom `InboxItem`, `FirstTimeBadge`, `EmptyState`.
- Content: Empty (positive): icon `inbox` with `success` check overlay, heading "All caught up", body "No community issues or pull requests are waiting on you. Last synced 3 min ago." Empty (filtered): "No items match these filters. [Clear filters]". Dismiss toast: "Dismissed until there's new activity. [Undo]" (10 s, pauses on hover/focus). Error: "Couldn't load the inbox. [Retry]"; cached items stay visible under a stale banner.
- States: L = toolbar at once, 8 `InboxItem` skeletons and a card skeleton for Response time, region `aria-busy="true"`; E = all caught up, or no matches; Er = as above; P = stale banner, or an `Alert` warning "2 apps failed to sync, so their items may be out of date. [Sync details]" above the list. If the Response time card has no data: "No community issues or PRs were answered in this period."
- Interactions: filters persist in the URL. Default sort is longest waiting first (FR-20). Opening an item opens GitHub in a new tab. Dismiss fades the row out over 150 ms (opacity only), then removes it; no height animation, so only `opacity` is animated (reduced motion: instant removal) and moves focus to the next row (or the previous one if it was last).
- Responsive: 1440/1024 use the 9/3 grid; 768 moves the response time card above the list as a full-width compact strip; 320 makes each item a 2-line card with the waiting time on the first line, puts the filters in a "Filters" `Sheet` (bottom) with an applied-count badge, and shows action buttons as 44 px icon buttons.
- Accessibility: `h1` "Inbox" + count; the list is a `ul` with a polite live count ("14 items"); each row's title is the GitHub link (one tab stop) and Dismiss is a separate button; the badge text is not colour-only.

### S5 — Settings
- Purpose: J1, J2, J5. Sync interval and budget, hidden apps, theme, account and data (FR-4, FR-23, FR-25, FR-27, FR-28, FR-29).
- Layout: a 3/9 grid at ≥ 1024: a vertical settings nav (`nav` with links) at left and sections at right. Each section is a `Card` with a title, description and form, separated by 32 px.
  - **Sync:** interval `Select` (5, 10, 15 min; default 15; helper "Minimum 5 minutes"), a **Rate-limit budget** meter (custom `BudgetMeter`: `Progress` with a 50% cap marker; text "1,240 of 5,000 requests used this hour (25%). DevBoard stops at 50%. Resets at 14:00."; from 40% it adds the warning "Near the 50% cap. Syncs may be delayed."; if the reading fails it shows no bar, only "Budget unavailable. GitHub didn't return a rate limit. Syncing continues with the last known budget. [Try again]"), webhooks status ("Receiving webhooks — last delivery 2 min ago" or the empty state "Webhooks not configured. Scheduled sync normally keeps data fresh within 15 minutes. [Setup guide]").
  - **Apps:** two tables under `h3`s. **Visible apps (48):** a search `Input` "Find an app" (label visible), then a `Table` with name, status and a "Hide" button (name "Hide owner/repo"); 20 rows per page. Empty: "No visible apps." with "Import repositories". **Hidden apps (3):** two columns, App and Actions. App holds the name with its state under it in `xs` muted ("Hidden 3 Dec 2026"); Actions holds "Unhide" and "Purge data…". A purged row reads "Purged repository · ID 123456789" over "Purged", with no date, and has one action, "Unhide and re-import" (A-UX10). Empty: "No hidden apps. Apps you hide are listed here."
  - **Appearance:** theme `RadioGroup` as visual tiles (Light / Dark / System, each a small token-rendered preview), table density `RadioGroup` (Compact / Comfortable), and `Switch` "Single-key shortcuts" (on; helper "`/`, `g o`, `g i`, `g s`, `r` and `?`. Turn off if they conflict with your assistive technology.").
  - **Account:** the GitHub connection (owner avatar + login, installation scope, "Manage on GitHub"; if the App has too much access: "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub." with a link to the App settings; if the last sync got a token with wrong permissions: "DevBoard couldn't connect to GitHub" with the same link), "Sign out", "Sign out everywhere" (`Button` variant outline; helper "Ends every DevBoard session, including this one."), and a **Danger zone** `Card` with a destructive border: "Delete all data…".
- Components used: `Card`, `Select`, `Progress`, `Table`, `Button`, `RadioGroup`, `Switch`, `Label`, `Form`, `AlertDialog`, `Input`, `Badge`, `Avatar`, `Alert`, `Sonner`, `Skeleton`, custom `BudgetMeter`, `StatusBadge`.
- Content: Purge `AlertDialog`: title "Purge data for owner/repo?", body "This deletes all synced issues, PRs, releases, files and history for this app. DevBoard keeps only the repository ID, so it isn't re-imported. Unhiding it later re-imports from scratch.", actions "Cancel" (focused by default) and "Purge data" (destructive). Delete-all `AlertDialog`: requires typing the owner login; body lists what is deleted and the follow-up "To fully disconnect, uninstall the GitHub App from your GitHub settings [link]." Save error: inline `FormMessage` + toast "Couldn't save the sync interval. [Retry]".
- States:
  - L: each `Card` renders its title at once and a `Skeleton` in place of its values; tables show 5 skeleton rows.
  - Purge: pending = the confirm button is loading ("Purging…") and Cancel is disabled; success = the dialog closes, the row turns into its purged form, focus moves to that row's action, toast "Data purged for owner/repo."; failure = the dialog stays open with an `Alert` destructive "The purge didn't finish. Nothing was purged. [Try again]". This text is only for a purge that was rolled back. If the purge succeeded but the later clean-up of unused contributor profiles did not finish, that is still a success; DevBoard repeats the clean-up in the background (ADR-0007).
  - Delete all: pending = "Deleting…" with the dialog locked; success = the session ends and the owner lands on S0 with the deleted notice (A-UX11); failure = the dialog stays open, the typed value is kept, and an `Alert` destructive says "Deletion didn't finish. Nothing was deleted, and you're still signed in. [Try again]", with focus on the alert. This text is only for a deletion that was rolled back or is confirmed as not completed (ADR-0007).
  - Sign out everywhere: no confirmation, because nothing is deleted and the owner can sign in again. Pending = the button is loading ("Signing out…") and "Sign out" is disabled; success = the owner lands on S0 with the signed-out-everywhere notice; failure = an `Alert` destructive in the Account card says "Couldn't confirm that every session ended. Other devices may still be signed in. [Try again]", with focus on the alert.
  - Hide and unhide failures: rollback plus an error toast (§6).
- Interactions: the interval saves on change with an optimistic update and rollback + toast on failure. Hide and Unhide apply at once (§6). Destructive actions (purge, delete all) always use an `AlertDialog`; "Delete all data" stays disabled until the typed value matches.
- Responsive: ≥ 1024 uses the 3/9 grid; 768 turns the settings `nav` into a horizontal row of pill-styled links (still links, not `Tabs`); 320 stacks everything, makes buttons full width and lets the dialogs take the full width minus 16 px. Below 768 both Apps tables become a `ul` of stacked rows: name (wraps), then status or state, then the buttons in one row, 44 px high and sharing the width equally ("Unhide" and "Purge data…" side by side; "Hide" and "Unhide and re-import" full width).
  - *Measured in the S2 mock-up:* no overflow at 320, 768, 1023, 1024, 1439 or 1440. Hidden apps: Actions is 184 px wide (needs 157.9, has 168), leaving 266 px of text for App at 1024 (the narrowest) and 408 at 768. Visible apps: Status 114 px (93.7 / 98), Action 72 px (44.4 / 56).
- Accessibility: `h1` "Settings" > `h2` per section; the budget meter uses `role="meter"`-equivalent semantics via `Progress` + text; the typed confirmation input has a visible label and an error linked by `aria-describedby`.

### S6 — Sync center (Sheet)
- Purpose: J5. Freshness for every app, refresh and errors (FR-24, FR-26, FR-27).
- Layout: a right `Sheet` 480 px (full width < 768). The header has the title "Sync", the global status line, and the primary "Refresh all". The body is a summary row (Fresh n · Stale n · Failed n · Deferred n, each icon + text, clickable filters), then the app list: name, `FreshnessIndicator` (icon + "Synced 4 min ago"), and a per-row "Refresh" icon button; failed rows expand to show the reason ("GitHub returned 404: repository access revoked") and "Retry". The footer shows the budget line ("25% of the hourly limit used · cap 50%"). Hidden apps are not listed, because they are not synced.
- Components used: `Sheet`, `Button`, `Badge`, `ScrollArea`, `Collapsible`, `Progress`, `Tooltip`, `Skeleton`, `Sonner`, custom `FreshnessIndicator`.
- Content: Deferred copy: "Paused to stay under 50% of GitHub's hourly limit. Resumes at 14:00." Refresh-all result toast: "Synced 48 apps in 22 s · 1 failed [View]".
- States: L (list loading) = summary and 8 row `Skeleton`s; L (syncing) = per-row "Syncing…"; E = `EmptyState` compact "No apps to sync. Import repositories, or unhide an app, to start syncing." with "Import repositories" and "Hidden apps", and "Refresh all" disabled; Er (list failed) = "Couldn't load sync status. [Retry]"; Er (app failed) = expanded reason + Retry; Er (the App has too much access) = "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub." with a link to the App settings; Er (the last sync got a token with wrong permissions) = "DevBoard couldn't connect to GitHub" with the same link; P = deferred by the rate limit.
- Interactions: Refresh shows a per-row spinner (reduced motion: static `refresh-cw` + "Syncing…" text), and the button is disabled with `aria-busy`. A single-app refresh announces its result once, through its toast. "Refresh all" announces only "Refreshing 48 apps" at the start and the summary toast at the end; per-row changes are visual only (policy in `accessibility.md` §4).
- Responsive: 320 renders the Sheet full screen and 768 at 480 px. Header and footer sit outside the `ScrollArea`, so they never cover a focused row; 1024/1440 render it 480 px wide over the content with an overlay.
- Accessibility: Radix Dialog semantics, focus trapped, Esc closes, focus returns to the trigger.

### S7 — Command palette
- Purpose: keyboard-first navigation across J2–J5.
- Layout: a centred `CommandDialog` 640 px, with groups "Apps" (fuzzy over name/slug/topics, without regard to case and accents), "Go to" (Overview, Inbox, Settings sections), and "Actions" (Refresh all, Refresh this app, Hide this app, Toggle theme, Keyboard shortcuts, Sign out). "This app" actions appear only on S3 and name the app: "Hide owner/repo".
- Components used: `Command`, `Dialog`, `Kbd`, `Skeleton`.
- Content: a visible `xs` label "Search apps and actions" above the input; placeholder "App, screen or action". Hidden apps are not in the index.
- States: L = `Skeleton` rows while the app index loads; E = "No results for "x"."; Er = falls back to the static "Go to" and "Actions" groups with the note "App search unavailable".
- Responsive: full width minus 16 px at 320 and 768 (opened from the search icon); 640 px at 1024/1440.
- Interactions: running an action closes the palette first, then acts; focus returns to the element that had it, except where §6 sets a target (hide).
- Accessibility: the dialog is labelled "Command palette"; Radix/cmdk combobox + listbox semantics; ↑/↓ moves, Enter runs, Esc closes.

### S8 — Not found / hidden app / global error
- Purpose: recover from bad URLs and unexpected errors.
- Layout: inside the app shell, a centred `EmptyState`: icon (`file-question-mark` / `eye-off` / `triangle-alert`), `h1`, one-sentence cause and actions. Four variants: page not found ("Page not found", "Go to overview"); unknown app ("This app isn't in your portfolio", "It may no longer be shared with DevBoard.", "Go to overview"); hidden app ("owner/repo is hidden", "Its data isn't being synced.", "Unhide app" and "Go to overview"); unexpected error ("Something went wrong", "Try again" and "Go to overview"). An error reference ID shows in mono for support, and the same number is in the log. An error that starts in the browser has no number, so the page then shows none. The reference never contains tokens or stack traces (NFR-6).
- Components used: `Button`, `Sonner`, custom `EmptyState`.
- Content: the four variants above.
- Interactions: "Unhide app" shows a loading button, then opens S3 with "Syncing…"; "Try again" reloads the failed route.
- States: each variant is itself an error or empty state; Er for "Unhide app" = the button returns to normal and a toast says "Couldn't unhide owner/repo. [Retry]".
- Responsive: centred at all widths; buttons stack below 768.
- Accessibility: focus moves to the `h1`; the page `<title>` reflects the error.

## 6. Interaction & feedback patterns
- **Forms & validation:** shadcn `Form` (react-hook-form + Zod). Validate on blur and on submit, then live once a field has errored. Errors show as `FormMessage` text below the field with an `octagon-alert` icon, linked by `aria-describedby`. Settings forms are few and short, so they don't need an error summary; the typed-confirmation dialog announces its error inline.
- **Toasts:** `Sonner`, bottom-right (bottom-centre < 768, above the tab bar). Success toasts auto-dismiss after 5 s, or 10 s when they carry Undo, pausing on hover and focus. Alt+T (Sonner's default hotkey) moves focus to the toasts. Error toasts persist until dismissed and include an action. While any toast is visible, the page reserves its height at the bottom (scroll padding and end-of-page padding), so a toast never hides a focused element. Toasts are announced via Sonner's live region and never carry the only copy of critical information (the related screen also shows it).
- **Destructive actions:** purge and delete-all use `AlertDialog`, with Cancel focused by default and a destructive-styled confirm button labelled with the verb ("Purge data", "Delete all data"). Delete-all also requires typed confirmation.
- **Hide, unhide and purge (FR-4):**
  - *Entry points for hide:* `AppActionsMenu` › "Hide app" on every S2 row and card and in the S3 header; S7 "Hide owner/repo" on S3; the "Hide" button in S5 Apps. All are reachable by keyboard: Tab to the menu button, Enter, arrow keys to "Hide app", Enter. There is no single-key shortcut, so an app can't be hidden by accident.
  - *Behaviour:* no confirmation (A-UX9). The change is optimistic, and a toast says "owner/repo hidden. It won't sync until you unhide it. [Undo]" for 10 s.
  - *Resulting state:* the app leaves S2, S6, the S7 index and the inbox. The app count, attention strip, status-filter counts and Inbox badge update. Syncing stops, and a sync already running for it is discarded. The app appears in S5 › Hidden apps.
  - *Announcement:* the toast's live region reads the toast text once. The S2 result count updates visually without a second announcement.
  - *Focus:* from S2, focus moves to the next row's app link (the previous one if it was last, or the empty-state heading if none is left). From S3 or S7, the app goes to S2 and focuses the `h1`. In S5, focus moves to the next row's "Hide" button.
  - *Undo:* restores the app where the current sort puts it, says "owner/repo restored.", and focuses its app link, or the `h1` if a filter excludes it. In S5, focus goes to its "Hide" button. After 10 s the way back is S5 › Hidden apps › Unhide.
  - *Failure:* the app returns to its place and a persistent toast says "Couldn't hide owner/repo. [Retry]".
  - *Unhide:* at once, with the toast "owner/repo restored. Syncing now."; the app shows "Syncing…" until its data is current. On failure: "Couldn't unhide owner/repo. [Retry]".
  - *Purge:* only for hidden apps, always through the `AlertDialog` in S5. No Undo.
- **Undo:** inbox dismiss is reversible from the toast ("Undo") for 10 s, and at any time from the S4 "Show dismissed" switch. Hide is reversible from its toast for 10 s, and at any time from S5 › Hidden apps.
- **Optimistic updates:** for changes that stay inside DevBoard (theme, density, sync interval, dismiss, hide, unhide). They roll back with an error toast on failure.
- **Loading:** `Skeleton` that matches the final layout for any data region (table rows, cards, charts). This keeps CLS below 0.1 (NFR-1) because skeletons reserve the final height. Spinners appear only inside buttons and sync rows. No full-page spinners: cached data renders first (NFR-2), and `RouteProgress`, a 2 px bar at the top of the viewport, shows route transitions longer than 300 ms.
- **Freshness everywhere:** `FreshnessIndicator` has 4 states: fresh (muted text, `circle-check`), syncing (`refresh-cw` animated, "Syncing…"), stale (warning chip, `clock-alert`, "42 min old"), error (danger chip, `circle-x`, "Sync failed"). Relative times update every 60 s without announcing.
- **External links:** every link that leaves DevBoard shows an `external-link` icon (12 px, `aria-hidden`), opens in a new tab with `rel="noopener noreferrer"` (NFR-7), and its accessible name ends with "(opens GitHub)" or "(opens external site)".
- **Untrusted content display:** repo-sourced Markdown (README, roadmap, release notes) renders in a `Prose` container (sanitised, NFR-7). It has visual containment (a top border and a source label) so the maker can tell repo content from DevBoard UI chrome. Repo images inside Markdown are not loaded in the MVP; they render as a link "Image: alt text (opens external site)". This keeps the CSP `img-src` minimal and avoids loading arbitrary hosts. Recorded as design assumption A-UX8 for architecture to confirm.
- **Avatars and external images (product gate finding):** contributor and owner avatars are the only external images. They load from `avatars.githubusercontent.com` with `?s=40` (or 2× the rendered size), have explicit `width`/`height`, `loading="lazy"` below the fold, `referrerpolicy="no-referrer"`, `decoding="async"`, and use the shadcn `Avatar` with an `AvatarFallback` with initials on `muted` (one initial at 20 and 24 px, up to two from 32 px). If the image is blocked (CSP, offline, proxy off), the fallback renders with no layout shift. Avatars next to a visible login use `alt=""` (decorative; the login text is the name). A standalone avatar (the owner menu trigger) has the accessible name "Account menu for @login". **Handoff to architecture/specification:** the CSP `img-src` must list `https://avatars.githubusercontent.com` (or the architecture stage proxies avatars same-origin). FR-30's "no outbound request" capture should be read as server-side outbound calls, plus this one browser-side image host.
- **Keyboard shortcuts:** `⌘K`/`Ctrl K` palette, `/` focus search, `g o` Overview, `g i` Inbox, `g s` Settings, `r` refresh the current app (detail page), `⌘B`/`Ctrl B` show or hide the navigation, `?` opens `ShortcutDialog` (also in the owner menu and S7, so it works with single-key shortcuts off). Single-key shortcuts are off when focus is in a text field, and they can be turned off in Settings › Appearance (WCAG 2.1.4).
- **Display settings** are in cookies without personal data: `devboard_sidebar` (`open` or `closed`) and `devboard_theme`. `Path=/`, `SameSite=Lax`, one year. With `https` they are `Secure` and their names start with `__Host-`, like the session cookie. They are not `HttpOnly`, because the page writes them itself. Any other value counts as the default.
- **Empty states:** the first sentence of the text is the heading, without its full stop. The rest is the sentence below. A text without a second sentence stays a plain line inside its panel and does not use `EmptyState`: "No history yet" (Trends) and "No community issues or PRs were answered in this period." (Response time).
- **Motion:** state changes use 150–200 ms opacity/transform (DS §5). No animation is decorative-only.

## 7. Content guidelines
- **Voice & tone:** plain, precise and calm, like a good CLI's help text. State facts, not feelings. No exclamation marks except "All caught up" (no "!" there either). Errors say what happened and what to do, and never blame the user.
- **Terminology glossary:**
  - **App:** a GitHub repository imported into DevBoard (never "project").
  - **Portfolio:** all visible apps.
  - **Status:** one of Idea, Building, Released, Maintained, Archived (FR-6). Always capitalised as a proper label.
  - **Attention score:** the FR-8 number. "Needs attention" is the FR-9 flag.
  - **Inbox item:** an issue or PR waiting on the owner. "First-time contributor": FR-19(c).
  - **Sync:** fetching from GitHub. "Refresh" is the user action that triggers a sync. "Synced n min ago" is freshness. "Stale" means data older than 30 min.
  - **Hide / Purge:** FR-4. Never "delete app". "Delete all data": FR-28.
  - **Workflow stage:** the AI-app-workflow lifecycle stage from `workflow/state.json`.
- **Capitalisation:** sentence case for every label, button, heading and menu item ("Refresh all", "Delete all data"). Buttons are verbs.
- **Numbers & dates:**
  - Numbers use `Intl.NumberFormat` (en, grouping "1,240"), with tabular numerals in tables and stats.
  - Dates show as relative time ("3 d ago", "4 min ago", "waiting 3 d") in a `<time>` element whose `datetime` holds the ISO-8601 value. The absolute value, in British English (`en-GB`), in the browser's time zone ("22 Dec 2026, 14:05 GMT+7"), is part of the accessible name and shows in a pointer-hover tooltip (NFR-11).
  - A date in the future shows as "just now", because two clocks can differ. Below one minute the long form is "0 minutes".
  - The tooltip is never the only visible place. The absolute value is plain visible text on S3 (last commit and last sync in the header meta row, releases in the Releases tab, issues and PRs in the Community tab) and in each S4 item's meta line. S2 rows keep relative dates only, with no extra focus stop; the app name link leads to S3.
  - Durations use units h / d below 14 days and weeks after that.
  - Versions and tags are shown verbatim in mono.
  - Missing values show as "—" with an sr-only reason ("No releases").
- **Repo content:** shown as written (UTF-8, including Vietnamese), never machine-truncated mid-grapheme. Truncation uses CSS ellipsis, so the full text stays in the DOM. The full text is also reachable without hover: the "Full descriptions" switch on S2 and the S3 header for descriptions, and GitHub for issue titles.

## 8. Usability validation
Not run: autopilot had no participants (A-UX7). Planned validation:

| Method | Participants | Tasks | Result | Changes made |
|---|---|---|---|---|
| Self-dogfooding diary (north star G5) | 1 (the maintainer, 4 weeks) | Weekly portfolio review; answer inbox items; check freshness | Not run — scheduled after MVP release | Pending |
| 5-user moderated test on the built MVP (QA stage, gstack) | 5 indie OSS makers (Assumption: recruited from the maintainer's network) | T1 import repos; T2 find the app needing most attention and explain why; T3 find an app's roadmap source; T4 clear the inbox for one app; T5 tell whether data is fresh and refresh one app | Not run | Pending |
| Keyboard-only and screen-reader walkthrough of J1–J5 | QA engineer | Same tasks T1–T5 with keyboard + NVDA/VoiceOver | Not run — QA stage (see `accessibility.md` §7) | Pending |
| Heuristic review of this spec against the PRD acceptance criteria | Design stage (self) | Trace every FR to a screen state | Done, revised after the first gate review found two gaps (FR-4 hide had no entry point; FR-5 fields were dropped below 1440 px). Every FR-1…FR-30 now maps to a named element in the §4 traceability table; FR-30 has no UI by design | Added S6 Sync center for FR-24/26/27; added the FR-4 hide entry points and the FR-5 field-by-width table |
