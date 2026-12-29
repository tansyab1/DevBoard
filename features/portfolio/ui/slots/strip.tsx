import type { OverviewApp } from "../overview-table/view";

export interface StripProps {
  /** Every visible app, or nothing while they load. */
  apps?: readonly OverviewApp[];
}

/**
 * The attention strip: how many apps, pull requests and issues wait, and the sync errors.
 * @stub T-074
 */
export const Strip: (props: StripProps) => React.ReactNode = () => null;
