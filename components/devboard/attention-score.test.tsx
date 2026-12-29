import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import type { components } from "@/platform/http/api-types.gen";
import { callApi, NoAnswerError } from "@/platform/http/client";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES, type Theme } from "@/tests/helpers/theme";
import { AttentionScore, type AttentionScoreProps } from "./attention-score";

vi.mock("@/platform/http/client", { spy: true });

type Breakdown = components["schemas"]["AttentionBreakdown"];
type Line = Breakdown["lines"][number];

const NOW = "2026-12-23T06:00:00.000Z";
const DAY = 24 * 60 * 60 * 1_000;
const waited = (days: number) => new Date(Date.parse(NOW) - days * DAY).toISOString();

const PULL: Line = {
  rule: "pr_waiting_over_7_days",
  points: 5,
  itemKind: "pull_request",
  itemNumber: 42,
  waitingSince: waited(10),
  url: "https://github.com/octo/app/pull/42",
};
const ISSUE: Line = {
  rule: "issue_waiting",
  points: 1,
  itemKind: "issue",
  itemNumber: 7,
  waitingSince: waited(1),
  url: "https://github.com/octo/app/issues/7",
};
const ofTheApp = (rule: Line["rule"], points: number): Line => ({
  ...{ rule, points, itemKind: null, itemNumber: null, waitingSince: null, url: null },
});
const breakdown = (...lines: Line[]): Breakdown => ({
  score: lines.reduce((sum, { points }) => sum + points, 0),
  isArchived: false,
  lines,
});

const answer = (data: Breakdown) => ({ data, meta: { serverTime: NOW, requestId: "request" } });
const answerWith = (data: Breakdown) => vi.mocked(callApi).mockResolvedValue(answer(data));

const { attention, common, time } = CATALOGUE;
function show(props: Partial<AttentionScoreProps> = {}, theme: Theme = "light") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (more: Partial<AttentionScoreProps> = {}) => (
    <QueryClientProvider client={client}>
      <IntlProvider messages={{ attention, common, time }}>
        <ServerClockProvider serverTime={NOW}>
          <AttentionScore appId="app-1" score={6} {...props} {...more} />
          <button type="button">Next</button>
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>
  );
  const { container, rerender } = renderInTheme(theme, page());
  return { container, change: (more: Partial<AttentionScoreProps>) => rerender(page(more)) };
}
const button = (score = 6) =>
  screen.getByRole("button", { name: `Attention score ${score}, show breakdown` });
const popover = () => screen.getByRole("dialog", { name: "Attention score" });
const lines = () => within(popover()).getAllByRole("listitem");
const seen = (element: HTMLElement) =>
  element.querySelector("[aria-hidden=true]")?.textContent ?? element.textContent;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.mocked(callApi).mockReset();
  answerWith(breakdown(PULL, ISSUE));
  return () => vi.useRealTimers();
});

describe("AttentionScore", () => {
  it.each(["click", "tap", "Enter", "Space"])(
    "click, tap, Enter and Space open it: %s",
    async (action) => {
      const user = userEvent.setup();
      show();
      expect(button()).toHaveAttribute("aria-haspopup", "dialog");
      expect(button()).toHaveAttribute("aria-expanded", "false");
      expect(callApi).not.toHaveBeenCalled();

      if (action === "click") await user.click(button());
      else if (action === "tap") await user.pointer({ keys: "[TouchA]", target: button() });
      else {
        await user.tab();
        await user.keyboard(action === "Enter" ? "{Enter}" : " ");
      }

      expect(button()).toHaveAttribute("aria-expanded", "true");
      expect(popover()).toContainElement(document.activeElement as HTMLElement);
      expect(callApi).toHaveBeenCalledExactlyOnceWith("get", "/api/v1/apps/{appId}/attention", {
        path: { appId: "app-1" },
        signal: expect.any(AbortSignal) as AbortSignal,
      });
      const link = await screen.findByRole("link", {
        name: "+5 PR #42 waiting 10 days (opens GitHub)",
      });
      expect(link).toHaveAttribute("href", PULL.url);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await user.tab();
      expect(link).toHaveFocus();
    },
  );

  it("Esc closes and returns focus", async () => {
    const user = userEvent.setup();
    show();
    await user.click(button());
    await screen.findAllByRole("link");
    await user.tab();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(button()).toHaveFocus());
  });

  it("hover does not open it", async () => {
    show();

    await userEvent.setup().hover(button());

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button()).toHaveAttribute("aria-expanded", "false");
    expect(callApi).not.toHaveBeenCalled();
  });

  it("points add up", async () => {
    const all = breakdown(
      PULL,
      { ...PULL, rule: "pr_waiting", points: 1, itemNumber: 43, waitingSince: waited(2) },
      { ...ISSUE, rule: "issue_waiting_over_48_hours", points: 3, waitingSince: waited(21) },
      { ...ISSUE, itemNumber: 8 },
      ofTheApp("sync_error", 4),
      ofTheApp("release_overdue", 2),
    );
    answerWith(all);
    show({ score: all.score });

    await userEvent.setup().click(button(16));
    await screen.findAllByRole("link");

    const texts = lines().map(seen);
    expect(texts).toEqual([
      "+5 PR #42 waiting 10 d",
      "+1 PR #43 waiting 2 d",
      "+3 Issue #7 waiting 3 wk",
      "+1 Issue #8 waiting 1 d",
      "+4 Sync failed",
      "+2 New commits, but no release for more than 180 days",
    ]);
    expect(texts.reduce((sum, text) => sum + Number.parseInt(text ?? "", 10), 0)).toBe(16);
    expect(within(popover()).getAllByRole("link")).toHaveLength(4);
  });

  it("archived and zero", async () => {
    const user = userEvent.setup();
    answerWith({ ...breakdown(), isArchived: true });
    const { change } = show({ score: 0, highestScore: 9 });

    expect(button(0)).toHaveTextContent(/^0$/);
    expect(button(0)).toHaveClass("text-muted-foreground");
    await user.click(button(0));
    expect(await screen.findByText("Archived apps always score 0")).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    await user.keyboard("{Escape}");

    answerWith(breakdown());
    change({ appId: "app-2" });
    await user.click(button(0));
    expect(await screen.findByText("Nothing adds to the score.")).toBeVisible();
  });

  it("load error with Retry", async () => {
    const user = userEvent.setup();
    vi.mocked(callApi).mockRejectedValue(new NoAnswerError("lost"));
    show();
    await user.click(button());

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the breakdown.");
    answerWith(breakdown(PULL, ISSUE));
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findAllByRole("link")).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
    // The button is gone, and the focus must not go with it.
    expect(popover()).toHaveFocus();
  });

  it("shows that it loads", async () => {
    let finish: (value: never) => void = () => undefined;
    vi.mocked(callApi).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    show();

    await userEvent.setup().click(button());
    const region = popover().querySelector("[aria-busy]");
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(region?.querySelector("[data-slot=skeleton]")).toBeInTheDocument();

    await act(() => {
      finish(answer(breakdown(PULL)) as never);
      return Promise.resolve();
    });
    await waitFor(() => expect(region).toHaveAttribute("aria-busy", "false"));
    expect(region?.querySelector("[data-slot=skeleton]")).toBeNull();
  });

  it("asks again when the score has changed", async () => {
    const user = userEvent.setup();
    const { change } = show();
    await user.click(button());
    await screen.findAllByRole("link");

    answerWith(breakdown(PULL));
    change({ score: 5 });

    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(callApi).toHaveBeenCalledTimes(2);
  });

  it("says when the breakdown has another score than the list", async () => {
    const onOtherScore = vi.fn();
    answerWith(breakdown(PULL));
    const { change } = show({ onOtherScore });
    expect(onOtherScore).not.toHaveBeenCalled();

    await userEvent.setup().click(button());
    await screen.findAllByRole("link");
    expect(onOtherScore).toHaveBeenCalledTimes(1);

    change({ score: 5, onOtherScore });
    await waitFor(() => expect(callApi).toHaveBeenCalledTimes(2));
    expect(await screen.findAllByRole("link")).toHaveLength(1);
    expect(onOtherScore).toHaveBeenCalledTimes(1);
  });

  it("says it once for a score, also to another function", async () => {
    const [first, second] = [vi.fn(), vi.fn()];
    answerWith(breakdown(PULL));
    const { change } = show({ onOtherScore: first });
    await userEvent.setup().click(button());
    await screen.findAllByRole("link");

    change({ onOtherScore: second });

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("an address that is not on GitHub is no link", async () => {
    answerWith(breakdown({ ...PULL, url: "https://example.com/pull/42" }));
    show({ score: 5 });

    await userEvent.setup().click(button(5));

    await waitFor(() => expect(lines()).toHaveLength(1));
    expect(within(popover()).queryByRole("link")).toBeNull();
  });

  it("has a meter only next to a highest score", () => {
    const { container, change } = show();
    const bar = () => container.querySelector<HTMLElement>("[data-slot=progress-indicator]");
    expect(button()).toHaveTextContent(/^Score 6$/);
    expect(bar()).toBeNull();

    change({ highestScore: 12 });
    expect(button()).toHaveTextContent(/^6$/);
    expect(bar()?.style.transform).toBe("translateX(-50%)");
    expect(bar()?.closest("[aria-hidden=true]")).not.toBeNull();

    // Every app has 0: an empty bar, not the one for an unknown value.
    change({ score: 0, highestScore: 0 });
    expect(bar()?.style.transform).toBe("translateX(-100%)");
  });
});

describe.each(THEMES)("AttentionScore in the %s theme", (theme) => {
  it("axe finds nothing, and the focus is visible", async () => {
    show({ highestScore: 12 }, theme);
    await userEvent.setup().click(button());
    await screen.findAllByRole("link");

    await expectNoAxeViolations(document.body);
    expect(focusOverrides(document.body)).toEqual([]);
  });
});
