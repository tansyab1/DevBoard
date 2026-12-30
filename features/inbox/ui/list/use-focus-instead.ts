import { type RefObject, useLayoutEffect } from "react";
import { focusHeading } from "./rows-in-page";

/** If this part of the page goes away with the focus, the heading takes it, unless something else does. */
export function useFocusInstead(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const part = ref.current;
    return () => {
      if (!part?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        if (document.activeElement === document.body) focusHeading();
      });
    };
  }, [ref]);
}
