// Generated from messages/en.json by i18n/messages.test.ts. Do not edit.
export type Messages = {
  "app": {
    "name": "DevBoard",
    "titleTemplate": "%s · DevBoard"
  },
  "common": {
    "back": "Back",
    "cancel": "Cancel",
    "checkAgain": "Check again",
    "checkConnection": "Check your connection.",
    "clearFilters": "Clear filters",
    "clearSearch": "Clear search",
    "close": "Close",
    "continue": "Continue",
    "goToOverview": "Go to overview",
    "importRepositories": "Import repositories",
    "labelWithCount": "{label} ({count, number})",
    "missingValue": "—",
    "notifications": "Notifications",
    "openGithubAppSettings": "Open GitHub App settings",
    "opensExternalSite": "(opens external site)",
    "opensGithub": "(opens GitHub)",
    "refresh": "Refresh",
    "refreshAll": "Refresh all",
    "refreshApp": "Refresh {app}",
    "required": "(required)",
    "retry": "Retry",
    "source": "from {source}",
    "syncDetails": "Sync details",
    "tryAgain": "Try again",
    "undo": "Undo",
    "view": "View"
  },
  "time": {
    "justNow": "just now",
    "ago": {
      "minutes": "{count, number} min ago",
      "hours": "{count, number} h ago",
      "days": "{count, number} d ago",
      "weeks": "{count, number} wk ago"
    },
    "old": {
      "minutes": "{count, number} min old",
      "hours": "{count, number} h old",
      "days": "{count, number} d old",
      "weeks": "{count, number} wk old"
    },
    "short": {
      "seconds": "{count, number} s",
      "minutes": "{count, number} min",
      "minutesAndSeconds": "{minutes, number} min {seconds, number} s",
      "hours": "{count, number} h",
      "days": "{count, number} d",
      "weeks": "{count, number} wk"
    },
    "long": {
      "minutes": "{count, plural, one {# minute} other {# minutes}}",
      "hours": "{count, plural, one {# hour} other {# hours}}",
      "days": "{count, plural, one {# day} other {# days}}",
      "weeks": "{count, plural, one {# week} other {# weeks}}"
    },
    "waiting": "waiting {duration}",
    "waitingName": "waiting {duration}, since {since, date, day} {since, time, clock}",
    "since": "since {since, date, moment}",
    "day": "{at, date, day}",
    "clock": "{at, time, clock}",
    "moment": "{at, date, moment}",
    "ageAndMoment": "{age} · {at, date, moment}"
  },
  "status": {
    "idea": "Idea",
    "building": "Building",
    "released": "Released",
    "maintained": "Maintained",
    "archived": "Archived"
  },
  "sync": {
    "synced": "Synced {age}",
    "syncing": "Syncing…",
    "failed": "Sync failed",
    "never": "Not synced yet",
    "unavailable": "Sync status unavailable",
    "importing": "Importing {done, number} of {total, number}",
    "lastSyncFailed": "Last sync failed: {reason}.",
    "stale": "Data is {age} because syncing is behind. Showing cached data.",
    "githubUnavailable": "GitHub isn't responding. DevBoard tries again by itself.",
    "pausedForBudget": "Paused to stay under 50% of GitHub's hourly limit. Resumes at {resumesAt, time, clock}.",
    "pausedForRateLimit": "Paused because GitHub asked DevBoard to wait. Resumes at {resumesAt, time, clock}.",
    "excessPermissions": "DevBoard's GitHub App has more access than it needs. Syncing has stopped. Set its permissions back to read-only on GitHub.",
    "reason": {
      "access_revoked": "GitHub returned 404: repository access revoked",
      "connection_error": "DevBoard couldn't connect to GitHub",
      "github_unavailable": "GitHub isn't responding",
      "github_error": "GitHub returned an error",
      "rate_limited": "GitHub's rate limit was reached",
      "timeout": "the sync took too long",
      "invalid_response": "GitHub's answer couldn't be read",
      "worker_stopped": "the sync was interrupted",
      "internal_error": "DevBoard had an internal error"
    },
    "toast": {
      "refreshingAll": "Refreshing {count, plural, one {# app} other {# apps}}",
      "appSynced": "Synced {app} in {duration}",
      "appFailed": "Couldn't sync {app}: {reason}.",
      "allSynced": "Synced {count, plural, one {# app} other {# apps}} in {duration}",
      "allSyncedWithFailures": "Synced {count, plural, one {# app} other {# apps}} in {duration} · {failed, number} failed",
      "refreshNotStarted": "Couldn't start the refresh."
    }
  },
  "shell": {
    "skipToContent": "Skip to main content",
    "primaryNavigation": "Primary",
    "breadcrumb": "Breadcrumb",
    "overview": "Overview",
    "inbox": "Inbox",
    "settings": "Settings",
    "inboxBadgeOverflow": "99+",
    "inboxWithCount": "Inbox, {count, plural, one {# item waiting} other {# items waiting}}",
    "inboxWaiting": ", {count, plural, one {# item waiting} other {# items waiting}}",
    "openSearch": "Search apps and actions",
    "searchShortcut": "⌘K",
    "searchShortcutOther": "Ctrl K",
    "expandNavigation": "Expand navigation",
    "collapseNavigation": "Collapse navigation",
    "closeNavigation": "Close navigation",
    "showMoreBreadcrumbs": "Show the full path",
    "accountMenu": "Account menu for @{login}",
    "signOut": {
      "label": "Sign out",
      "pending": "Signing out…",
      "failed": "Couldn't sign you out.",
      "rateLimited": "Couldn't sign you out: too many requests. Wait a moment, then try again.",
      "unconfirmed": "Couldn't confirm that you're signed out. Check your connection, then try again."
    },
    "changeTheme": "Change theme",
    "theme": {
      "light": "Light",
      "dark": "Dark",
      "system": "System"
    }
  },
  "signIn": {
    "title": "Sign in",
    "heading": "Your whole portfolio, synced from git.",
    "description": "DevBoard shows the status, releases and community activity of your GitHub repositories in one place.",
    "submit": "Sign in with GitHub",
    "redirecting": "Redirecting to GitHub…",
    "readOnly": "Read-only access. DevBoard never writes to GitHub.",
    "failed": "GitHub sign-in didn't complete. Try again — if it keeps failing, check that the GitHub App is installed for this instance.",
    "deleted": "All DevBoard data was deleted. To disconnect fully, uninstall the GitHub App in your GitHub settings.",
    "signedOutEverywhere": "You're signed out everywhere. Every DevBoard session has ended.",
    "preview": {
      "trailNotes": {
        "name": "trail-notes",
        "description": "Offline maps for long hikes",
        "release": "v2.4.0"
      },
      "tinyLedger": {
        "name": "tiny-ledger",
        "description": "Bookkeeping for one person",
        "release": "v0.9.1"
      },
      "paperKit": {
        "name": "paper-kit",
        "description": "React components for printed pages",
        "release": "v1.12.3"
      }
    }
  },
  "accessDenied": {
    "title": "Access denied",
    "heading": "This DevBoard belongs to another account",
    "body": "You signed in as <name>@{login}</name>. Only the instance owner can use it.",
    "bodyWithoutLogin": "Only the instance owner can use it.",
    "signInAgain": "Sign in with another account"
  },
  "onboarding": {
    "heading": "Set up DevBoard",
    "stepper": "Setup steps",
    "stepOf": "Step {step, number} of {total, number} · {label}",
    "stepDone": "Done",
    "steps": {
      "connect": "Connect",
      "scope": "Scope",
      "import": "Import"
    },
    "connect": {
      "heading": "Connect GitHub",
      "permissionRead": "Read",
      "permissions": {
        "metadata": "Metadata",
        "contents": "Contents",
        "issues": "Issues",
        "pull_requests": "Pull requests"
      },
      "why": "Why these permissions?",
      "whyIntro": "DevBoard only reads from GitHub. It uses each permission for one part of your portfolio:",
      "whyPermissions": {
        "metadata": "Names, descriptions, topics, stars and forks.",
        "contents": "Commits, releases, the roadmap, user journeys, workflow stages and package names.",
        "issues": "Open issues and how long they have waited.",
        "pull_requests": "Open pull requests and their reviews."
      },
      "personalOnly": "DevBoard reads repositories owned by your personal GitHub account. Organisation repositories aren't supported.",
      "install": "Install GitHub App (read-only)",
      "checking": "Checking the installation…",
      "installed": "GitHub App installed",
      "notInstalled": "The GitHub App installation didn't finish. Retry, or install it from GitHub and return here.",
      "statusFailed": "Couldn't check the GitHub connection."
    },
    "scope": {
      "heading": "Choose repositories",
      "repositories": "Repositories",
      "all": "All repositories",
      "selected": "Only selected repositories (chosen on GitHub)",
      "controlledByGithub": "GitHub controls which repositories DevBoard can read. Change this in the GitHub App settings.",
      "includeForks": "Include forks",
      "includeForksHelp": "Import repositories you forked from someone else.",
      "includeArchived": "Include archived repositories",
      "includeArchivedHelp": "Import repositories you archived on GitHub.",
      "preview": "{count, plural, one {# repository} other {# repositories}} will be imported",
      "previewWithExclusions": "{count, plural, one {# repository} other {# repositories}} will be imported ({exclusions} excluded)",
      "excludedForks": "{count, plural, one {# fork} other {# forks}}",
      "excludedArchived": "{count, plural, one {# archived repository} other {# archived repositories}}",
      "excludedPurged": "{count, plural, one {# purged repository} other {# purged repositories}}",
      "previewFailed": "Couldn't count the repositories.",
      "nothingToImport": "No repositories match these choices. Include forks or archived repositories to import them.",
      "empty": {
        "heading": "No repositories were shared with DevBoard",
        "body": "Adjust the GitHub App's repository access, then come back."
      },
      "start": "Start import",
      "startFailed": "Couldn't start the import."
    },
    "import": {
      "heading": "Import",
      "starting": "Starting the import…",
      "progress": "Importing {done, number} of {total, plural, one {# repository} other {# repositories}}",
      "recent": "Recently imported",
      "itemImported": "Imported",
      "itemFailed": "Failed",
      "finished": "{count, plural, one {# app} other {# apps}} imported in {duration}. Star history is backfilling in the background.",
      "partial": "{done, number} of {total, number} imported. {failed, plural, one {# repository} other {# repositories}} failed:",
      "retryFailed": "Retry failed",
      "stopped": "The import stopped after {done, number} of {total, plural, one {# repository} other {# repositories}}. The imported apps are safe.",
      "resume": "Resume import",
      "statusFailed": "Couldn't load the import progress.",
      "openOverview": "Open overview"
    }
  },
  "overview": {
    "heading": "Overview",
    "appCount": "{count, plural, one {# app} other {# apps}}",
    "attentionSummary": "Attention summary",
    "apps": "Apps",
    "strip": {
      "needAttention": "{count, plural, one {# app needs attention} other {# apps need attention}}",
      "prsAwaiting": "{count, plural, one {# PR} other {# PRs}} awaiting review",
      "unansweredIssues": "{count, plural, one {# unanswered issue} other {# unanswered issues}}",
      "syncErrors": "{count, plural, one {# sync error} other {# sync errors}}",
      "allClear": "Nothing needs attention"
    },
    "toolbar": {
      "filter": "Filter apps",
      "filterPlaceholder": "Name, description or topic",
      "status": "Status",
      "allStatuses": "All",
      "sort": "Sort by",
      "fullDescriptions": "Full descriptions",
      "view": "View as",
      "table": "Table",
      "cards": "Cards",
      "needsAttention": "Needs attention",
      "removeFilter": "Remove filter: {filter}",
      "resultCount": "{count, plural, one {# app shown} other {# apps shown}}"
    },
    "sort": {
      "attention": "Attention",
      "name": "Name",
      "activity": "Last activity",
      "release": "Latest release"
    },
    "caption": {
      "attention": "{count, plural, one {# app} other {# apps}}, sorted by attention score, highest first",
      "name": "{count, plural, one {# app} other {# apps}}, sorted by name, A to Z",
      "activity": "{count, plural, one {# app} other {# apps}}, sorted by last activity, newest first",
      "release": "{count, plural, one {# app} other {# apps}}, sorted by latest release, newest first"
    },
    "columns": {
      "app": "App",
      "status": "Status",
      "attention": "Attention",
      "latestRelease": "Latest release",
      "openIssues": "Open issues",
      "prsToReview": "PRs to review",
      "prsAndIssues": "PRs / issues",
      "lastCommit": "Last commit",
      "actions": "Links and actions"
    },
    "row": {
      "configFile": ".devboard.yml",
      "statusSetIn": "Status set in",
      "noDescription": "No description",
      "noReleases": "No releases",
      "noCommits": "No commits",
      "prs": "{count, plural, one {# PR} other {# PRs}}",
      "issues": "{count, plural, one {# issue} other {# issues}}",
      "prsAndIssuesName": "{prs, plural, one {# PR} other {# PRs}} to review, {issues, plural, one {# open issue} other {# open issues}}",
      "syncFailedName": "Sync failed for {app}, show details"
    },
    "empty": {
      "heading": "No apps to show",
      "body": "Import repositories from GitHub, or restore apps you've hidden.",
      "showHidden": "Show hidden apps"
    },
    "noMatch": {
      "query": "No apps match \"{query}\".",
      "queryAndStatus": "No apps match \"{query}\" in {status}.",
      "status": "No apps match the status {status}.",
      "attention": "No apps match the filter \"Needs attention\".",
      "filters": "No apps match these filters."
    },
    "loadFailed": "Couldn't load your apps. Your data is safe — this is a display error."
  },
  "attention": {
    "needsAttention": "Needs attention",
    "score": "Score {score, number}",
    "scoreName": "Attention score {score, number}, show breakdown",
    "breakdownHeading": "Attention score",
    "line": "+{points, number} {reason}",
    "rules": {
      "pr_waiting_over_7_days": "PR #{number} waiting {duration}",
      "pr_waiting": "PR #{number} waiting {duration}",
      "issue_waiting_over_48_hours": "Issue #{number} waiting {duration}",
      "issue_waiting": "Issue #{number} waiting {duration}",
      "sync_error": "Sync failed",
      "release_overdue": "New commits, but no release for more than 180 days"
    },
    "nothing": "Nothing adds to the score.",
    "archived": "Archived apps always score 0",
    "breakdownFailed": "Couldn't load the breakdown.",
    "reason": {
      "pull_request": "PR #{number} has waited {duration}",
      "issue": "Issue #{number} has waited {duration}"
    }
  },
  "appActions": {
    "menu": "Actions for {app}",
    "links": "Links",
    "app": "App",
    "refresh": "Refresh app",
    "hide": "Hide app",
    "hideNamed": "Hide {app}",
    "hidden": "{app} hidden. It won't sync until you unhide it.",
    "restored": "{app} restored.",
    "restoredAndSyncing": "{app} restored. Syncing now.",
    "hideFailed": "Couldn't hide {app}.",
    "unhideFailed": "Couldn't unhide {app}.",
    "link": {
      "github": "Repository",
      "homepage": "Live site",
      "docs": "Docs",
      "demo": "Demo",
      "site": "Live site",
      "package": "Package"
    }
  },
  "appDetail": {
    "tabTitle": "{app} · {tab}",
    "tabs": {
      "label": "App sections",
      "overview": "Overview",
      "releases": "Releases",
      "community": "Community",
      "trends": "Trends"
    },
    "header": {
      "derived": "Derived",
      "setInConfig": "set in .devboard.yml",
      "howDerived": "How status is derived",
      "howDerivedIntro": "DevBoard uses the first rule that fits:",
      "rules": {
        "archived": "The repository is archived on GitHub.",
        "idea": "There is no published release, and the workflow stage comes before implementation. Without a workflow file: 5 commits or fewer.",
        "building": "There is no published release, and the app is past the idea stage.",
        "released": "The latest release is at most 30 days old.",
        "maintained": "The latest release is more than 30 days old."
      },
      "overrideHint": "To set the status yourself, add it to .devboard.yml in the repository.",
      "stars": "{count, plural, one {# star} other {# stars}}",
      "forks": "{count, plural, one {# fork} other {# forks}}",
      "licence": "Licence: {licence}",
      "noLicence": "No licence",
      "topics": "Topics",
      "lastCommit": "Last commit {age} · {at, date, moment}",
      "loadFailed": "Couldn't load {app}. Your data is safe — this is a display error."
    },
    "config": {
      "unknownKey": "`.devboard.yml` couldn't be parsed (line {line}: unknown key `{key}`). Using derived values.",
      "invalidAtLine": "`.devboard.yml` couldn't be parsed (line {line}: the content isn't valid). Using derived values.",
      "invalid": "`.devboard.yml` couldn't be parsed. Using derived values.",
      "invalidStatus": "`.devboard.yml` couldn't be parsed (line {line}: the status must be idea, building, released, maintained or archived). Using derived values.",
      "invalidLink": "`.devboard.yml` couldn't be parsed (line {line}: the link isn't a web address). Using derived values.",
      "tooLarge": "`.devboard.yml` was ignored: it is larger than 1 MB. Using derived values."
    },
    "roadmap": {
      "heading": "Roadmap",
      "releasePlan": "\"Release plan\" in docs/product/prd.md",
      "milestones": "GitHub milestones",
      "milestoneDue": "Due {due, date, day}",
      "milestoneNoDue": "No due date",
      "milestoneProgress": "{share, number, percent}",
      "milestoneProgressName": "{milestone}: {share, number, percent} complete",
      "tooLarge": "{file} wasn't read: it is larger than 1 MB.",
      "tooSlow": "{file} wasn't read: it took too long to process.",
      "failed": "{file} wasn't read: it couldn't be processed.",
      "empty": {
        "heading": "No roadmap found",
        "body": "DevBoard looked in ROADMAP.md, docs/roadmap.md, docs/product/roadmap.md, the PRD's Release plan, and GitHub milestones."
      },
      "loadFailed": "Couldn't load the roadmap."
    },
    "journeys": {
      "heading": "User journeys",
      "id": "ID",
      "persona": "Persona",
      "journey": "Journey",
      "story": "Story",
      "priority": "Priority",
      "asWritten": "Couldn't read a journeys table, so the section is shown as written.",
      "empty": {
        "heading": "No user journeys found",
        "body": "Checked docs/product/prd.md, docs/ux/user-journeys.md, docs/design/ux-spec.md."
      },
      "loadFailed": "Couldn't load the user journeys."
    },
    "workflow": {
      "heading": "Workflow stage",
      "stages": {
        "intake": "Intake",
        "product": "Product",
        "design": "Design",
        "architecture": "Architecture",
        "specification": "Specification",
        "implementation": "Implementation",
        "qa": "QA",
        "deployment": "Deployment",
        "maintenance": "Maintenance"
      },
      "current": "Current",
      "approved": "Approved",
      "status": {
        "pending": "Pending",
        "in_progress": "In progress",
        "completed": "Completed",
        "failed": "Failed",
        "blocked": "Blocked"
      },
      "tooLarge": "workflow/state.json was ignored: it is larger than 1 MB.",
      "invalid": "workflow/state.json was ignored: it doesn't match the expected schema.",
      "loadFailed": "Couldn't load the workflow stage."
    },
    "packages": {
      "heading": "Packages",
      "npm": "npm",
      "pypi": "PyPI",
      "version": "Latest version {version}",
      "unavailable": "Version unavailable — registry lookup failed",
      "private": "Version not checked for private repositories",
      "loadFailed": "Couldn't load the packages."
    },
    "releases": {
      "heading": "Releases",
      "latest": "Latest",
      "showMore": "Show more",
      "showLess": "Show less",
      "showMoreName": "Show more of the notes for {tag}",
      "showLessName": "Show less of the notes for {tag}",
      "noNotes": "No release notes",
      "notesTooLarge": "The release notes aren't shown: they are larger than 1 MB.",
      "notesTooSlow": "The release notes aren't shown: they took too long to process.",
      "notesFailed": "The release notes aren't shown: they couldn't be processed.",
      "viewOnGithub": "View on GitHub",
      "empty": {
        "heading": "No published releases yet",
        "body": "Releases you publish on GitHub appear here."
      },
      "loadFailed": "Couldn't load releases."
    },
    "community": {
      "heading": "Community",
      "openIssues": "Open issues",
      "openPrs": "Open PRs",
      "contributors": "Contributors",
      "contributorsOverflow": "500+",
      "recentIssues": "Recent issues",
      "recentPrs": "Recent pull requests",
      "noIssues": "No issues yet.",
      "noPrs": "No pull requests yet.",
      "opened": "opened {age} · {at, date, moment}",
      "state": {
        "open": "Open",
        "closed": "Closed",
        "merged": "Merged"
      },
      "unknownAuthor": "Unknown author",
      "contributions": "{count, plural, one {# contribution} other {# contributions}}",
      "noContributors": "No contributors yet.",
      "empty": {
        "heading": "No open issues or pull requests",
        "body": "New issues and pull requests appear here after the next sync."
      },
      "loadFailed": "Couldn't load community activity."
    },
    "trends": {
      "heading": "Trends",
      "series": {
        "stars": "Stars",
        "forks": "Forks",
        "openIssues": "Open issues",
        "contributors": "Contributors"
      },
      "historySince": "History since {since, date, day}",
      "partialHistory": "Partial history",
      "backfillRunning": "Star history is still loading from GitHub",
      "backfillFailed": "Star history could not be loaded. Showing data since {since, date, day}",
      "totalsDiffer": "GitHub's history adds up to {historyTotal, plural, one {# star} other {# stars}}; the current total is {currentTotal, number}.",
      "githubCalendar": "Days follow GitHub's calendar, which may differ from yours.",
      "empty": "No history yet",
      "viewAs": "Show {series} as",
      "chart": "Chart",
      "table": "Table",
      "tableCaption": "{series} per day",
      "date": "Date",
      "summary": "{series} over time: {total, number} total, {change}, {history}, starts {since, date, day}",
      "summaryChange": "{direction, select, up {up {amount, number}} down {down {amount, number}} other {unchanged}} in the last {days, plural, one {# day} other {# days}}",
      "summaryPartial": "partial history",
      "summaryFull": "full history",
      "loadFailed": "Couldn't load the {series} history."
    }
  },
  "responseTime": {
    "heading": "Response time",
    "medianLine": "Median first response: {duration} ({days, plural, one {# day} other {# days}}) · target {target}",
    "medianLabel": "Median first response",
    "window": "{days, plural, one {# day} other {# days}}",
    "target": "target {target}",
    "met": "Target met",
    "notMet": "Target not met",
    "empty": "No community issues or PRs were answered in this period.",
    "answered": "{count, plural, one {# item answered} other {# items answered}}",
    "chartSummary": "Median first response: {values}, target {target}",
    "chartValue": "{duration} over {days, plural, one {# day} other {# days}}",
    "viewAs": "Show response time as",
    "chart": "Chart",
    "table": "Table",
    "period": "Period",
    "median": "Median",
    "targetColumn": "Target",
    "loadFailed": "Couldn't load the response time."
  },
  "contributor": {
    "firstTime": "First-time contributor",
    "ghost": "ghost"
  },
  "prose": {
    "image": "Image: {alt}",
    "imageWithoutAlt": "Image from {host}"
  },
  "inbox": {
    "heading": "Inbox",
    "items": "Items",
    "itemCount": "{count, plural, one {# item} other {# items}}",
    "type": {
      "issue": "Issue",
      "pull_request": "Pull request"
    },
    "filters": {
      "open": "Filters",
      "openWithCount": "Filters, {count, number} applied",
      "app": "App",
      "allApps": "All apps",
      "appsSelected": "{count, plural, one {# app} other {# apps}} selected",
      "searchApps": "Find an app",
      "noApps": "No apps found.",
      "type": "Type",
      "all": "All",
      "issues": "Issues",
      "prs": "PRs",
      "firstTimeOnly": "First-time contributors only",
      "showDismissed": "Show dismissed",
      "showResults": "Show {count, plural, one {# item} other {# items}}"
    },
    "openOnGithub": "Open on GitHub",
    "openNamed": "Open {item} on GitHub",
    "dismiss": "Dismiss",
    "dismissNamed": "Dismiss {item}",
    "dismissed": "Dismissed",
    "restore": "Restore",
    "restoreNamed": "Restore {item}",
    "since": "since <date></date>",
    "loadMore": "Load more",
    "empty": {
      "heading": "All caught up",
      "body": "No community issues or pull requests are waiting on you. Last synced {age}.",
      "bodyNeverSynced": "No community issues or pull requests are waiting on you."
    },
    "noMatch": "No items match these filters.",
    "appsFailed": "{count, plural, one {# app failed to sync, so its items} other {# apps failed to sync, so their items}} may be out of date.",
    "loadFailed": "Couldn't load the inbox.",
    "toast": {
      "dismissed": "Dismissed until there's new activity.",
      "restored": "Restored to your inbox.",
      "dismissFailed": "Couldn't dismiss the item.",
      "restoreFailed": "Couldn't restore the item."
    }
  },
  "settings": {
    "heading": "Settings",
    "navigation": "Settings",
    "loadFailed": "Couldn't load your settings.",
    "sync": {
      "heading": "Sync",
      "description": "How often DevBoard reads from GitHub, and how much of the hourly limit it uses.",
      "interval": "Sync interval",
      "intervalOption": "{count, plural, one {# minute} other {# minutes}}",
      "intervalHelp": "Minimum 5 minutes",
      "intervalInvalid": "Interval must be 5 minutes or more.",
      "intervalFailed": "Couldn't save the sync interval.",
      "intervalSaved": "Sync interval saved.",
      "webhooks": "Webhooks",
      "webhooksReceiving": "Receiving webhooks — last delivery {age} · {at, date, moment}",
      "webhooksNotConfigured": "Webhooks not configured. Scheduled sync normally keeps data fresh within 15 minutes.",
      "webhooksWaiting": "Waiting for the first webhook delivery.",
      "webhooksFailed": "Couldn't load the webhook status.",
      "setupGuide": "Setup guide"
    },
    "budget": {
      "heading": "Rate-limit budget",
      "usage": "{used, number} of {limit, number} requests used this hour ({share, number, percent}). DevBoard stops at 50%. Resets at {resetsAt, time, clock}.",
      "nearCap": "Near the 50% cap. Syncs may be delayed.",
      "unavailable": "Budget unavailable. GitHub didn't return a rate limit. Syncing continues with the last known budget."
    },
    "apps": {
      "heading": "Apps",
      "description": "Hide apps you don't want to see, or bring them back.",
      "visible": "Visible apps",
      "find": "Find an app",
      "app": "App",
      "status": "Status",
      "actions": "Actions",
      "action": "Action",
      "hide": "Hide",
      "noVisible": "No visible apps.",
      "noMatch": "No apps match \"{query}\".",
      "pagination": "Pages of visible apps",
      "page": "Page {page, number} of {total, number}",
      "previousPage": "Previous page",
      "nextPage": "Next page",
      "hidden": "Hidden apps",
      "hiddenOn": "Hidden {hiddenAt, date, day}",
      "unhide": "Unhide",
      "unhideNamed": "Unhide {app}",
      "purge": "Purge data…",
      "purgeNamed": "Purge data for {app}…",
      "purgedRepository": "Purged repository · ID {repositoryId}",
      "purged": "Purged",
      "readmit": "Unhide and re-import",
      "readmitNamed": "Unhide and re-import repository {repositoryId}",
      "readmitStarted": "Repository {repositoryId} is importing again.",
      "readmitFailed": "Couldn't re-import repository {repositoryId}.",
      "noHidden": "No hidden apps. Apps you hide are listed here.",
      "loadFailed": "Couldn't load the apps."
    },
    "purgeDialog": {
      "title": "Purge data for {app}?",
      "body": "This deletes all synced issues, PRs, releases, files and history for this app. DevBoard keeps only the repository ID, so it isn't re-imported. Unhiding it later re-imports from scratch.",
      "confirm": "Purge data",
      "pending": "Purging…",
      "done": "Data purged for {app}.",
      "notPurged": "The purge didn't finish. Nothing was purged.",
      "checking": "Checking whether it finished…",
      "visibleAgain": "This app was made visible in another tab, so it wasn't purged.",
      "unknown": "We couldn't confirm whether the purge finished. Check your connection."
    },
    "appearance": {
      "heading": "Appearance",
      "description": "These choices are kept in this browser.",
      "theme": "Theme",
      "density": "Table density",
      "compact": "Compact",
      "comfortable": "Comfortable",
      "singleKeyShortcuts": "Single-key shortcuts",
      "singleKeyShortcutsHelp": "`/`, `g o`, `g i`, `g s`, `r` and `?`. Turn off if they conflict with your assistive technology."
    },
    "account": {
      "heading": "Account",
      "description": "Your GitHub connection, your sessions and your data.",
      "connection": "GitHub connection",
      "signedInAs": "Signed in as @{login}",
      "scopeAll": "All repositories ({count, number})",
      "scopeSelected": "Selected repositories ({count, number})",
      "manage": "Manage on GitHub",
      "status": {
        "not_installed": "Not connected",
        "checking": "Checking the connection…",
        "connected": "Connected",
        "suspended": "Suspended",
        "excess_permissions": "Too much access"
      },
      "notInstalledHelp": "The GitHub App isn't installed, so DevBoard can't sync.",
      "suspendedHelp": "The GitHub App is suspended on GitHub, so DevBoard can't sync. Your data stays.",
      "connectionFailed": "Couldn't load the GitHub connection.",
      "signOutEverywhere": "Sign out everywhere",
      "signOutEverywhereHelp": "Ends every DevBoard session, including this one.",
      "signingOut": "Signing out…",
      "signOutEverywhereFailed": "Couldn't confirm that every session ended. Other devices may still be signed in."
    },
    "danger": {
      "heading": "Danger zone",
      "help": "Deletes everything DevBoard has stored. Your GitHub repositories don't change.",
      "open": "Delete all data…"
    },
    "deleteDialog": {
      "title": "Delete all data?",
      "body": "This deletes everything DevBoard has stored, and can't be undone:",
      "items": {
        "apps": "All apps with their issues, PRs, releases, files and history",
        "tokens": "The stored GitHub tokens",
        "settings": "Your settings and hidden apps",
        "sessions": "Every session, so you are signed out"
      },
      "uninstall": "To fully disconnect, uninstall the GitHub App from your <link>GitHub settings</link>.",
      "confirmation": "Your GitHub login",
      "confirmationHelp": "Type your GitHub login ({login}) to confirm.",
      "confirm": "Delete all data",
      "pending": "Deleting…",
      "notDeleted": "Deletion didn't finish. Nothing was deleted, and you're still signed in.",
      "checking": "Checking whether it finished… This can take up to a minute.",
      "unknown": "We couldn't confirm whether the deletion finished. Check your connection."
    }
  },
  "syncCenter": {
    "title": "Sync",
    "description": "How fresh each app's data is.",
    "filters": "Show apps by state",
    "fresh": "Fresh {count, number}",
    "stale": "Stale {count, number}",
    "failed": "Failed {count, number}",
    "deferred": "Deferred {count, number}",
    "list": "Apps",
    "showReason": "Show why {app} failed",
    "deferredUntil": "Deferred until {until, time, clock}",
    "deferredWithoutTime": "Deferred",
    "budget": "{share, number, percent} of the hourly limit used · cap 50%",
    "empty": {
      "heading": "No apps to sync",
      "body": "Import repositories, or unhide an app, to start syncing."
    },
    "hiddenApps": "Hidden apps",
    "noMatch": "No apps in this state.",
    "showAll": "Show all apps",
    "loadFailed": "Couldn't load sync status."
  },
  "palette": {
    "title": "Command palette",
    "label": "Search apps and actions",
    "placeholder": "App, screen or action",
    "groups": {
      "apps": "Apps",
      "goTo": "Go to",
      "actions": "Actions"
    },
    "settingsSection": "Settings › {section}",
    "toggleTheme": "Toggle theme",
    "loading": "Loading apps…",
    "noResults": "No results for \"{query}\".",
    "searchUnavailable": "App search unavailable",
    "resultCount": "{count, plural, =0 {No results} one {# result} other {# results}}"
  },
  "shortcuts": {
    "title": "Keyboard shortcuts",
    "keys": "Keys",
    "action": "Action",
    "off": "Off",
    "groups": {
      "global": "Global",
      "overview": "Overview",
      "app": "App"
    },
    "actions": {
      "openPalette": "Open the command palette",
      "toggleNavigation": "Show or hide the navigation",
      "goToOverview": "Go to Overview",
      "goToInbox": "Go to Inbox",
      "goToSettings": "Go to Settings",
      "showShortcuts": "Show keyboard shortcuts",
      "focusNotifications": "Move focus to notifications",
      "focusSearch": "Move focus to the search field",
      "refreshApp": "Refresh the app"
    }
  },
  "errorPage": {
    "notFound": {
      "heading": "Page not found",
      "body": "The address may be wrong, or the page may have moved."
    },
    "unknownApp": {
      "heading": "This app isn't in your portfolio",
      "body": "It may no longer be shared with DevBoard."
    },
    "hiddenApp": {
      "heading": "{app} is hidden",
      "body": "Its data isn't being synced.",
      "unhide": "Unhide app"
    },
    "unexpected": {
      "heading": "Something went wrong",
      "body": "DevBoard couldn't show this page."
    },
    "reference": "Error reference: {reference}"
  },
  "problem": {
    "malformed_json": "DevBoard couldn't read the request. Reload the page and try again.",
    "validation_failed": "A value isn't valid. Check what you entered and try again.",
    "unauthenticated": "Your session has ended. Sign in again.",
    "csrf_rejected": "DevBoard couldn't check that this request came from you. Reload the page and try again.",
    "not_found": "This no longer exists. Reload the page.",
    "app_visible": "This app was made visible in another tab, so it wasn't purged.",
    "no_visible_apps": "There are no visible apps to refresh.",
    "not_connected": "GitHub isn't connected. Install the GitHub App first.",
    "payload_too_large": "The request is too large.",
    "unsupported_media_type": "DevBoard doesn't accept this type of request. Reload the page and try again.",
    "wrong_host": "DevBoard isn't set up for this address. Open it at the address it was installed for.",
    "rate_limited": "Too many requests. Wait a moment, then try again.",
    "confirmation_mismatch": "This doesn't match your GitHub login.",
    "deletion_id_expired": "This confirmation has expired. Close the dialog and start again.",
    "rolled_back": "The change didn't finish. Nothing was changed.",
    "result_unknown": "We couldn't confirm whether the change finished.",
    "invalid_signature": "The signature of this delivery isn't valid.",
    "unavailable": "DevBoard isn't available right now. Try again in a moment.",
    "internal_error": "Something went wrong. Try again."
  }
};
