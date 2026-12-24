import { useSyncExternalStore } from "react";
import type { PreferenceName, Preferences } from "@/lib/preferences";
import { currentPreference, subscribeToPreferences } from "./browser-preferences";

/** `initial` is what the server has read from the cookie, so the first render is the same on both sides. */
export const usePreference = <Name extends PreferenceName>(
  name: Name,
  initial: Preferences[Name],
): Preferences[Name] =>
  useSyncExternalStore(
    subscribeToPreferences,
    () => currentPreference(name) ?? initial,
    () => initial,
  );
