import { useCallback, useEffect, useState } from "react";

type Listener = (id: string | undefined) => void;

const listeners = new Set<Listener>();

/** Asks the overview, if it is open, to focus an app that is back. The "Undo" stands outside the page. */
export const focusRestoredApp: Listener = (id) => listeners.forEach((listener) => listener(id));

/** The app to focus, and what to call when it is done. */
export function useRestoredApp(): readonly [string | undefined, () => void] {
  const [id, setId] = useState<string>();
  useEffect(() => {
    listeners.add(setId);
    return () => void listeners.delete(setId);
  }, []);
  return [id, useCallback(() => setId(undefined), [])];
}

/** For when no app can take the focus. A heading takes it only with a `tabindex`. */
export function focusHeading(): void {
  const heading = document.querySelector<HTMLElement>("main h1");
  heading?.setAttribute("tabindex", "-1");
  heading?.focus();
}
