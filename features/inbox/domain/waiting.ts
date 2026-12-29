type ItemKind = "issue" | "pull_request";

export interface Author {
  /** GitHub's ID of the account. */
  readonly id: number;
  readonly isBot: boolean;
}

export interface WaitingFacts {
  readonly state: "open" | "closed" | "merged";
  readonly isDraft: boolean;
  /** `null` if the account was deleted. */
  readonly author: Author | null;
  /** The first comment, review or review comment of the owner (architecture §6). */
  readonly firstOwnerResponseAt: Date | null;
}

export interface InboxFacts extends WaitingFacts {
  readonly isAppVisible: boolean;
}

const HOUR_MS = 60 * 60 * 1_000;
/** "Over" these, as in the attention score (FR-8, FR-9). */
const THRESHOLD_MS: Readonly<Record<ItemKind, number>> = {
  issue: 48 * HOUR_MS,
  pull_request: 7 * 24 * HOUR_MS,
};

/** Neither the owner nor a bot. The author of a deleted account counts as community. */
export const isCommunityAuthor = (author: Author | null, ownerId: number): boolean =>
  author === null || !(author.isBot || author.id === ownerId);

/** Architecture §6, "Waiting item". The owner is the one user of DevBoard, not a member of an organisation. */
export const isWaiting = (item: WaitingFacts, ownerId: number): boolean =>
  item.state === "open" &&
  !item.isDraft &&
  item.firstOwnerResponseAt === null &&
  isCommunityAuthor(item.author, ownerId);

/** R-027, "Membership". */
export const isInInbox = (item: InboxFacts, ownerId: number): boolean =>
  item.isAppVisible && isWaiting(item, ownerId);

/** A pull request that left draft waits since then. */
export const waitingSince = (item: {
  readonly openedAt: Date;
  readonly readyAt: Date | null;
}): Date => item.readyAt ?? item.openedAt;

/** `isOverThreshold` of the API. Exactly the limit is not over it. */
export const isOverThreshold = (
  item: { readonly kind: ItemKind; readonly waitingSince: Date },
  now: Date,
): boolean => now.getTime() - item.waitingSince.getTime() > THRESHOLD_MS[item.kind];
