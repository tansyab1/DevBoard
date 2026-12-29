import { type RefObject, useLayoutEffect } from "react";

/** Which control of a toolbar had the focus when the toolbar went. */
let handedOver = -1;

const controlsOf = (toolbar: HTMLElement) => [
  ...toolbar.querySelectorAll<HTMLElement>("input, button, select"),
];

/**
 * The toolbar that shows while the apps load is replaced by another one when they are there. The owner may
 * use it just then, so the same control of the new one takes the focus over, if it comes in the same step.
 */
export function useFocusHandover(toolbarRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    controlsOf(toolbar)[handedOver]?.focus({ preventScroll: true });
    handedOver = -1;
    return () => {
      handedOver = controlsOf(toolbar).findIndex((each) => each === document.activeElement);
      queueMicrotask(() => (handedOver = -1));
    };
  }, [toolbarRef]);
}
