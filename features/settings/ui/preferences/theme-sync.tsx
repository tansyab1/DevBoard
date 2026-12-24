"use client";

import { useEffect, useLayoutEffect } from "react";
import type { Preferences } from "@/lib/preferences";
import { showPreferences, watchPreferences } from "./browser-preferences";

/**
 * Keeps the theme right while the page is open, on every page. It also sets it where the script of the root
 * layout did not run: on pages that fail before their first byte (docs/spikes/csp-proxy.md §3), and
 * where a policy blocked it.
 *
 * Every page loads this file, also the sign-in page with its 150 kB: import nothing large here.
 */
export function ThemeSync({ theme, density }: Preferences) {
  // When the server answers with another choice, React writes the class of `<html>` again. For "system"
  // that is none, whatever the screen is.
  useLayoutEffect(showPreferences, [theme, density]);
  useEffect(watchPreferences, []);

  return null;
}
