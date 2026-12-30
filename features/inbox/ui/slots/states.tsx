import { LoadFailure, type LoadFailureProps } from "../states/load-failure";

export interface StatesProps {
  /** The list, or a further page of it, could not load. Items that were loaded before stay below this. */
  failure?: (LoadFailureProps & { hasItems: boolean }) | undefined;
}

/**
 * Above the list: that it could not load, and that some apps failed to sync.
 * @stub T-098 It says only that the list could not load.
 */
export const States = ({ failure }: StatesProps) =>
  failure && <LoadFailure isRetrying={failure.isRetrying} onRetry={failure.onRetry} />;
