import type { createTranslator, Messages } from "next-intl";

type Translator = ReturnType<typeof createTranslator<Messages>>;

const APP = "owner/repo";
const day = (iso: string) => new Date(`${iso}T00:00:00+07:00`);
const moment = (time: string) => new Date(`${time}:00+07:00`);
const TWO_PM = moment("2026-12-23T14:00");

/**
 * The texts of specs/requirements.md that hold an amount, a date or a name, as the catalogue
 * formats them. Texts without an argument need no entry.
 */
export function requirementTexts(t: Translator): string[] {
  const minutesAgo = (count: number) => t("time.ago.minutes", { count });
  const daysWaiting = (count: number) => t("time.short.days", { count });
  const attentionReason = t("attention.rules.pr_waiting", {
    number: "42",
    duration: daysWaiting(10),
  });
  const forks = t("onboarding.scope.excludedForks", { count: 3 });
  const synced = t("sync.synced", { age: minutesAgo(3) });
  const syncedAt = t("time.moment", { at: moment("2026-12-23T13:02") });

  return [
    t.markup("accessDenied.body", { login: "login", name: (chunks) => chunks }),
    t("onboarding.scope.previewWithExclusions", { count: 42, exclusions: forks }),
    t("onboarding.import.progress", { done: 37, total: 100 }),
    t("onboarding.import.partial", { done: 96, total: 100, failed: 4 }),
    t("sync.importing", { done: 37, total: 100 }),
    t("appActions.hidden", { app: APP }),
    t("appActions.restored", { app: APP }),
    t("appActions.restoredAndSyncing", { app: APP }),
    t("appActions.hideFailed", { app: APP }),
    t("settings.apps.purgedRepository", { repositoryId: "123456789" }),
    t("settings.purgeDialog.done", { app: APP }),
    t("overview.strip.needAttention", { count: 7 }),
    t("overview.strip.prsAwaiting", { count: 12 }),
    t("overview.strip.unansweredIssues", { count: 9 }),
    t("overview.strip.syncErrors", { count: 2 }),
    t("overview.noMatch.queryAndStatus", { query: "foo", status: t("status.building") }),
    t("overview.toolbar.resultCount", { count: 12 }),
    t("appDetail.config.unknownKey", { line: "4", key: "stauts" }),
    t("attention.line", { points: 5, reason: attentionReason }),
    t("attention.scoreName", { score: 6 }),
    t("attention.reason.pull_request", {
      number: "42",
      duration: t("time.long.days", { count: 10 }),
    }),
    t("appDetail.header.loadFailed", { app: APP }),
    t("appDetail.roadmap.milestoneProgress", { share: 0.75 }),
    t("appDetail.trends.backfillFailed", { since: day("2026-12-03") }),
    t("appDetail.trends.totalsDiffer", { historyTotal: 118, currentTotal: 120 }),
    t("appDetail.trends.historySince", { since: day("2026-12-03") }),
    t("time.waiting", { duration: daysWaiting(10) }),
    t("time.waiting", { duration: daysWaiting(3) }),
    t("time.waiting", { duration: t("time.short.hours", { count: 5 }) }),
    t("inbox.empty.body", { age: minutesAgo(3) }),
    t("inbox.appsFailed", { count: 2 }),
    t("responseTime.medianLine", {
      duration: t("time.short.hours", { count: 31 }),
      days: 30,
      target: t("time.short.hours", { count: 48 }),
    }),
    t("sync.toast.appSynced", { app: APP, duration: t("time.short.seconds", { count: 12 }) }),
    t("sync.toast.refreshingAll", { count: 48 }),
    t("sync.toast.allSyncedWithFailures", {
      count: 48,
      duration: t("time.short.seconds", { count: 22 }),
      failed: 1,
    }),
    t("sync.pausedForBudget", { resumesAt: TWO_PM }),
    t("sync.stale", { age: t("time.old.minutes", { count: 42 }) }),
    `${synced} · ${syncedAt}`,
    t("settings.budget.usage", { used: 1625, limit: 6500, share: 0.25, resetsAt: TWO_PM }),
    t("settings.sync.webhooksReceiving", {
      age: minutesAgo(2),
      at: moment("2026-12-23T13:03"),
    }),
    t("time.moment", { at: moment("2026-12-22T14:05") }),
    `${t("prose.image", { alt: "alt text" })} ${t("common.opensExternalSite")}`,
    `${t("common.openGithubAppSettings")} ${t("common.opensGithub")}`,
  ];
}

/** Quoted parts of a longer text, with that text. */
export const SHOWN_AS_PART: Readonly<Record<string, string>> = {
  "No apps match": 'No apps match "foo" in Building.',
  "Release plan": '"Release plan" in docs/product/prd.md',
};

/** Quoted strings of specs/requirements.md that are not a text of the interface, with the reason. */
export const NOT_INTERFACE_TEXT: Readonly<Record<string, string>> = {
  "workflow/state.json was ignored: it <text>.":
    "a scenario outline; the rows of its table are appDetail.workflow.tooLarge and .invalid",
  "n of N": "the name of the pattern of sync.importing",
  "signed out everywhere": "the name of the notice signIn.signedOutEverywhere",
  "GitHub is down": "a text that must not show",
  "0": "the score itself, a number",
  status: "value of the role attribute",
  true: "value of aria-busy",
  step: "value of aria-current",
  "noopener noreferrer": "value of the rel attribute",
  en: "value of the lang attribute",
  implementation: "value of current_stage in workflow/state.json",
  none: "internal value of a missing stage",
  cli: "search text of a test",
  CLI: "search text of a test",
  "cli-tool": "app name of a test",
  abc: "wrong setting of a test",
  "Ứng dụng ghi chú": "description of a test repository",
  "ứng dụng": "search text of a test",
  cache: "value of the Clear-Site-Data header",
  up: "a migration step",
  tooltip: "a word of the PRD",
  "56 px / 2-line card": "a size of the design system",
  "10%": "a limit of a measurement",
  "more than 10% failing": "a class of a measurement",
  "Killed during a pause": "title of a scenario",
  "Data freshness": "title of a metric",
  "SR-n": "numbers of the threat model",
  Events: "title of a scenario",
  Later: "title of a list in the PRD",
};
