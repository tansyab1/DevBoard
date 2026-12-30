import { useEffect, useEffectEvent } from "react";

/** For `aria-keyshortcuts` of the button. */
export const OPEN_KEYS = "Control+K Meta+K";

const LATIN = /^[\x20-\x7e]$/;
/** An overlay that has the focus for itself. One that is closing does not count. */
const OPEN_OVERLAY = ["dialog", "alertdialog", "menu", "listbox"]
  .map((role) => `[role=${role}][data-state=open]`)
  .join();

/** Ctrl K or ⌘K. A keyboard with other letters has no "k", so there the place of the key counts. */
function isOpenKey({ key, code, ctrlKey, metaKey, altKey, shiftKey, isComposing }: KeyboardEvent) {
  if (ctrlKey === metaKey || altKey || shiftKey || isComposing) return false;
  return key.toLowerCase() === "k" || (code === "KeyK" && !LATIN.test(key));
}

/**
 * Calls back for Ctrl K or ⌘K, also in a text field. Browsers use these keys for their own search, so they
 * never get them here, not even while another overlay is open and the palette stays closed.
 */
export function useOpenKey(onOpen: () => void): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isOpenKey(event)) return;
    event.preventDefault();
    if (document.querySelector(OPEN_OVERLAY) === null) onOpen();
  });

  useEffect(() => {
    const listen = (event: KeyboardEvent) => press(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);
}
