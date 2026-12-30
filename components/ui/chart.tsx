"use client";

import type * as Recharts from "recharts";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { ScrollArea } from "./scroll-area";
import { Skeleton } from "./skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";

/* The library is large, so it must not be in the first load of any page (NR-003). Only its types are
   imported here. The parts that a chart needs arrive with the first chart. */

type Library = Pick<
  typeof Recharts,
  | "Area"
  | "Bar"
  | "CartesianGrid"
  | "ComposedChart"
  | "LabelList"
  | "Line"
  | "ReferenceLine"
  | "ResponsiveContainer"
  | "Tooltip"
  | "XAxis"
  | "YAxis"
  | "ZIndexLayer"
  | "usePlotArea"
  | "useYAxisScale"
>;

async function loadLibrary(): Promise<Library> {
  const {
    Area,
    Bar,
    CartesianGrid,
    ComposedChart,
    LabelList,
    Line,
    ReferenceLine,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
    ZIndexLayer,
    usePlotArea,
    useYAxisScale,
  } = await import("recharts");
  return {
    Area,
    Bar,
    CartesianGrid,
    ComposedChart,
    LabelList,
    Line,
    ReferenceLine,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
    ZIndexLayer,
    usePlotArea,
    useYAxisScale,
  };
}

/** Undefined while loading, null when the library cannot be loaded. */
function useLibrary(isNeeded: boolean) {
  const [library, setLibrary] = useState<Library | null>();

  useEffect(() => {
    if (!isNeeded) return;
    let isCurrent = true;
    loadLibrary().then(
      (loaded) => isCurrent && setLibrary(loaded),
      () => isCurrent && setLibrary(null),
    );
    return () => {
      isCurrent = false;
    };
  }, [isNeeded]);

  return library;
}

export type ChartPoint = {
  /** Unique, for example a day as `2026-12-03`. */
  x: string;
  /** One value per series. `null` is a day without a value, and the line has a gap there. */
  values: readonly (number | null)[];
};
export type ChartData = readonly ChartPoint[];
export type ChartSeries = { label: string };

export type ChartLabels = {
  /** Name of the switch between chart and table. */
  view: string;
  chart: string;
  table: string;
  /** Head of the first column of the table. */
  x: string;
  /** Name of the table. */
  caption: string;
};

type PlotProps = {
  /** What the chart says, for screen readers: current value, change and start (accessibility.md §5). */
  summary: string;
  data: ChartData;
  formatX: (x: string) => string;
  formatValue: (value: number) => string;
  /** A horizontal line, always with its text. */
  reference?: { value: number; label: string };
} & (
  | { type: "area" | "line"; series: readonly ChartSeries[] }
  /** Bars differ by their place on the axis, so there is one series. */
  | { type: "bar"; series: readonly [ChartSeries] }
);

export type ChartProps = Omit<ComponentProps<"div">, "aria-busy" | "children"> & {
  /** Title, current value, range and the badge "Partial history". They stand before the switch. */
  children?: ReactNode;
} & (
    | { status: "loading" }
    /** A sentence for `empty`, an `Alert` for `error`. */
    | { status: "empty" | "error"; message: ReactNode }
    | ({ status?: "ready"; labels: ChartLabels } & PlotProps)
  );

/** Chart, table and placeholder have the same height, so nothing moves. */
const HEIGHT = "h-50 md:h-60";

/**
 * A chart that can be switched to a table with the same values (NR-001). The library loads with the
 * first chart; if that fails, the table shows.
 */
export function Chart(props: ChartProps) {
  if ("labels" in props) return <ReadyChart {...props} />;
  if (props.status === "loading") {
    const { status, children, ...rest } = props;
    return (
      <ChartFrame {...rest} status={status} header={children} aria-busy>
        <Skeleton variant="chart" />
      </ChartFrame>
    );
  }
  const { status, message, children, ...rest } = props;
  return (
    <ChartFrame {...rest} status={status} header={children}>
      <div
        className={cn(
          HEIGHT,
          "flex flex-col items-center justify-center text-center text-muted-foreground",
        )}
      >
        {message}
      </div>
    </ChartFrame>
  );
}

type ChartFrameProps = ComponentProps<"div"> & { status: string; header: ReactNode };

function ChartFrame({ status, header, className, children, ...props }: ChartFrameProps) {
  return (
    <div
      data-slot="chart"
      data-status={status}
      className={cn("flex min-w-0 flex-col gap-3 text-sm", className)}
      {...props}
    >
      {header}
      {children}
    </div>
  );
}

type View = "chart" | "table";

function ReadyChart({
  status = "ready",
  labels,
  children,
  summary,
  type,
  series,
  data,
  formatX,
  formatValue,
  reference,
  ...props
}: Extract<ChartProps, { labels: ChartLabels }>) {
  const [chosen, setChosen] = useState<View>("chart");
  const library = useLibrary(chosen === "chart");
  const view = library === null ? "table" : chosen;
  const plot = { summary, type, series, data, formatX, formatValue, reference };

  return (
    <ChartFrame
      {...props}
      status={status}
      header={children}
      aria-busy={(view === "chart" && !library) || undefined}
    >
      {library !== null && (
        <ToggleGroup
          type="single"
          size="sm"
          aria-label={labels.view}
          value={view}
          onValueChange={(value) => setChosen(value as View)}
        >
          <ToggleGroupItem value="chart">{labels.chart}</ToggleGroupItem>
          <ToggleGroupItem value="table">{labels.table}</ToggleGroupItem>
        </ToggleGroup>
      )}
      {view === "table" && <DataTable labels={labels} {...plot} />}
      {view === "chart" && !library && <Skeleton variant="chart" />}
      {view === "chart" && library && (
        <div
          data-slot="chart-plot"
          className={cn(
            HEIGHT,
            "text-2xs duration-(--motion-duration-slow) ease-standard motion-safe:animate-in motion-safe:fade-in-0",
            // Forced colours replace the page behind the picture, but no fill or stroke in it.
            "forced-colors:[--chart-1:CanvasText] forced-colors:[--chart-2:CanvasText] forced-colors:[--chart-3:CanvasText] forced-colors:[--chart-4:CanvasText] forced-colors:[--chart-5:CanvasText]",
            "forced-colors:[--foreground:CanvasText] forced-colors:[--border:GrayText] forced-colors:[--card:Canvas] forced-colors:[--muted:Canvas] forced-colors:[--muted-foreground:CanvasText]",
          )}
        >
          <Plot library={library} {...plot} />
        </div>
      )}
    </ChartFrame>
  );
}

type AnyPlotProps = Omit<PlotProps, "type" | "series"> & {
  type: "area" | "line" | "bar";
  series: readonly ChartSeries[];
};

/** Colour and dashes of each series. The dashes tell lines apart without colour. */
const LOOKS = [
  { color: "var(--chart-1)", dashes: undefined },
  { color: "var(--chart-2)", dashes: "8 4" },
  { color: "var(--chart-3)", dashes: "2 3" },
  { color: "var(--chart-4)", dashes: "10 3 2 3" },
  { color: "var(--chart-5)", dashes: "5 2" },
] as const;

const lookOf = (index: number) => LOOKS[index % LOOKS.length] ?? LOOKS[0];

const valueAt = (point: ChartPoint | undefined, series: number) => point?.values[series] ?? null;

/** A value with a gap on both sides has no line, so it needs a dot. */
const isIsolated = (data: ChartData, series: number, index: number) =>
  valueAt(data[index], series) !== null &&
  valueAt(data[index - 1], series) === null &&
  valueAt(data[index + 1], series) === null;

/** Esc hides the values under the pointer or the focus; the next move shows them again (1.4.13). */
function useDismissed() {
  const [isDismissed, setIsDismissed] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => setIsDismissed(event.key === "Escape");
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return { isDismissed, onMove: () => setIsDismissed(false) };
}

/** The library sets a grey of its own as a style, which a class cannot replace. */
const TICK = { fill: "var(--muted-foreground)" };

function Plot({
  library,
  type,
  series,
  data,
  summary,
  formatX,
  formatValue,
  reference,
}: AnyPlotProps & { library: Library }) {
  const {
    CartesianGrid,
    ComposedChart,
    ReferenceLine,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
  } = library;
  const { isDismissed, onMove } = useDismissed();

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        data={data}
        margin={{ top: 20, right: 8, bottom: 0, left: 0 }}
        role="img"
        aria-label={summary}
        onMouseMove={onMove}
      >
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis
          dataKey="x"
          tickFormatter={formatX}
          tickLine={false}
          tickMargin={8}
          minTickGap={24}
          tick={TICK}
          axisLine={{ stroke: "var(--border)" }}
        />
        <YAxis
          width="auto"
          tick={TICK}
          tickFormatter={formatValue}
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
        />
        {series.map((_, index) => renderSeries({ library, type, data, index, formatValue }))}
        {reference && (
          <ReferenceLine
            y={reference.value}
            ifOverflow="extendDomain"
            stroke="var(--muted-foreground)"
            strokeDasharray="4 4"
            label={{ value: reference.label, position: "insideBottomRight", ...TICK }}
          />
        )}
        {type !== "bar" && <EndLabels library={library} series={series} data={data} />}
        <Tooltip
          active={isDismissed ? false : undefined}
          isAnimationActive={false}
          cursor={type === "bar" ? { fill: "var(--muted)" } : { stroke: "var(--muted-foreground)" }}
          content={({ active, label }) => {
            const point = active && data.find(({ x }) => x === label);
            return point ? (
              <ChartTooltip point={point} {...{ series, formatX, formatValue }} />
            ) : null;
          }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

type SeriesProps = Pick<AnyPlotProps, "type" | "data" | "formatValue"> & {
  library: Library;
  index: number;
};

/** A function and not a component, because the chart looks for the types of its own children. */
function renderSeries({ library, type, data, index, formatValue }: SeriesProps) {
  const { Area, Bar, LabelList, Line } = library;
  const { color, dashes } = lookOf(index);
  const dataKey = `values.${index}`;

  if (type === "bar") {
    return (
      <Bar key={index} dataKey={dataKey} fill={color} maxBarSize={40} isAnimationActive={false}>
        <LabelList
          position="top"
          fill="var(--foreground)"
          formatter={(value) => formatValue(Number(value))}
        />
      </Bar>
    );
  }

  const line = {
    dataKey,
    stroke: color,
    strokeWidth: 2,
    strokeDasharray: dashes,
    // The library would draw the line in 1.5 s. The whole plot fades in instead.
    isAnimationActive: false,
    activeDot: { r: 4, fill: color, stroke: "var(--card)" },
    dot: ({ cx, cy, index: at }: { cx?: number; cy?: number; index: number }) =>
      isIsolated(data, index, at) ? (
        <circle key={at} data-slot="chart-dot" cx={cx} cy={cy} r={3} fill={color} />
      ) : null,
  };
  return type === "area" ? (
    <Area key={index} {...line} fill={color} fillOpacity={0.15} />
  ) : (
    <Line key={index} {...line} />
  );
}

/** Space between the base lines of two direct labels, and above a line, in px. */
const LABEL_GAP = 14;
const LABEL_OFFSET = 8;
/** `DefaultZIndexes.label` of the library: over the lines. */
const LABEL_LAYER = 2000;

/** Moves labels down until none covers another, and up again if the last one is under the chart. */
function spread<Label extends { y: number }>(labels: readonly Label[], bottom: number) {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  let previous = -Infinity;
  const placed = sorted.map((label) => {
    previous = Math.max(label.y, previous + LABEL_GAP);
    return { ...label, y: previous };
  });
  const excess = Math.max(0, previous - bottom);
  return placed.map((label) => ({ ...label, y: label.y - excess }));
}

/** Length of the piece of line beside a label, and its distance from the text, in px. */
const SAMPLE = 20;
const SAMPLE_GAP = 4;

/** The name of each line at its end. Two or more names also show a piece of their line. */
function EndLabels({
  library,
  series,
  data,
}: Pick<AnyPlotProps, "series" | "data"> & { library: Library }) {
  const { ZIndexLayer, usePlotArea, useYAxisScale } = library;
  const area = usePlotArea();
  const scale = useYAxisScale();
  if (!area || !scale) return null;

  const wanted = series.flatMap(({ label }, index) => {
    const last = valueAt(
      data.findLast((point) => valueAt(point, index) !== null),
      index,
    );
    const y = last === null ? undefined : scale(last);
    return y === undefined ? [] : [{ label, index, y: y - LABEL_OFFSET }];
  });
  const end = area.x + area.width;
  const hasSamples = series.length > 1;

  const labels = spread(wanted, area.y + area.height - LABEL_OFFSET).map(({ label, index, y }) => (
    <g key={label}>
      <text
        data-slot="chart-label"
        x={hasSamples ? end - SAMPLE - SAMPLE_GAP : end}
        y={y}
        textAnchor="end"
        // An edge in the colour of the card keeps the text readable over a line.
        stroke="var(--card)"
        strokeWidth={3}
        paintOrder="stroke"
        className="fill-foreground text-xs font-medium"
      >
        {label}
      </text>
      {hasSamples && (
        <LineSample index={index} x={end - SAMPLE} y={y - SAMPLE_GAP} width={SAMPLE} hasEdge />
      )}
    </g>
  ));
  return <ZIndexLayer zIndex={LABEL_LAYER}>{labels}</ZIndexLayer>;
}

type LineSampleProps = { index: number; x: number; y: number; width: number; hasEdge?: boolean };

/** A short piece of the line of a series, with its colour and dashes. */
function LineSample({ index, x, y, width, hasEdge = false }: LineSampleProps) {
  const { color, dashes } = lookOf(index);
  const d = `M${x} ${y}h${width}`;
  return (
    <>
      {hasEdge && <path d={d} stroke="var(--card)" strokeWidth={8} />}
      <path d={d} stroke={color} strokeWidth={2} strokeDasharray={dashes} />
    </>
  );
}

type ChartTooltipProps = Pick<AnyPlotProps, "series" | "formatX" | "formatValue"> & {
  point: ChartPoint;
};

function ChartTooltip({ point, series, formatX, formatValue }: ChartTooltipProps) {
  return (
    <div
      data-slot="chart-tooltip"
      className="flex flex-col gap-1 rounded-lg border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-2"
    >
      <span className="font-medium">{formatX(point.x)}</span>
      {series.map(({ label }, index) => {
        const value = valueAt(point, index);
        if (value === null) return null;
        return (
          <span key={label} className="flex items-center gap-2">
            <svg aria-hidden="true" viewBox="0 0 24 4" className="h-1 w-6">
              <LineSample index={index} x={0} y={2} width={24} />
            </svg>
            <span className="text-muted-foreground">{label}</span>
            <span className="ms-auto font-medium tabular-nums">{formatValue(value)}</span>
          </span>
        );
      })}
    </div>
  );
}

type DataTableProps = Pick<AnyPlotProps, "series" | "data" | "formatX" | "formatValue"> & {
  labels: ChartLabels;
};

/** The same values as the chart. A day without any value stays out, as in the chart. */
function DataTable({ labels, series, data, formatX, formatValue }: DataTableProps) {
  return (
    <ScrollArea aria-label={labels.caption} className={HEIGHT}>
      {/* Room for the scrollbar, which lies over the content. */}
      <div className="pe-3">
        <Table container={false}>
          <TableCaption className="sr-only">{labels.caption}</TableCaption>
          <TableHeader sticky className="top-0 bg-card">
            <TableRow>
              <TableHead>{labels.x}</TableHead>
              {series.map(({ label }) => (
                <TableHead key={label} className="text-end">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data
              .filter(({ values }) => values.some((value) => value !== null))
              .map(({ x, values }) => (
                <TableRow key={x}>
                  <TableHead scope="row" className="font-normal">
                    {formatX(x)}
                  </TableHead>
                  {series.map(({ label }, index) => {
                    const value = values[index] ?? null;
                    return (
                      <TableCell key={label} className="text-end">
                        {value === null ? "—" : formatValue(value)}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
    </ScrollArea>
  );
}
