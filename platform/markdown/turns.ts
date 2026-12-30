import { RENDERER_VERSION } from "./version";

/** What is stored of a text. */
interface Stored {
  readonly source?: string | null | undefined;
  readonly rendererVersion?: number | null | undefined;
}

/** Whether an earlier sync had no time for the text. It can be another text by now. */
export const wasLeft = (stored: Stored | undefined): boolean =>
  typeof stored?.source === "string" && stored.rendererVersion !== RENDERER_VERSION;

/**
 * The order in which a sync parses the texts of an app: those that were left, then new ones, then those that get
 * another try. Among those that were left, and among the last ones, the lot decides. In any fixed order, some would
 * never have their turn if there is not enough time for all, and all of them come again and again.
 */
export function inTurn<Text>(
  texts: readonly Text[],
  storedOf: (text: Text) => Stored | undefined,
  isRetry: (text: Text) => boolean,
): readonly Text[] {
  const rankOf = (text: Text) => (wasLeft(storedOf(text)) ? 0 : isRetry(text) ? 2 : 1);
  return texts
    .map((text) => ({ text, rank: rankOf(text), lot: Math.random() }))
    .toSorted((one, other) => one.rank - other.rank || (one.rank === 1 ? 0 : one.lot - other.lot))
    .map(({ text }) => text);
}

/**
 * Whether the stored result is final. A parse that failed says little about the text if the machine was busy then.
 * So the full pass, once a day, tries it again. Until then it rests, or slow texts would cost time in every sync.
 */
export const isSettled = (
  stored: Pick<Stored, "rendererVersion"> & { readonly warningCode?: string | null | undefined },
  isFullPass: boolean,
): boolean => stored.rendererVersion === RENDERER_VERSION && !(isFullPass && stored.warningCode);
