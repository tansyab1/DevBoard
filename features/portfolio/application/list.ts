import "server-only";
import { z } from "zod";
import { readAppSettings, type AppSettings } from "@/features/repo-content/application";
import { isStale } from "@/lib/datetime/age";
import type { components } from "@/platform/http/api-types.gen";
import {
  compareByAttention,
  deriveAttention,
  type Attention,
  type AttentionItem,
  type AttentionRank,
} from "../domain/attention";
import { deriveStatus } from "../domain/status";

type Schemas = components["schemas"];
type App = Schemas["App"];
type Link = Schemas["Link"];

/** What `syncErrorState()` of the feature `sync` needs. */
export interface SyncFacts {
  readonly visibility: App["visibility"];
  readonly consecutiveFailures: number;
  readonly lastErrorCode: Schemas["SyncErrorCode"] | null;
  /** The start of the last stored sync. */
  readonly lastSyncedAt: Date | null;
}
export interface PartialOutage {
  readonly kind: "outage_partial";
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}

/** One app as it is stored. */
export interface StoredApp extends SyncFacts {
  readonly id: string;
  readonly ownerLogin: string;
  readonly name: string;
  readonly description: string | null;
  readonly topics: string[];
  readonly isPrivate: boolean;
  readonly isArchived: boolean;
  readonly homepageUrl: string | null;
  /** Without pull requests, and `null` until GitHub has given the number. */
  readonly openIssues: number | null;
  readonly commits: number | null;
  readonly lastCommitAt: Date | null;
  readonly isSyncing: boolean;
  readonly workflowStage: string | null;
  readonly latestRelease: {
    readonly tag: string;
    readonly publishedAt: Date;
    readonly url: string;
  } | null;
  /** The open ones that are no draft and have no answer of the owner. Some are not of the community. */
  readonly unansweredItems: readonly AttentionItem[];
  /** Those that a registry may have. */
  readonly packages: readonly { readonly registry: "npm" | "pypi"; readonly name: string }[];
}

export interface Overview {
  /** The time of the database. Every age counts from it. */
  readonly serverTime: Date;
  /** The newest partial outage that lasted 30 minutes, whatever came after it. */
  readonly longPartialOutage: PartialOutage | null;
  readonly apps: readonly StoredApp[];
}

/** What `app/` hands in, because it belongs to other features or to the texts of the interface. */
export interface ListAppsParts {
  readonly readOverview: (visibility: App["visibility"]) => Promise<Overview>;
  readonly syncErrorState: (
    app: SyncFacts,
    pauses: readonly PartialOutage[],
    now: Date,
  ) => { readonly reason: Schemas["SyncErrorCode"] | null } | null;
  /** "PR #42 has waited 10 days" */
  readonly describeWait: (
    item: { readonly kind: AttentionItem["kind"]; readonly number: number; readonly since: Date },
    now: Date,
  ) => string;
  readonly linkLabels: { readonly github: string; readonly homepage: string };
}

/** The highest number that a `Date` can hold. */
const LATEST_TIME = 8.64e15;
const time = z.int().min(-LATEST_TIME).max(LATEST_TIME);

/**
 * The last app of a page. It names no app, because it is part of an address.
 *
 * The order depends on the time and on the data. With more than one page, an app can move between two
 * requests: it comes twice if it falls, and on neither page if it rises. The client removes doubles by ID,
 * and loads again from the first page if it ends with fewer apps than `total`.
 */
const position = z.tuple([z.int().min(0), time.nullable(), time.nullable(), z.uuid()]);
type Position = z.infer<typeof position>;

const LONGEST_CURSOR = 512;

/** Reads `meta.nextCursor` of an earlier answer. */
export const cursorText = z
  .string()
  .max(LONGEST_CURSOR)
  .transform((text, context): Position => {
    const read = position.safeParse(parsed(Buffer.from(text, "base64url").toString()));
    if (read.success) return read.data;
    context.addIssue({ code: "custom" });
    return z.NEVER;
  });

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface ListAppsQuery {
  readonly visibility: App["visibility"];
  readonly limit: number;
  readonly cursor?: Position;
}

/**
 * One page of the overview (R-010), in the default order of R-013. It reads all apps for every page, because
 * the score depends on the time and is never stored. The number of queries does not depend on the apps.
 */
export async function listApps(
  { visibility, limit, cursor }: ListAppsQuery,
  parts: ListAppsParts,
): Promise<{
  apps: App[];
  meta: { serverTime: Date; nextCursor: string | null; total: number };
}> {
  const overview = await parts.readOverview(visibility);
  const settings = await readAppSettings(overview.apps.map(({ id }) => id));
  const ranked = overview.apps
    .map((app) => evaluate(app, settings.get(app.id), overview, parts))
    .toSorted((a, b) => compareByAttention(a.rank, b.rank));

  const rest = cursor ? ranked.slice(startAfter(ranked, cursor)) : ranked;
  const page = rest.slice(0, limit);
  const last = rest.length > limit ? page.at(-1) : undefined;
  return {
    apps: page.map(({ app }) => app),
    meta: {
      serverTime: overview.serverTime,
      nextCursor: last ? cursorAfter(last.rank) : null,
      total: ranked.length,
    },
  };
}

interface RankedApp {
  readonly app: App;
  readonly rank: AttentionRank;
}

function cursorAfter({ score, oldestWaitingSince, lastCommitAt, id }: AttentionRank): string {
  const place: Position = [
    score,
    oldestWaitingSince?.getTime() ?? null,
    lastCommitAt?.getTime() ?? null,
    id,
  ];
  return Buffer.from(JSON.stringify(place)).toString("base64url");
}

/** The place of the first app behind the cursor. */
function startAfter(ranked: readonly RankedApp[], [score, waiting, commit, id]: Position): number {
  const last: AttentionRank = {
    score,
    oldestWaitingSince: waiting === null ? null : new Date(waiting),
    lastCommitAt: commit === null ? null : new Date(commit),
    // Without its name, a deleted app counts as the first of its equals: they come twice, and none is lost.
    name: ranked.find(({ rank }) => rank.id === id)?.rank.name ?? "",
    id,
  };
  const start = ranked.findIndex(({ rank }) => compareByAttention(rank, last) > 0);
  return start === -1 ? ranked.length : start;
}

/** The status that counts, the sync error state and the score of an app, for the list and the breakdown. */
function assess(
  app: StoredApp,
  settings: AppSettings | undefined,
  { serverTime: now, longPartialOutage }: Overview,
  syncErrorState: ListAppsParts["syncErrorState"],
) {
  const { lastCommitAt, latestRelease, unansweredItems: items } = app;
  const latestPublishedAt = latestRelease?.publishedAt ?? null;
  const syncError = syncErrorState(app, longPartialOutage ? [longPartialOutage] : [], now);
  const status = settings?.status ?? deriveStatus({ ...app, latestPublishedAt }, now);
  const attention = deriveAttention(
    { status, items, hasSyncError: syncError !== null, latestPublishedAt, lastCommitAt },
    now,
  );
  return { status, syncError, attention };
}

/** The score breakdown (R-014) of a visible app, or `null` if there is no such app. */
export async function explainAttention(
  appId: string,
  { readOverview, syncErrorState }: Pick<ListAppsParts, "readOverview" | "syncErrorState">,
): Promise<{
  breakdown: Pick<Attention, "score" | "isArchived" | "lines">;
  serverTime: Date;
} | null> {
  const overview = await readOverview("visible");
  const app = overview.apps.find(({ id }) => id === appId);
  if (!app) return null;

  const settings = await readAppSettings([appId]);
  const { attention } = assess(app, settings.get(appId), overview, syncErrorState);
  const { score, isArchived, lines } = attention;
  return { breakdown: { score, isArchived, lines }, serverTime: overview.serverTime };
}

function evaluate(
  app: StoredApp,
  settings: AppSettings | undefined,
  overview: Overview,
  { syncErrorState, describeWait, linkLabels }: ListAppsParts,
): RankedApp {
  const { status, syncError, attention } = assess(app, settings, overview, syncErrorState);
  const { serverTime: now } = overview;
  const { lastCommitAt, latestRelease, unansweredItems: items } = app;
  const { score, oldestWaitingSince } = attention;
  const { id, name } = app;
  const waitingItems = (kind: AttentionItem["kind"]) =>
    items.filter((item) => item.kind === kind && item.isCommunity).length;

  return {
    rank: { score, oldestWaitingSince, lastCommitAt, name, id },
    app: {
      ...{ id, name, owner: app.ownerLogin, description: app.description, topics: app.topics },
      isPrivate: app.isPrivate,
      visibility: app.visibility,
      status,
      statusSource: settings?.status ? "config" : "derived",
      attention: attentionOf(attention, describeWait, now),
      latestRelease: latestRelease && {
        ...latestRelease,
        publishedAt: latestRelease.publishedAt.toISOString(),
      },
      // The contract has no unknown number. `freshness` says that nothing was read yet.
      openIssues: app.openIssues ?? 0,
      pullRequestsAwaitingReview: waitingItems("pull_request"),
      unansweredIssues: waitingItems("issue"),
      lastCommitAt: isoTime(lastCommitAt),
      links: linksOf(app, settings?.links ?? [], linkLabels),
      freshness: {
        state: freshnessState(app, syncError !== null, now),
        lastSyncedAt: isoTime(app.lastSyncedAt),
        // The reason of the error state. One failed sync is none (R-036).
        errorCode: syncError?.reason ?? null,
      },
    },
  };
}

const isoTime = (time: Date | null): string | null => time?.toISOString() ?? null;

function attentionOf(
  { score, flaggedLine, oldestWaitingSince }: Attention,
  describeWait: ListAppsParts["describeWait"],
  now: Date,
): App["attention"] {
  const { itemKind: kind, itemNumber: number, waitingSince: since } = flaggedLine ?? {};
  return {
    score,
    needsAttention: flaggedLine !== null,
    reason: kind && number && since ? describeWait({ kind, number, since }, now) : null,
    oldestWaitingSince: isoTime(oldestWaitingSince),
  };
}

/** The error state goes first, so that an app that keeps failing does not lose its mark at each new try. */
export function freshnessState(
  { isSyncing, lastSyncedAt }: Pick<StoredApp, "isSyncing" | "lastSyncedAt">,
  hasSyncError: boolean,
  now: Date,
): App["freshness"]["state"] {
  if (hasSyncError) return "error";
  if (isSyncing) return "syncing";
  if (lastSyncedAt === null) return "never";
  return isStale(lastSyncedAt, now.getTime()) ? "stale" : "fresh";
}

/** The contract allows no longer label. */
const LONGEST_LABEL = 80;

/**
 * The derived links, and those of `.devboard.yml`, which replace derived ones of the same type (R-012). A
 * private repository has no link to a package at all (R-023).
 */
function linksOf(
  app: StoredApp,
  ownLinks: AppSettings["links"],
  labels: ListAppsParts["linkLabels"],
): Link[] {
  const { ownerLogin, name, homepageUrl, packages } = app;
  const repository = `https://github.com/${encodeURIComponent(ownerLogin)}/${encodeURIComponent(name)}`;
  const derived: Link[] = [
    { type: "github", label: labels.github, url: repository },
    ...(homepageUrl
      ? [{ type: "homepage", label: labels.homepage, url: homepageUrl } as const]
      : []),
    ...packages.map(packageLink),
  ];
  const replaced = new Set<Link["type"]>(ownLinks.map(({ type }) => type));
  // The interface calls both "Live site".
  if (replaced.has("site")) replaced.add("homepage");
  return [...derived.filter(({ type }) => !replaced.has(type)), ...ownLinks].filter(
    ({ type }) => !(app.isPrivate && type === "package"),
  );
}

function packageLink({ registry, name }: StoredApp["packages"][number]): Link {
  // The name of an npm package may have a scope: `@scope/name`.
  const path = name.split("/").map(encodeURIComponent).join("/").replace(/^%40/, "@");
  const url =
    registry === "npm"
      ? `https://www.npmjs.com/package/${path}`
      : `https://pypi.org/project/${path}/`;
  return { type: "package", label: shortened(name), url };
}

const shortened = (name: string): string =>
  name.length <= LONGEST_LABEL ? name : `${name.slice(0, LONGEST_LABEL - 1)}…`;
