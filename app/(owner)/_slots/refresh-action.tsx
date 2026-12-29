import type { ReactNode } from "react";

export interface RefreshActionProps {
  /**
   * In the header of S3: the button that refreshes this app. Without it, for the whole shell, the slot shows
   * nothing by itself.
   */
  app?: { readonly id: string; readonly owner: string; readonly name: string };
  /** Behind "Last sync failed" of S3, where the button says "Retry" (R-034). */
  isRetry?: boolean;
}

/**
 * The refresh of one app.
 * @stub T-101
 */
export const RefreshAction: (props: RefreshActionProps) => ReactNode = () => null;
