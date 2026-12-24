"use client";

import { useEffect } from "react";

/**
 * Moves the focus to an element with `tabIndex={-1}` when the page opens, so that a screen reader starts
 * there. Whoever pressed Tab before the scripts were ready keeps their place.
 */
export function FocusOnLoad({ targetId }: { targetId: string }) {
  useEffect(() => {
    if (document.activeElement === document.body) document.getElementById(targetId)?.focus();
  }, [targetId]);
  return null;
}
