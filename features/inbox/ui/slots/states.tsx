export interface StatesProps {
  /** The list, or a further page of it, could not load. */
  failure?:
    | {
        /** Items that were loaded before stay below this. Without them, nothing else shows. */
        hasItems: boolean;
        onRetry: () => void;
      }
    | undefined;
}

/**
 * Above the list: that it could not load, and that some apps failed to sync.
 * @stub T-098
 */
export const States: (props: StatesProps) => React.ReactNode = () => null;
