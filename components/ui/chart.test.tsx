import { readdirSync, readFileSync } from "node:fs";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/tests/helpers/axe";
import { focusOverrides, renderInTheme, THEMES } from "@/tests/helpers/theme";
import { Badge } from "./badge";
import { Chart, type ChartData } from "./chart";

const library = vi.hoisted(() => ({ loads: 0 }));
vi.mock("recharts", (importOriginal) => {
  library.loads += 1;
  return importOriginal();
});

const LIBRARY_TIMEOUT = 30_000;

const LABELS = {
  view: "Show Stars as",
  chart: "Chart",
  table: "Table",
  x: "Date",
  caption: "Stars per day",
};
const SUMMARY = "Stars over time: 1,204 total, up 86 in the last 30 days";
const DATA: ChartData = [
  { x: "2026-12-03", values: [1118] },
  { x: "2026-12-04", values: [1150] },
  { x: "2026-12-05", values: [1204] },
];
const STARS = [{ label: "Stars" }] as const;
const formatX = (x: string) => `day ${Number(x.slice(8))}`;
const formatValue = (value: number) => value.toLocaleString("en");

const base = { labels: LABELS, summary: SUMMARY, formatX, formatValue };
const Stars = () => <Chart {...base} type="area" data={DATA} series={STARS} />;
const Forks = () => (
  <Chart
    {...base}
    type="line"
    data={[
      { x: "2026-12-03", values: [1, 9, null] },
      { x: "2026-12-04", values: [2, null, 5] },
      { x: "2026-12-05", values: [3, 9, null] },
    ]}
    series={[{ label: "Forks" }, { label: "Issues" }, { label: "People" }]}
  />
);
const ResponseTime = () => (
  <Chart
    {...base}
    type="bar"
    data={[
      { x: "2026-12-30", values: [31] },
      { x: "2026-12-90", values: [20] },
    ]}
    series={[{ label: "Median" }]}
    reference={{ value: 48, label: "target 48 h" }}
  />
);

/** The library draws its axes first, and lines and bars one step later. */
async function plot() {
  const image = await screen.findByRole("img", { name: SUMMARY });
  await waitFor(() =>
    expect(image.querySelector(".recharts-shape, path, circle")).toBeInTheDocument(),
  );
  return image;
}
const region = (container: Element) => container.querySelector("[data-slot=chart]") as HTMLElement;

beforeEach(() => {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(240);
});
afterEach(() => vi.restoreAllMocks());

describe("Chart and its library", () => {
  it(
    "it is loaded on demand",
    async () => {
      // First in this file: importing the component has not loaded the library, and neither do these.
      renderInTheme("light", <Chart status="loading" />);
      renderInTheme("light", <Chart status="empty" message="No history yet" />).unmount();
      expect(library.loads).toBe(0);
      cleanup();

      const { container } = renderInTheme("light", <Stars />);
      expect(container.querySelector("[data-variant=chart]")).toBeInTheDocument();
      expect(region(container)).toHaveAttribute("aria-busy", "true");

      // The first load of the library takes seconds when all test files run at once.
      await import("recharts");
      await plot();
      expect(library.loads).toBe(1);

      // No file imports the library, except its types, in a way that puts it into the first load.
      const files = ["app", "components", "features", "hooks", "lib"].flatMap((folder) =>
        readdirSync(folder, { recursive: true, encoding: "utf8" })
          .filter((name) => /(?<!\.test)\.tsx?$/.test(name))
          .map((name) => `${folder}/${name}`),
      );
      const importers = files.filter((file) =>
        /^(?:import(?! type)|export)\b[^;]*from "recharts/m.test(readFileSync(file, "utf8")),
      );
      expect(files).toContain("components/ui/chart.tsx");
      expect(importers).toEqual([]);
    },
    LIBRARY_TIMEOUT,
  );
});

describe.each(THEMES)("Chart in the %s theme", (theme) => {
  it.each([
    ["area", Stars],
    ["line", Forks],
    ["bar", ResponseTime],
  ])("every state renders: %s", async (_, Example) => {
    const { container } = renderInTheme(theme, <Example />);

    await plot();
    expect(region(container)).not.toHaveAttribute("aria-busy");
    await expectNoAxeViolations(container);
    expect(focusOverrides(container)).toEqual([]);
  });

  it("every state renders: loading", async () => {
    const { container } = renderInTheme(
      theme,
      <Chart status="loading">
        <h3>Stars</h3>
      </Chart>,
    );

    expect(region(container)).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector("[data-variant=chart]")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Stars" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    await expectNoAxeViolations(container);
  });

  it.each(["empty", "error"] as const)("every state renders: %s", async (status) => {
    const { container } = renderInTheme(theme, <Chart status={status} message="No history yet" />);

    expect(screen.getByText("No history yet")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    await expectNoAxeViolations(container);
  });

  it("every state renders: partial and table", async () => {
    const user = userEvent.setup();
    const { container } = renderInTheme(
      theme,
      <Chart {...base} type="area" data={DATA} series={STARS}>
        <Badge>Partial history</Badge>
      </Chart>,
    );
    expect(screen.getByText("Partial history")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Table" }));

    const table = screen.getByRole("table", { name: "Stars per day" });
    const rows = within(table).getAllByRole("row");
    expect(rows.map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ["Date", "Stars"],
      ["day 3", "1,118"],
      ["day 4", "1,150"],
      ["day 5", "1,204"],
    ]);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Partial history")).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });
});

describe("Chart", () => {
  it("the server renders a placeholder of the same height", () => {
    const html = renderToString(<Stars />);

    expect(html).toContain('data-variant="chart"');
    expect(html).not.toContain("<svg");
  });

  it("the toggle works with the keyboard", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Stars />);
    await plot();

    await user.tab();
    expect(screen.getByRole("radio", { name: "Chart" })).toBeChecked();
    expect(screen.getByRole("radiogroup", { name: "Show Stars as" })).toBeInTheDocument();
    await user.keyboard("{ArrowRight} ");

    expect(screen.getByRole("radio", { name: "Table" })).toBeChecked();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("series differ in dashes and have direct labels, not colour alone", async () => {
    renderInTheme("light", <Forks />);
    const image = await plot();

    const lines = [...image.querySelectorAll(".recharts-line-curve")];
    expect(lines.map((line) => line.getAttribute("stroke"))).toEqual([
      "var(--chart-1)",
      "var(--chart-2)",
      "var(--chart-3)",
    ]);
    expect(new Set(lines.map((line) => line.getAttribute("stroke-dasharray"))).size).toBe(3);
    // Each name stands beside a piece of its own line.
    for (const [index, label] of ["Forks", "Issues", "People"].entries()) {
      const sample = within(image).getByText(label).parentElement?.querySelector("path:last-child");
      expect(sample).toHaveAttribute("stroke", lines[index]?.getAttribute("stroke"));
      expect(sample?.getAttribute("stroke-dasharray")).toBe(
        lines[index]?.getAttribute("stroke-dasharray"),
      );
    }
  });

  it("direct labels keep apart when the lines end close together", async () => {
    renderInTheme(
      "light",
      <Chart
        {...base}
        type="line"
        data={[{ x: "2026-12-03", values: [100, 101, 0, null] }]}
        series={[{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }]}
      />,
    );
    const image = await plot();
    const y = (label: string) => Number(within(image).getByText(label).getAttribute("y"));

    expect(y("A") - y("B")).toBeGreaterThanOrEqual(14);
    expect(y("C") - y("A")).toBeGreaterThanOrEqual(14);
    expect(within(image).queryByText("D")).toBeNull();
  });

  it("a missing day is a gap, and a value between two gaps shows as a dot", async () => {
    renderInTheme("light", <Forks />);
    const image = await plot();

    expect(image.querySelectorAll("[data-slot=chart-dot]")).toHaveLength(3);
  });

  it("the table shows a dash for a missing value", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Forks />);
    await user.click(screen.getByRole("radio", { name: "Table" }));

    expect(screen.getByRole("row", { name: "day 4 2 — 5" })).toBeInTheDocument();
  });

  it("bars carry their value, and the reference line has a text", async () => {
    renderInTheme("light", <ResponseTime />);
    const image = await plot();

    // Not the grey of the library, which is too light.
    expect(within(image).getByText("31").closest("text")).toHaveAttribute(
      "fill",
      "var(--foreground)",
    );
    expect(within(image).getByText("target 48 h")).toBeInTheDocument();
    expect(image.querySelector(".recharts-reference-line-line")).toBeInTheDocument();
  });

  it("focus shows the values, arrow keys move, and Esc hides them", async () => {
    const user = userEvent.setup();
    renderInTheme("light", <Forks />);
    const image = await plot();
    const tooltip = () => document.querySelector("[data-slot=chart-tooltip]");

    act(() => image.focus());
    await waitFor(() => expect(tooltip()).toHaveTextContent("day 3Forks1Issues9"));
    fireEvent.keyDown(image, { key: "ArrowRight" });
    await waitFor(() => expect(tooltip()).toHaveTextContent("day 4Forks2People5"));

    await user.keyboard("{Escape}");
    expect(tooltip()).toBeNull();
    fireEvent.keyDown(image, { key: "ArrowRight" });
    await waitFor(() => expect(tooltip()).toHaveTextContent("day 5"));
  });

  it("only fades in, and not under reduced motion", async () => {
    renderInTheme("light", <Stars />);
    const image = await plot();

    // The animations of the library would draw the line over 1.5 s.
    expect(image.querySelector(".recharts-area-area")).toBeInTheDocument();
    expect(image.closest("[data-slot=chart-plot]")).toHaveClass(
      "motion-safe:animate-in",
      "motion-safe:fade-in-0",
    );
  });

  it("texts and lines take the colours of the system in forced colours", async () => {
    renderInTheme("light", <Stars />);
    const image = await plot();

    // The browser replaces neither fill nor stroke of a picture.
    expect(image.closest("[data-slot=chart-plot]")).toHaveClass(
      "forced-colors:[--foreground:CanvasText]",
      "forced-colors:[--muted-foreground:CanvasText]",
      "forced-colors:[--chart-1:CanvasText]",
    );
  });

  it("puts no style element and no raw HTML into the page", async () => {
    const { container } = renderInTheme("light", <Stars />);
    await plot();

    expect(container.querySelector("style")).toBeNull();
    expect(readFileSync("components/ui/chart.tsx", "utf8")).not.toContain("dangerously");
  });
});

describe("Chart without its library", () => {
  it("the table takes over when the library cannot be loaded", async () => {
    // Last in this file: from here on the library stays away.
    vi.resetModules();
    vi.doMock("recharts", () => {
      throw new Error("offline");
    });
    const { Chart: OfflineChart } = await import("./chart");
    const { container } = renderInTheme(
      "light",
      <OfflineChart {...base} type="area" data={DATA} series={STARS} />,
    );

    expect(await screen.findByRole("table", { name: "Stars per day" })).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(region(container)).not.toHaveAttribute("aria-busy");
  });
});
