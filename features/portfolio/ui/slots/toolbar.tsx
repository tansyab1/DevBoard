import type { ReactNode } from "react";
import type { OverviewApp, OverviewView } from "../overview-table/view";

export interface ToolbarProps {
  /** Every visible app in the default order, or nothing while they load. */
  apps?: readonly OverviewApp[];
  /** Draws the list. If no app matches, the toolbar shows its own text and does not call it. */
  children: (view: OverviewView) => ReactNode;
}

/**
 * Search, filters, sort, "Full descriptions" and the choice between table and cards.
 * @stub T-076
 */
export const Toolbar = ({ apps = [], children }: ToolbarProps): ReactNode =>
  children({ apps, sort: "attention", areDescriptionsFull: false, layout: "table" });
