import type { components } from "@/platform/http/api-types.gen";

type InboxItem = components["schemas"]["InboxItem"];

/** The time at which the items below have waited as long as they say. */
export const INBOX_TIME = "2026-12-24T05:00:00.000Z";

const HOUR_MS = 3_600_000;
const DAY_HOURS = 24;
/** FR-9: 7 days for a pull request, 48 hours for an issue. */
const LIMIT_HOURS = { pull_request: 7 * DAY_HOURS, issue: 2 * DAY_HOURS } as const;

type Kind = InboxItem["kind"];

/** One item as the API sends it. Without changes it is an ordinary issue that waits for 5 hours. */
export function inboxItem(changes: Partial<InboxItem> & { waitsHours?: number } = {}): InboxItem {
  const { waitsHours = 5, ...rest } = changes;
  const {
    kind = "issue",
    number = 123,
    app = { id: "app-1", owner: "octo-org", name: "cli-tool" },
  } = rest;
  return {
    id: `item-${number}`,
    kind,
    number,
    title: "Crash when the configuration file is empty",
    url: `https://github.com/${app.owner}/${app.name}/${kind === "issue" ? "issues" : "pull"}/${number}`,
    app,
    author: { login: "mira-k", avatarUrl: "https://avatars.githubusercontent.com/u/1001?v=4" },
    isFirstTimeContributor: false,
    waitingSince: new Date(Date.parse(INBOX_TIME) - waitsHours * HOUR_MS).toISOString(),
    isOverThreshold: waitsHours > LIMIT_HOURS[kind],
    isDismissed: false,
    ...rest,
  };
}

/** The longest login that GitHub allows, in wide letters. */
export const LONGEST_LOGIN = "Wilhelmina-Montgomery-Hammersmith-Woods";
/** The longest name that GitHub allows for a repository has 100 characters. */
export const LONGEST_APP_NAME =
  "community-managed-workflow-automation-and-monitoring-dashboard-for-many-small-teams-and-old-machines";

const APPS = [
  "cli-tool",
  "devboard",
  "homelab-backup-scripts",
  "react-date-grid",
  "tiny-csv",
  "weather-station-firmware",
] as const;

type Row = readonly [
  Kind,
  waitsHours: number,
  app: (typeof APPS)[number],
  login: string | null,
  isFirstTime: boolean,
  title: string,
];

const PR = "pull_request";
const ISSUE = "issue";

/**
 * The standard fixture of R-028: what an inbox of a maintainer of small projects looks like, longest wait
 * first. Every third author is new, titles have 14 to 120 characters, one account is deleted.
 */
const ROWS: readonly Row[] = [
  [
    ISSUE,
    1_130,
    "homelab-backup-scripts",
    "torvik",
    false,
    "Restore fails if the target disk is smaller than the source",
  ],
  [
    ISSUE,
    770,
    "react-date-grid",
    "anna-lindqvist",
    true,
    "Week numbers are off by one in January for locales that start the week on Sunday",
  ],
  [PR, 612, "cli-tool", "dkov", false, "Add shell completion for fish"],
  [
    ISSUE,
    505,
    "weather-station-firmware",
    "Sensor-Freund",
    true,
    "Humidity stays at 100 % after a cold start",
  ],
  [PR, 430, "tiny-csv", "j-okafor", false, "fix: keep quotes in the last column"],
  [ISSUE, 388, "cli-tool", null, false, "Option --watch uses a full CPU core"],
  [ISSUE, 350, "devboard", "priya-raman", false, "Feature request: export the overview as CSV"],
  [PR, 310, "react-date-grid", "wei-chen-dev", true, "支持农历日期显示"],
  [ISSUE, 290, "homelab-backup-scripts", "BartVanDerMeer", false, "rsync exits with code 24"],
  [
    ISSUE,
    268,
    "react-date-grid",
    "sofia-m",
    false,
    "Keyboard focus is lost after the month changes, so arrow keys scroll the page instead of the grid",
  ],
  [PR, 240, "weather-station-firmware", "lukas-hofer-embedded", true, "Support the BME688 sensor"],
  [ISSUE, 215, "tiny-csv", "marta", false, "Types are missing for the streaming API"],
  [ISSUE, 190, "cli-tool", "yusuf-demir", true, "يتعطل البرنامج عند فتح ملف فارغ"],
  [PR, 172, "devboard", "nkechi", false, "docs: explain how to run behind a reverse proxy"],
  [PR, 160, "cli-tool", "gustavo-pereira-lima", true, "Translate the help texts to Portuguese"],
  [ISSUE, 151, "react-date-grid", "hannah-w", false, "Dark theme: selected range is hard to see"],
  [ISSUE, 140, "homelab-backup-scripts", "0xRaccoon", false, "How do I exclude a folder?"],
  [
    ISSUE,
    122,
    "devboard",
    "emil-s",
    true,
    "Setup page stays blank in Firefox 146 with strict tracking protection and a self-signed certificate",
  ],
  [PR, 118, "tiny-csv", "kaito-mori", false, "perf: read in chunks of 64 KB"],
  [
    ISSUE,
    101,
    "weather-station-firmware",
    "rosa-delgado",
    false,
    "Station does not reconnect after the router restarts",
  ],
  [ISSUE, 96, "cli-tool", "tomasz-wojcik", true, "Error message shows [object Object]"],
  [PR, 90, "react-date-grid", "sofia-m", false, "Bump the peer dependency range to React 19"],
  [ISSUE, 77, "tiny-csv", "ingrid", false, "Empty lines at the end of a file become a row"],
  [ISSUE, 70, "cli-tool", "samir-haddad", false, "Config is not read from XDG_CONFIG_HOME"],
  [PR, 61, "homelab-backup-scripts", "first-patch-2026", true, "Fix typo in README"],
  [ISSUE, 52, "devboard", "olga-petrova", false, "Не работает поиск по названию"],
  [ISSUE, 49, "react-date-grid", "mateo-r", true, "Cannot select a range that ends today"],
  [PR, 41, "cli-tool", "dkov", false, "Print the path of the configuration file with --verbose"],
  [ISSUE, 36, "weather-station-firmware", "ben-cartwright", false, "Build fails with PlatformIO 7"],
  [ISSUE, 30, "tiny-csv", "clara-fontaine", true, "Support for semicolons"],
  [PR, 26, "devboard", "priya-raman", false, "Remember the sort order of the overview"],
  [ISSUE, 22, "cli-tool", "noah-b", false, "v2.4.0 is missing from Homebrew"],
  [ISSUE, 15, "react-date-grid", "aiko", false, "Tooltip covers the day below"],
  [
    PR,
    11,
    "tiny-csv",
    "ravi-shankar-iyer",
    true,
    "Add a benchmark against the three most used parsers, with a script that downloads the data first",
  ],
  [ISSUE, 8, "homelab-backup-scripts", "torvik", false, "Log file grows without a limit"],
  [ISSUE, 5, "devboard", "hugo-l", false, "Wrong plural in German"],
  [
    PR,
    3,
    "weather-station-firmware",
    "lukas-hofer-embedded",
    false,
    "Lower the power use in deep sleep",
  ],
  [ISSUE, 2, "cli-tool", "zoe-martin", true, "Segfault on Alpine"],
  [ISSUE, 1, "react-date-grid", "wei-chen-dev", false, "Question about time zones"],
  [PR, 0.2, "cli-tool", "samir-haddad", false, "Read XDG_CONFIG_HOME (closes #70)"],
];

export const STANDARD_INBOX: readonly InboxItem[] = ROWS.map(
  ([kind, waitsHours, name, login, isFirstTimeContributor, title], index) =>
    inboxItem({
      id: `standard-${index}`,
      kind,
      waitsHours,
      number: 1_240 - index * 31,
      title,
      app: { id: `app-${APPS.indexOf(name)}`, owner: "octo-org", name },
      author:
        login === null
          ? null
          : { login, avatarUrl: `https://avatars.githubusercontent.com/u/${1_000 + index}?v=4` },
      isFirstTimeContributor,
    }),
);

/** Every state of R-028 and of the design, by name. */
export const INBOX_STATES = {
  issue: inboxItem(),
  pullRequest: inboxItem({
    kind: "pull_request",
    number: 45,
    waitsHours: 72,
    title: "Add shell completion for fish",
  }),
  overThreshold: inboxItem({
    kind: "pull_request",
    number: 46,
    waitsHours: 240,
    title: "Support the BME688 sensor",
  }),
  firstTime: inboxItem({ number: 47, isFirstTimeContributor: true }),
  dismissed: inboxItem({ number: 48, waitsHours: 240, isDismissed: true }),
  longest: inboxItem({
    number: 1_234_567,
    waitsHours: 240,
    isFirstTimeContributor: true,
    title: "The table does not keep its order after a refresh. ".repeat(6).slice(0, 256),
    app: { id: "app-2", owner: "octo-org", name: LONGEST_APP_NAME },
    author: { login: LONGEST_LOGIN, avatarUrl: null },
  }),
  withoutPicture: inboxItem({ number: 49, author: { login: "mira-k", avatarUrl: null } }),
  deletedAccount: inboxItem({ number: 50, author: null }),
  rightToLeft: inboxItem({
    number: 51,
    title: "النص من اليمين إلى اليسار يظهر معكوسا في cli-tool",
  }),
  longRightToLeft: inboxItem({
    number: 52,
    title: "النص من اليمين إلى اليسار يظهر معكوسا ".repeat(6).trim(),
  }),
  chinese: inboxItem({ number: 53, title: "表格在刷新后不保持顺序".repeat(8) }),
  markup: inboxItem({ number: 54, title: `<img src=x onerror="alert(1)"> & <b>bold</b>` }),
} as const satisfies Record<string, InboxItem>;
