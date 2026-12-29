import { useCallback, useEffect, useRef } from "react";
import { focusHeading } from "../restored-app";

const OVERVIEW = "/";

/**
 * After an app is hidden on its page, the focus goes to the heading of the overview (R-007). The shell stays
 * while the pages change, so this waits for the address. It runs before the shell looks for a place itself.
 */
export function useFocusOnOverview(path: string): () => void {
  const isExpected = useRef(false);

  useEffect(() => {
    if (!isExpected.current) return;
    // Any other page means that the owner went somewhere else.
    isExpected.current = false;
    if (path === OVERVIEW) focusHeading();
  }, [path]);

  return useCallback(() => {
    isExpected.current = true;
  }, []);
}
