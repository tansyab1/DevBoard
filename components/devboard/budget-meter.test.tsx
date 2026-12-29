import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import type { components } from "@/platform/http/api-types.gen";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides } from "@/tests/helpers/theme";
import { BudgetMeter } from "./budget-meter";

type Budget = components["schemas"]["RateLimits"];

const RESET = "2026-12-23T07:00:00Z";
const REST = { resource: "rest", limit: 6_500, used: 1_625, share: 0.25, resetAt: RESET } as const;
const NORMAL: Budget = { state: "normal", tighter: REST, limits: [REST], resumesAt: null };
const at = (state: Budget["state"], share: number, resumesAt: string | null = null): Budget => {
  const tighter = { ...REST, share, used: share * REST.limit };
  return { state, tighter, limits: [tighter], resumesAt };
};
const NO_READING: Budget = { state: "unavailable", tighter: null, limits: [], resumesAt: null };
const UNAVAILABLE =
  "Budget unavailable. GitHub didn't return a rate limit. Syncing continues with the last known budget.";

const onRetry = vi.fn();
const show = (budget?: Budget) =>
  render(
    <IntlProvider messages={CATALOGUE}>
      <BudgetMeter budget={budget} onRetry={onRetry} />
    </IntlProvider>,
  );
const bar = () => screen.queryByRole("progressbar");
const region = () => screen.getByRole("group", { name: "Rate-limit budget" });

beforeEach(() => {
  onRetry.mockClear();
  const options = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...options,
    timeZone: "Asia/Bangkok",
  });
});

describe("BudgetMeter", () => {
  it("normal: the use, the real limit, the cap and the local time of the reset", () => {
    show(NORMAL);

    expect(region()).toHaveTextContent(
      "1,625 of 6,500 requests used this hour (25%). DevBoard stops at 50%. Resets at 14:00.",
    );
    expect(bar()).toHaveAttribute("aria-valuenow", "25");
    expect(bar()).toHaveAccessibleName("Rate-limit budget");
    expect(bar()).toHaveAccessibleDescription(/^1,625 of 6,500 requests/);
    expect(bar()?.querySelector("[data-slot=progress-cap]")).toBeInTheDocument();
    expect(region()).not.toHaveTextContent(/Near the 50% cap|Paused/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("near the cap: a warning beside the use", () => {
    show(at("near_cap", 0.4));

    expect(screen.getByText("Near the 50% cap. Syncs may be delayed.")).toBeVisible();
    expect(region()).toHaveTextContent("2,600 of 6,500 requests used this hour (40%).");
    expect(region()).not.toHaveTextContent("Paused");
  });

  it("paused: why, and when it goes on", () => {
    show(at("paused", 0.5, "2026-12-23T07:30:00Z"));

    expect(
      screen.getByText("Paused to stay under 50% of GitHub's hourly limit. Resumes at 14:30."),
    ).toBeVisible();
    expect(region()).toHaveTextContent("Resets at 14:00.");
    expect(region()).not.toHaveTextContent("Near the 50% cap");
  });

  it("paused without a time: the reset of the limit counts", () => {
    show(at("paused", 0.6));

    expect(region()).toHaveTextContent("Resumes at 14:00.");
  });

  it("a limit of 0 fills the bar", () => {
    show({ ...at("paused", 1), tighter: { ...REST, limit: 0, used: 0, share: 1 } });

    expect(bar()).toHaveAttribute("aria-valuenow", "100");
  });

  it("the state is that of the API, not one of its own", () => {
    show(at("normal", 0.45));

    expect(region()).not.toHaveTextContent("Near the 50% cap");
  });

  it("unavailable: no bar, and Try again keeps the focus", async () => {
    show(NO_READING);

    expect(region()).toHaveTextContent(UNAVAILABLE);
    expect(bar()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(onRetry).toHaveBeenCalledOnce();
    expect(region()).toHaveFocus();
  });

  it.each([
    { ...NORMAL, tighter: null },
    { ...NORMAL, state: "unavailable" as const },
  ])("a state or a reading that is missing is enough (%#)", (budget) => {
    show(budget);

    expect(region()).toHaveTextContent(UNAVAILABLE);
    expect(bar()).toBeNull();
  });

  it("loading: the name and a skeleton", () => {
    show();

    expect(region()).toHaveAttribute("aria-busy", "true");
    expect(region().querySelector("[data-slot=skeleton]")).toBeInTheDocument();
    expect(region()).toHaveTextContent(/^Rate-limit budget$/);
  });

  it.each([NORMAL, at("near_cap", 0.4), at("paused", 0.5, RESET), NO_READING, undefined])(
    "no axe finding and no focus style of its own (%#)",
    async (budget) => {
      const { container } = show(budget);

      await act(() => expectNoAxeViolations(container));
      expect(focusOverrides(container)).toEqual([]);
    },
  );
});
