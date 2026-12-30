import type * as schema from "@/platform/db/schema";
import { createRandom } from "./random";

/*
 * Valid rows with few arguments. Every row names every column: a default of the database could bring in its
 * clock or a random ID. `write.ts` stores rows.
 *
 * Nobody is named. GitHub refuses a login with two hyphens in a row, and `.example` belongs to no one.
 */

type Row<T extends keyof typeof schema> = (typeof schema)[T] extends { $inferSelect: infer R }
  ? R
  : never;
type Values<T extends keyof typeof schema> = Partial<Row<T>>;

export type AppRow = Row<"apps">;
export type UserRow = Row<"githubUsers">;
export type ItemRow = Row<"activityItems">;

export interface FactoryOptions {
  /** The time of every row, unless a test gives another one. */
  readonly now: Date;
  /** Rows of two factory sets with different seeds fit into one database. From 0 to 999,999. */
  readonly seed?: number;
}

export const OWNER_LOGIN = "test--owner";
export const HOST = "https://github.example";
const IDS_PER_SEED = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

export const utcDay = (time: Date): string => time.toISOString().slice(0, 10);

export function createFactories({ now, seed = 1 }: FactoryOptions) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= IDS_PER_SEED) {
    throw new RangeError("The seed must be a whole number from 0 to 999999.");
  }
  const random = createRandom(seed);
  let made = 0;
  const number = () => ++made;
  /** Unique over all kinds of rows and all seeds, and far below 2^53. */
  const githubId = () => seed * IDS_PER_SEED + number();
  const repository = (app: AppRow) => `${HOST}/${app.ownerLogin}/${app.name}`;

  return {
    ownerProfile: (values: Values<"ownerProfile"> = {}): Row<"ownerProfile"> => ({
      onlyRow: true,
      githubUserId: githubId(),
      login: OWNER_LOGIN,
      displayName: null,
      avatarUrl: null,
      ...values,
    }),

    app: (values: Values<"apps"> = {}): AppRow => {
      const id = githubId();
      return {
        id: random.uuid(),
        githubRepoId: id,
        ownerLogin: OWNER_LOGIN,
        name: `repo-${id}`,
        isPrivate: false,
        isArchived: false,
        description: null,
        topics: [],
        licence: null,
        homepageUrl: null,
        stars: 0,
        forks: 0,
        openIssues: 0,
        contributors: 1,
        commits: 1,
        lastCommitAt: now,
        configStatus: null,
        configLinks: [],
        visibility: "visible",
        hiddenAt: values.visibility === "hidden" ? now : null,
        syncGeneration: 0,
        lastSyncedAt: now,
        lastAttemptAt: now,
        lastFullSyncAt: now,
        nextSyncAt: now,
        syncSlot: 0,
        consecutiveFailures: 0,
        lastErrorCode: null,
        ...values,
      };
    },

    grantedRepository: (
      app: AppRow,
      values: Values<"grantedRepositories"> = {},
    ): Row<"grantedRepositories"> => ({
      githubRepoId: app.githubRepoId,
      fullName: `${app.ownerLogin}/${app.name}`,
      isPrivate: app.isPrivate,
      isFork: false,
      isArchived: app.isArchived,
      ...values,
    }),

    syncRun: (values: Values<"syncRuns"> = {}): Row<"syncRuns"> => ({
      id: random.uuid(),
      trigger: "scheduled",
      scope: "all",
      status: "completed",
      total: 1,
      succeeded: 1,
      failed: 0,
      startedAt: now,
      finishedAt: now,
      ...values,
    }),

    syncRunItem: (
      run: Row<"syncRuns">,
      app: AppRow,
      values: Values<"syncRunItems"> = {},
    ): Row<"syncRunItems"> => ({
      runId: run.id,
      appId: app.id,
      status: "succeeded",
      errorCode: null,
      deferredReason: null,
      expectedAt: null,
      durationMs: 1_000,
      ...values,
    }),

    githubUser: (values: Values<"githubUsers"> = {}): UserRow => {
      const id = githubId();
      return {
        githubUserId: id,
        login: `person--${id}`,
        displayName: null,
        avatarUrl: null,
        isBot: false,
        ...values,
      };
    },

    /** An open issue of a deleted account, unless `values` say more. */
    activityItem: (app: AppRow, values: Values<"activityItems"> = {}): ItemRow => {
      const state = values.state ?? "open";
      const kind = values.kind ?? (state === "merged" ? "pull_request" : "issue");
      const itemNumber = values.number ?? number();
      return {
        id: random.uuid(),
        appId: app.id,
        kind,
        number: itemNumber,
        title: `Item ${itemNumber}`,
        authorId: null,
        state,
        isDraft: false,
        openedAt: now,
        readyAt: null,
        closedAt: state === "open" ? null : now,
        mergedAt: state === "merged" ? now : null,
        firstOwnerResponseAt: null,
        lastActivityAt: now,
        isFirstTime: false,
        url: `${repository(app)}/${kind === "issue" ? "issues" : "pull"}/${itemNumber}`,
        ...values,
      };
    },

    inboxDismissal: (
      item: ItemRow,
      values: Values<"inboxDismissals"> = {},
    ): Row<"inboxDismissals"> => ({
      itemId: item.id,
      dismissedAt: now,
      activityMarker: item.lastActivityAt,
      ...values,
    }),

    appContributor: (
      app: AppRow,
      user: UserRow,
      values: Values<"appContributors"> = {},
    ): Row<"appContributors"> => ({
      appId: app.id,
      githubUserId: user.githubUserId,
      commits: 1,
      rank: 1,
      ...values,
    }),

    /** A file that was stored and not yet rendered. The parser and the pipeline of a test do the rest. */
    repoDocument: (app: AppRow, values: Values<"repoDocuments"> = {}): Row<"repoDocuments"> => {
      const source = values.source ?? "# A title\n";
      return {
        appId: app.id,
        path: "README.md",
        blobSha: random.uuid().replaceAll("-", "").padEnd(40, "0"),
        byteSize: Buffer.byteLength(source),
        source,
        html: null,
        parsed: null,
        rendererVersion: null,
        warningCode: null,
        ...values,
      };
    },

    milestone: (app: AppRow, values: Values<"milestones"> = {}): Row<"milestones"> => {
      const milestoneNumber = values.number ?? number();
      return {
        appId: app.id,
        number: milestoneNumber,
        title: `Milestone ${milestoneNumber}`,
        progress: 50,
        dueOn: null,
        url: `${repository(app)}/milestone/${milestoneNumber}`,
        ...values,
      };
    },

    release: (app: AppRow, values: Values<"releases"> = {}): Row<"releases"> => {
      const id = githubId();
      const tag = values.tag ?? `v0.0.${id}`;
      return {
        appId: app.id,
        githubReleaseId: id,
        tag,
        publishedAt: now,
        isPrerelease: false,
        notesSource: null,
        notesHtml: null,
        rendererVersion: null,
        warningCode: null,
        url: `${repository(app)}/releases/tag/${tag}`,
        ...values,
      };
    },

    package: (app: AppRow, values: Values<"packages"> = {}): Row<"packages"> => {
      const lookupStatus = values.lookupStatus ?? "found";
      return {
        appId: app.id,
        registry: "npm",
        name: `@${app.ownerLogin}/package-${number()}`,
        latestVersion: lookupStatus === "found" ? "1.0.0" : null,
        lookupStatus,
        checkedAt: lookupStatus === "pending" ? null : now,
        ...values,
      };
    },

    metricSnapshot: (
      app: AppRow,
      values: Values<"metricSnapshots"> = {},
    ): Row<"metricSnapshots"> => ({
      appId: app.id,
      day: utcDay(now),
      stars: app.stars,
      forks: app.forks,
      openIssues: app.openIssues,
      contributors: app.contributors,
      ...values,
    }),

    /** Yesterday, because the last day before the first snapshot is the last one that counts. */
    starHistoryDay: (
      app: AppRow,
      values: Values<"starHistoryDays"> = {},
    ): Row<"starHistoryDays"> => ({
      appId: app.id,
      day: utcDay(new Date(now.getTime() - DAY_MS)),
      newStars: 1,
      ...values,
    }),

    starBackfill: (app: AppRow, values: Values<"starBackfills"> = {}): Row<"starBackfills"> => ({
      appId: app.id,
      status: "pending",
      nextPage: 1,
      totalAtStart: app.stars ?? 0,
      historyTotal: null,
      comparedTotal: null,
      comparedAt: null,
      errorCode: null,
      ...values,
    }),

    usageEvent: (values: Values<"usageEvents"> = {}): Row<"usageEvents"> => ({
      event: "overview_viewed",
      occurredAt: now,
      appId: null,
      fields: {},
      ...values,
    }),
  };
}

export type Factories = ReturnType<typeof createFactories>;
