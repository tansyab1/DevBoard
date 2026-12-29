import { useEffect, useState } from "react";
import { loadPalette } from "./load-palette";
import type { PaletteSearch } from "./palette-search";

/** After this time without the part, the plain list shows. */
const LONGEST_WAIT_MS = 3_000;

/**
 * The part of the palette that searches, once it is open. Without it, or if it comes late, `hasFailed` is
 * true until the palette closes, so that nothing changes under the owner's hands. The next opening asks again.
 */
export function usePalettePart(isOpen: boolean): {
  readonly Search: typeof PaletteSearch | undefined;
  readonly hasFailed: boolean;
} {
  const [part, setPart] = useState<{ readonly Search: typeof PaletteSearch }>();
  const [hasFailed, setHasFailed] = useState(false);
  const [wasOpen, setWasOpen] = useState(isOpen);
  const isNeeded = isOpen && !part;

  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setHasFailed(false);
  }

  useEffect(() => {
    if (!isNeeded) return;
    let isWaiting = true;
    const stop = () => {
      isWaiting = false;
      clearTimeout(timer);
    };
    const giveUp = () => {
      if (!isWaiting) return;
      stop();
      setHasFailed(true);
    };
    const timer = setTimeout(giveUp, LONGEST_WAIT_MS);
    loadPalette().then((loaded) => {
      if (!isWaiting) return;
      stop();
      setPart({ Search: loaded.PaletteSearch });
    }, giveUp);
    return stop;
  }, [isNeeded]);

  return { Search: part?.Search, hasFailed };
}
