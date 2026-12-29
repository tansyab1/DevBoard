import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CATALOGUE } from "@/i18n/catalogue";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import { renderInTheme } from "@/tests/helpers/theme";
import { appOf, appsOf, NOW } from "./apps.fixture";
import { OverviewTable } from "./overview-table";

const { gate, fail } = vi.hoisted(() => {
  const { promise, reject } = Promise.withResolvers<never>();
  return { gate: promise, fail: reject };
});
vi.mock("./long-table", () => gate);

const FLAGGED = { attention: { ...appOf(1).attention, needsAttention: true } };

it("a long list has the height of all rows until its part is there, and shows them all if it fails", async () => {
  const { overview, attention, appActions, status, common, sync, time } = CATALOGUE;
  renderInTheme(
    "light",
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider messages={{ overview, attention, appActions, status, common, sync, time }}>
        <ServerClockProvider serverTime={NOW}>
          <OverviewTable
            view={{
              apps: [...appsOf(149), appOf(150, FLAGGED)],
              sort: "attention",
              areDescriptionsFull: false,
              layout: "table",
            }}
            facts={{
              appCount: 150,
              highestScore: 12,
              refreshingApps: new Set(),
              onOtherScore: () => undefined,
            }}
          />
        </ServerClockProvider>
      </IntlProvider>
    </QueryClientProvider>,
  );

  expect(document.querySelectorAll("tr[data-index]")).toHaveLength(30);
  expect(document.querySelector("tr[aria-hidden] td")).toHaveStyle({
    height: `${119 * 53 + 77}px`,
  });

  fail(new Error("The file is gone, as after an update of the server."));

  // 150 rows take more than the usual second while all other tests run too.
  await waitFor(() => expect(document.querySelectorAll("tr[data-index]")).toHaveLength(150), {
    timeout: 4_000,
  });
  expect(screen.getByRole("table")).toHaveAttribute("aria-rowcount", "151");
  expect(document.querySelectorAll("tr[aria-hidden]")).toHaveLength(0);
});
