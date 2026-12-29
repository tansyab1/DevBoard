export type StatesProps =
  | { state: "empty" }
  | {
      state: "failed";
      /** Loads the list again. */
      onRetry: () => void;
    };

/**
 * What stands in place of the strip, the toolbar and the list: no visible app, or the list could not load.
 * @stub T-074
 */
export const States: (props: StatesProps) => React.ReactNode = () => null;
