import { render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Renders under the class on `<html>` that selects a theme, as the app does (R-041). */
export function renderInTheme(theme: Theme, ui: ReactElement): RenderResult {
  document.documentElement.classList.toggle("dark", theme === "dark");
  return render(ui);
}

/** Classes that remove or replace the focus outline of `app/globals.css`. */
const FOCUS_OVERRIDE = /(?:^|:)(?:outline|ring|\[outline)/;

/** jsdom draws nothing, so this only proves that no class changes the global focus style. */
export function focusOverrides(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .flatMap((element) => [...element.classList])
    .filter((name) => FOCUS_OVERRIDE.test(name));
}
