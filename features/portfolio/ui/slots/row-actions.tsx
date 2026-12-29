import type { OverviewApp } from "../overview-table/view";

export interface RowActionsProps {
  app: OverviewApp;
}

/**
 * The menu with every link and action of an app, in the last cell of its row.
 * @stub T-077
 */
export const RowActions: (props: RowActionsProps) => React.ReactNode = () => null;
