import type { activityItems } from "@/platform/db/schema";

type StoredItem = typeof activityItems.$inferSelect;

/** Somebody at GitHub. The login is free text for DevBoard. */
export interface Person {
  readonly login: string;
  readonly avatarUrl: string | null;
}

export interface CommunityItem extends Readonly<
  Pick<StoredItem, "kind" | "number" | "title" | "state" | "openedAt" | "url">
> {
  /** `null` if the account is gone. */
  readonly author: Person | null;
  readonly isFirstTimeContributor: boolean;
}

export interface TopContributor extends Person {
  readonly contributions: number;
}

/** What the tab "Community" shows of an app (R-024). A number is `null` until GitHub has given it. */
export interface AppCommunity {
  /** Without a sync, nothing is known, so nothing may be called empty. */
  readonly isSynced: boolean;
  /** Without pull requests. */
  readonly openIssues: number | null;
  readonly openPullRequests: number;
  /** As it is stored: `isContributorCountIncomplete()` says whether it is a number that was counted. */
  readonly contributors: number | null;
  /** The 10 with the latest activity, open or closed (A-SP7). */
  readonly issues: readonly CommunityItem[];
  readonly pullRequests: readonly CommunityItem[];
  /** The first 10, by the number of contributions. */
  readonly topContributors: readonly TopContributor[];
}
