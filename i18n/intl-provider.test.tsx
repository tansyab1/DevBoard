import { render, screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { IntlProvider } from "./intl-provider";

const AT = new Date("2026-12-22T07:05:00Z");

function Moment() {
  return <p>{useTranslations("time")("moment", { at: AT })}</p>;
}
const page = (
  <IntlProvider messages={{ time: { moment: "{at, date, moment}" } }}>
    <Moment />
  </IntlProvider>
);

const useBrowserZone = (timeZone: string) => {
  const options = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...options,
    timeZone,
  });
};

it("prints a date in the time zone of the browser", () => {
  useBrowserZone("Asia/Ho_Chi_Minh");

  render(page);

  expect(screen.getByText("22 Dec 2026, 14:05 GMT+7")).toBeInTheDocument();
});

it("prints the first render in UTC, because the server does not know the browser", () => {
  useBrowserZone("Asia/Ho_Chi_Minh");

  expect(renderToString(page)).toContain("22 Dec 2026, 07:05 UTC");
});
