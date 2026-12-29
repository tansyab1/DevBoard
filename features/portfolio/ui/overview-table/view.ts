import type { components } from "@/platform/http/api-types.gen";

/** An app as the API lists it. */
export type OverviewApp = components["schemas"]["App"];

/** The sorts of R-013. */
export type OverviewSort = "attention" | "name" | "activity" | "release";

/** What the toolbar decides about the list. */
export interface OverviewView {
  /** The apps to show, in their order. */
  readonly apps: readonly OverviewApp[];
  readonly sort: OverviewSort;
  /** Without it the header row has no sort buttons. */
  readonly onSort?: ((sort: OverviewSort) => void) | undefined;
  readonly areDescriptionsFull: boolean;
  /** The choice of the owner. Where a table has no room, the style sheet shows the cards anyway. */
  readonly layout: "table" | "cards";
}

/** Up to this number every row is in the page. Longer lists hold only the rows near the window (R-010). */
export const MOST_ROWS_WITHOUT_WINDOW = 100;

/** What a row or card needs besides its app. It does not depend on the toolbar. */
export interface ListFacts {
  /** All visible apps, also those that a filter hides. It decides how the table is made. */
  readonly appCount: number;
  /** Of all visible apps, also of those that a filter hides. The bar beside a score is full there. */
  readonly highestScore: number;
  /** Apps that a refresh of the owner syncs now. The list still says `error` for one that failed before. */
  readonly refreshingApps: ReadonlySet<string>;
  /** The breakdown of a score gave another one, so the list is old. */
  readonly onOtherScore: () => void;
  /** Opens the sync center for this app. Without it "Sync failed" is plain text. */
  readonly onShowSync?: ((appId: string) => void) | undefined;
  /** Refreshes this app. Without it the menu has no "Refresh app". */
  readonly onRefresh?: ((appId: string) => void) | undefined;
  /** An app that "Undo" has just brought back. The list that shows focuses its link. */
  readonly restored?: { readonly id: string; readonly onFocused: () => void } | undefined;
}
