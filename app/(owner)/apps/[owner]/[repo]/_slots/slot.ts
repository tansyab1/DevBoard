import type { ReactNode } from "react";
import type { TabApp } from "@/features/app-detail/application/get-app";

/** What each slot of a tab gets. The app is visible, and the owner is signed in. */
export interface TabSlotProps {
  readonly app: TabApp;
}

/**
 * A function of the server, which may be async. It gives a whole section with its `h2`, also when there is
 * nothing to show, or `null` if the section must not be there. It throws if the section cannot be read: the
 * tab then logs it and shows the failure with "Retry" in its place.
 */
export type TabSlot = (props: TabSlotProps) => ReactNode;
