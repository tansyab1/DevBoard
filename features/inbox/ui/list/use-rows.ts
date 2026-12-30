import {
  type ComponentType,
  type FocusEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { INBOX_SKELETON_HEIGHT } from "@/components/devboard/inbox-item-skeleton";
import { useIsMobile } from "@/hooks/use-mobile";

/** R-028. */
const MOST_ROWS_WITHOUT_WINDOW = 100;
/** `gap-3` of the list below 768 px, in px. */
const NARROW_GAP = 12;

interface Rows {
  readonly rows: readonly {
    readonly index: number;
    readonly id: string;
    /** The height in px of the rows that are left out before this one. */
    readonly before: number;
  }[];
  readonly after: number;
  readonly measure: (row: HTMLElement | null) => void;
}

/** What the part gets that chooses the rows of a long list. The page hands it over, from the overview. */
export interface RowWindowProps {
  ids: readonly string[];
  /** The likely height of a row in px. */
  estimate: (index: number) => number;
  listRef: RefObject<HTMLElement | null>;
  /** Its row stays, wherever the page is scrolled to. */
  focusedId: string | undefined;
  /** The place of the list and the heights of its rows when the part begins. */
  start: { readonly top: number; readonly heights: ReadonlyMap<string, number> };
  gap?: number | undefined;
  onChange: (rows: Rows) => void;
}
export type LoadRowWindow = () => Promise<{ readonly RowWindow: ComponentType<RowWindowProps> }>;

interface Part {
  readonly RowWindow: ComponentType<RowWindowProps>;
  readonly start: RowWindowProps["start"];
  readonly isMobile: boolean;
}

export interface RowsOptions {
  readonly ids: readonly string[];
  readonly listRef: RefObject<HTMLElement | null>;
  readonly loadRowWindow: LoadRowWindow;
  /** While the page looks for its place, every row is needed. */
  readonly isWaiting: boolean;
}

/**
 * The rows that must be in the page: all of a short list, and of a long one those near the window and the one
 * with the focus. Until the part for long lists has loaded, or if it does not, every row shows.
 */
export function useRows({ ids, listRef, loadRowWindow, isWaiting }: RowsOptions) {
  const isMobile = useIsMobile();
  const [focusedId, setFocusedId] = useState<string>();
  const [part, setPart] = useState<Part>();
  const [near, setNear] = useState<Rows>();
  const isNeeded = ids.length > MOST_ROWS_WITHOUT_WINDOW && !isWaiting;

  useEffect(() => {
    if (!isNeeded) return;
    let isWanted = true;
    loadRowWindow().then(
      ({ RowWindow }) => {
        const list = listRef.current;
        if (!isWanted || !list) return;
        // The focus may be in a row that the owner has reached before.
        setFocusedId(list.querySelector<HTMLElement>("[data-item]:focus-within")?.dataset.item);
        setPart({ RowWindow, start: measureStart(list), isMobile });
      },
      () => undefined, // Every row stays.
    );
    return () => void (isWanted = false);
  }, [isNeeded, listRef, loadRowWindow, isMobile]);

  const rows = useMemo(() => {
    const places = new Map(ids.map((id, index) => [id, index]));
    if (!part || !near) return ids.map((id, index) => ({ id, index, before: 0 }));
    // They can be those of the list before this one, for one step that no one sees.
    return near.rows.flatMap(({ id, before }) => {
      const index = places.get(id);
      return index === undefined ? [] : [{ id, index, before }];
    });
  }, [ids, part, near]);

  const { px } = INBOX_SKELETON_HEIGHT[isMobile ? "narrow" : "wide"];
  const estimate = useCallback(() => px, [px]);
  const keep = useCallback(
    ({ target }: FocusEvent) =>
      setFocusedId(target.closest<HTMLElement>("[data-item]")?.dataset.item),
    [],
  );
  // On the other side of 768 px the rows have other heights.
  const start = useMemo(
    () =>
      part && (part.isMobile === isMobile ? part.start : { ...part.start, heights: NO_HEIGHTS }),
    [part, isMobile],
  );
  const gap = isMobile ? NARROW_GAP : 0;
  const props: RowWindowProps | undefined = start && {
    ...{ ids, estimate, listRef, focusedId, start, gap, onChange: setNear },
  };

  return {
    rows,
    /** Whether rows can be left out. */
    isWindowed: near !== undefined,
    after: near?.after ?? 0,
    measure: near?.measure,
    setFocusedId,
    keep,
    RowWindow: part?.RowWindow,
    /** Another one for the other layout. */
    windowKey: String(isMobile),
    windowProps: props,
  };
}

const NO_HEIGHTS: ReadonlyMap<string, number> = new Map();

function measureStart(list: HTMLElement): RowWindowProps["start"] {
  const rows = [...list.querySelectorAll<HTMLElement>("[data-item]")];
  return {
    top: list.getBoundingClientRect().top + window.scrollY,
    heights: new Map(
      rows.map((row) => [String(row.dataset.item), row.getBoundingClientRect().height]),
    ),
  };
}
