import type { Page } from "@playwright/test";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** The longest fade of the design takes 300 ms. More than this means that something never ends. */
const STILL_MS = 15_000;

/** The animations and transitions that run now and will end. A spinner does not end, so it does not count. */
const findMoving = (page: Page) =>
  page.evaluate(async () => {
    // Two frames, because an event of the last step, such as a scroll, can start a fade in the next one.
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const moving = document
        .getAnimations()
        .filter(
          ({ playState, effect }) =>
            playState === "running" && Number.isFinite(Number(effect?.getComputedTiming().endTime)),
        );
      if (moving.length > 0) {
        return moving.map((animation) => {
          const target = animation.effect instanceof KeyframeEffect && animation.effect.target;
          const name =
            animation instanceof CSSTransition
              ? animation.transitionProperty
              : animation instanceof CSSAnimation && animation.animationName;
          return `${name || "an animation"} of <${target ? target.localName : "unknown"}>`;
        });
      }
    }
    return [];
  });

/** Waits until every fade and transition has ended, so that colours have the values a reader sees. */
export async function waitUntilStill(page: Page, limitMs = STILL_MS): Promise<void> {
  const end = Date.now() + limitMs;
  for (;;) {
    const moving = await findMoving(page);
    if (moving.length === 0) return;
    if (Date.now() >= end) {
      throw new Error(`Still moving after ${limitMs / 1_000} s: ${moving.join(", ")}`);
    }
  }
}

/** Shows the open page in one theme: the preference of the system, and the class that chooses the tokens. */
export async function setTheme(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(
    (isDark) => document.documentElement.classList.toggle("dark", isDark),
    theme === "dark",
  );
  await waitUntilStill(page);
}
