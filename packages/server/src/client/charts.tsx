import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { cn } from "cn";
import { useVigie } from "./context.ts";
import type { ChartConfig } from "./ui/chart.tsx";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip } from "./ui/chart.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";

/** Colours of the series, in this order, never cycled: they pass the colour-blind check as a set. */
export const SERIES = ["var(--event)", "var(--log)", "var(--metric)", "var(--span)"] as const;
export type Tone = "primary" | "destructive";
export type ChartKind = "bar" | "area" | "line";

export interface Point {
  t: number;
  /** One value per series. A missing one breaks the line. */
  [series: string]: number | null;
}

/** Measures of the same unit over time. */
export function TimeChart({
  points,
  series,
  kind,
  label,
  unit,
  tick,
  tone = "primary",
  height = 180,
}: {
  points: Point[];
  /** Column, and name on screen. */
  series: readonly { key: string; name: string }[];
  kind: ChartKind;
  /** Says the time of a point. */
  label: (t: number) => string;
  unit: (value: number) => string;
  /** The same on the axis, shorter. */
  tick: (value: number) => string;
  tone?: Tone;
  height?: number;
}) {
  const colors = series.map((_, i) =>
    series.length > 1 ? SERIES[i]! : tone === "destructive" ? "var(--destructive)" : SERIES[0],
  );
  const config: ChartConfig = Object.fromEntries(
    series.map((s, i) => [s.key, { label: s.name, color: colors[i]! }]),
  );
  const whole = points.every((p) => series.every((s) => Number.isInteger(p[s.key] ?? 0)));
  const Chart = { bar: BarChart, area: AreaChart, line: LineChart }[kind];
  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
      <Chart data={points} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} barCategoryGap="18%">
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="t"
          tickFormatter={label}
          tick={{ fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={36}
          interval="equidistantPreserveStart"
        />
        <YAxis
          width="auto"
          tickFormatter={tick}
          tick={{ fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={false}
          tickCount={4}
          allowDecimals={!whole}
        />
        <ChartTooltip
          cursor={
            kind === "bar" ? { fill: "var(--muted)", opacity: 0.6 } : { stroke: "var(--muted-foreground)" }
          }
          isAnimationActive={false}
          content={({ active, payload, label: t }) =>
            active && payload.length ? (
              <Reading
                title={label(Number(t))}
                lines={payload.map((p) => ({
                  name: series.find((s) => s.key === p.dataKey)?.name ?? "",
                  color: p.color ?? "",
                  value: typeof p.value === "number" ? unit(p.value) : "—",
                }))}
              />
            ) : null
          }
        />
        {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
        {series.map(({ key }, i) => {
          const color = colors[i]!;
          const common = { dataKey: key, isAnimationActive: false } as const;
          if (kind === "bar")
            return <Bar key={key} {...common} fill={color} radius={[4, 4, 0, 0]} maxBarSize={24} />;
          if (kind === "area")
            return (
              <Area
                key={key}
                {...common}
                type="monotone"
                stroke={color}
                strokeWidth={2}
                fill={color}
                fillOpacity={0.12}
              />
            );
          return <Line key={key} {...common} type="monotone" stroke={color} strokeWidth={2} dot={false} />;
        })}
      </Chart>
    </ChartContainer>
  );
}

/** What a chart says under the pointer. */
export function Reading({
  title,
  lines,
}: {
  title: string;
  lines: readonly { name: string; value: string; color: string }[];
}) {
  return (
    <div className="grid min-w-36 gap-1.5 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="text-muted-foreground">{title}</p>
      {lines.map((l, i) => (
        <p key={i} className="flex items-center gap-2">
          <span className="size-2 rounded-[2px]" style={{ background: l.color }} aria-hidden />
          <span>{l.name}</span>
          <span className="nums ml-auto pl-4 font-semibold">{l.value}</span>
        </p>
      ))}
    </div>
  );
}

export interface Item {
  label: string;
  value: number;
  color?: string | undefined;
}

const wash = (color: string | undefined): string =>
  `color-mix(in oklab, ${color ?? "var(--event)"} 22%, transparent)`;

/** Amounts side by side, in the order given. The bar lies behind its name. */
export function List({
  items,
  unit,
  share = true,
}: {
  items: readonly Item[];
  unit: (value: number) => string;
  share?: boolean;
}) {
  const { format } = useVigie();
  const max = Math.max(1, ...items.map((i) => i.value));
  const total = items.reduce((sum, i) => sum + i.value, 0) || 1;
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {items.map((item, i) => (
        <li key={i} className="flex h-8 items-center gap-3 text-sm">
          <div className="relative flex h-full min-w-0 flex-1 items-center">
            <div
              className="absolute inset-y-0 left-0 rounded-sm border-l-3"
              style={{
                width: `max(3px, ${(item.value / max) * 100}%)`,
                background: wash(item.color),
                borderColor: item.color ?? "var(--event)",
              }}
            />
            <span className="relative truncate pl-3" title={item.label}>
              {item.label || "—"}
            </span>
          </div>
          <span className="nums shrink-0 font-medium">{unit(item.value)}</span>
          {share && (
            <span className="nums w-10 shrink-0 text-right text-xs text-muted-foreground">
              {format.percent(item.value / total)}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Steps in order: what is left of the first one, and what each lost. */
export function Steps({ items, unit }: { items: readonly Item[]; unit: (value: number) => string }) {
  const { format, messages } = useVigie();
  const first = items[0]?.value || 1;
  return (
    <ol className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {items.map((item, i) => {
        const before = items[i - 1]?.value;
        return (
          <li key={i} className="flex h-8 items-center gap-3 text-sm">
            <div className="relative flex h-full min-w-0 flex-1 items-center">
              <div
                className="absolute inset-y-0 left-0 rounded-sm border-l-3"
                style={{
                  width: `max(3px, ${Math.min(1, item.value / first) * 100}%)`,
                  background: wash(item.color),
                  borderColor: item.color ?? "var(--event)",
                }}
              />
              <span className="relative truncate pl-3">{item.label}</span>
            </div>
            <span className="nums w-20 shrink-0 text-right text-xs text-muted-foreground max-sm:hidden">
              {before !== undefined &&
                before > item.value &&
                messages.lost(format.percent(1 - item.value / before))}
            </span>
            <span className="nums">{unit(item.value)}</span>
            <span className="nums w-12 text-right font-semibold">{format.percent(item.value / first)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export interface Cell {
  x: string;
  y: string;
  value: number;
}

/** Amounts by row and column, one hue from pale to full. */
export function Cells({ cells, unit }: { cells: readonly Cell[]; unit: (value: number) => string }) {
  const columns = [...new Set(cells.map((c) => c.x))];
  const lines = [...new Set(cells.map((c) => c.y))];
  const by = new Map(cells.map((c) => [JSON.stringify([c.x, c.y]), c.value]));
  const max = Math.max(1, ...cells.map((c) => c.value));
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-separate border-spacing-0.5 text-xs">
        <thead>
          <tr>
            <td className="w-24" />
            {columns.map((x) => (
              <th key={x} scope="col" className="truncate pb-1 font-normal text-muted-foreground">
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((y) => (
            <tr key={y}>
              <th scope="row" className="truncate pr-2 text-right font-normal text-muted-foreground">
                {y}
              </th>
              {columns.map((x) => {
                const value = by.get(JSON.stringify([x, y])) ?? 0;
                return (
                  <Tooltip key={x}>
                    <TooltipTrigger asChild>
                      <td className="h-7 rounded-[3px] bg-muted p-0 hover:ring-2 hover:ring-ring">
                        <div
                          className={cn("h-7 rounded-[3px] bg-event")}
                          style={{ opacity: value ? 0.15 + 0.85 * (value / max) : 0 }}
                        />
                        <span className="sr-only">{unit(value)}</span>
                      </td>
                    </TooltipTrigger>
                    <TooltipContent>
                      {y}, {x} <b className="nums">{unit(value)}</b>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The shape of an activity, without axis: beside a name. */
export function Spark({ values, className }: { values: readonly number[]; className?: string }) {
  const max = Math.max(1, ...values);
  const step = 60 / Math.max(1, values.length - 1);
  const line = values.map((v, i) => `${(i * step).toFixed(1)},${(17 - (v / max) * 15).toFixed(1)}`);
  return (
    <svg viewBox="0 0 60 18" className={cn("h-4.5! w-15! text-event", className)} aria-hidden>
      <polygon points={`0,18 ${line.join(" ")} 60,18`} fill="currentColor" opacity={0.16} />
      <polyline
        points={line.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}
