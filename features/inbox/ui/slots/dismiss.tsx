/** What a row needs to be dismissed or restored (`InboxItem`). Without a function there is no button. */
export interface Dismissals {
  onDismiss?: (id: string) => void;
  onRestore?: (id: string) => void;
  /** The rows that fade out. */
  leaving: ReadonlySet<string>;
}

const NONE: Dismissals = { leaving: new Set() };

/**
 * A row that is gone gives the focus to the next one, whatever took it away: see `useFocusAfterLeave`.
 * @stub T-097
 */
export const useDismissals = (): Dismissals => NONE;

/**
 * The switch "Show dismissed".
 * @stub T-097
 */
export const DismissedFilter: (props: {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}) => React.ReactNode = () => null;
