import type { CSSProperties, ReactNode } from "react";
import { createContext, useContext } from "react";
import { DownloadIcon, Maximize2Icon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { cn } from "cn";
import type { Cell, ChartKind, Item, Point, Tone } from "./charts.tsx";
import { Cells, List, SERIES, Steps, TimeChart } from "./charts.tsx";
import type { Result } from "./context.ts";
import { useScopedQuery, useVigie } from "./context.ts";
import { slices, toCsv } from "./format.ts";
import { Guard, Rows } from "./parts.tsx";
import type { Shared } from "./share.ts";
import { useShared } from "./share.ts";
import type { SignalRow } from "./signals.tsx";
import { SignalList } from "./signals.tsx";
import type { Sql } from "./sql.ts";
import { compile, readable } from "./sql.ts";
import { Button } from "./ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.tsx";
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table.tsx";

/** Columns of `Grid` a panel takes. On a phone every panel takes the whole width, and figures half of it. */
interface Placed {
  span?: number;
}
const placed = (span: number | undefined): CSSProperties | undefined =>
  span ? ({ "--place": `span ${span}` } as CSSProperties) : undefined;

export function Grid({ cols = 2, span, children }: Placed & { cols?: number; children: ReactNode }) {
  return (
    <div
      className="col-span-2 grid min-w-0 grid-cols-2 items-start gap-4 lg:col-(--place) lg:grid-cols-(--cols)"
      style={{ "--cols": `repeat(${cols}, minmax(0, 1fr))`, ...placed(span ?? 1) } as CSSProperties}
    >
      {children}
    </div>
  );
}

interface PanelBase extends Placed {
  title: ReactNode;
  /** Right of the title: a link, a choice. */
  actions?: ReactNode;
}
export interface PanelProps<Row> extends PanelBase {
  query: Sql<Row>;
  empty?: ReactNode;
  /** Takes half of a phone's width rather than all of it. */
  small?: boolean;
  /** Draws the rows with any component. */
  children: (rows: Row[]) => ReactNode;
}

/** A frame around the rows of a query: waiting, failure, enlarged view, query and export. */
export const Panel = <Row,>(panel: PanelProps<Row>): ReactNode => (
  <Shown {...panel} shared={{ kind: "rows" }} />
);

/** `shared`: how a widget may show the same rows; not at all without it. */
function Shown<Row>({
  query,
  empty,
  small,
  shared,
  children,
  ...frame
}: PanelProps<Row> & { shared?: Shared | undefined }) {
  const { scope } = useVigie();
  const result = useScopedQuery(query, scope);
  useShared(frame.title, query, result.rows, shared);
  const body = (
    <Rows result={result} empty={empty} small={small}>
      {children}
    </Rows>
  );
  return (
    <Frame {...frame} small={small} details={<Details title={frame.title} result={result} body={body} />}>
      {body}
    </Frame>
  );
}

/** Inside `Stats`, a panel has no frame of its own. */
const Joined = createContext(false);

/** Figures side by side in a single strip, the width of the page. */
export function Stats({ children }: { children: ReactNode }) {
  return (
    <div className="col-span-2 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:col-span-full lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      <Joined value={true}>{children}</Joined>
    </div>
  );
}

/** The same frame around anything that is not a query. */
export function Frame({
  title,
  actions,
  span,
  small,
  details,
  children,
}: PanelBase & { small?: boolean | undefined; details?: ReactNode; children: ReactNode }) {
  const { messages } = useVigie();
  const joined = useContext(Joined);
  return (
    <section
      className={cn(
        "group/panel grid min-w-0 content-start gap-3 bg-card/80 p-4 text-card-foreground sm:px-5",
        joined ? "max-lg:last:odd:col-span-2" : "rounded-xl border lg:col-(--place)",
        !joined && (small ? "col-span-1" : "col-span-2"),
        small && "gap-1",
      )}
      style={joined ? undefined : placed(span ?? 1)}
    >
      <div className="flex min-h-6 min-w-0 items-center gap-3">
        <h2 className={cn("min-w-0 truncate", small ? "text-sm text-muted-foreground" : "font-semibold")}>
          {title}
        </h2>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {actions}
          {details}
        </div>
      </div>
      <Joined value={false}>
        <Guard message={messages.crashed}>{children}</Guard>
      </Joined>
    </section>
  );
}

function Details<Row>({ title, result, body }: { title: ReactNode; result: Result<Row>; body: ReactNode }) {
  const { messages, format } = useVigie();
  const rows = result.rows ?? [];
  const save = (): void => {
    const url = URL.createObjectURL(new Blob([toCsv(rows as object[])], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "vigie.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={messages.details}
          title={messages.details}
          className="-mr-1.5 text-muted-foreground transition-opacity focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/panel:opacity-100 data-[state=open]:opacity-100"
        >
          <Maximize2Icon />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[min(92dvh,calc(100dvh-2*max(var(--safe-top),var(--safe-bottom))))] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-6xl">
        <DialogHeader className="flex-row flex-wrap items-center gap-3 pr-10">
          <DialogTitle className="text-lg">{title}</DialogTitle>
          <DialogDescription className="nums mr-auto">
            {messages.rows(format.count(rows.length))}
          </DialogDescription>
          <Button variant="outline" size="sm" disabled={!rows.length} onClick={save}>
            <DownloadIcon /> {messages.exportCsv}
          </Button>
        </DialogHeader>
        <Guard message={messages.crashed}>{body}</Guard>
        {result.compiled && (
          <details>
            <summary className="cursor-pointer text-sm text-muted-foreground">{messages.query}</summary>
            <pre className="mt-2 rounded-lg bg-muted p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {readable(result.compiled)}
            </pre>
          </details>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** How a figure is written. */
export type Unit = "count" | "percent" | "duration" | ((value: number) => string);
/** The same, for a widget: a function cannot travel, so it is shown at work. */
const sharedUnit = (unit: Unit = "count"): Pick<Shared, "unit" | "write"> =>
  typeof unit === "function" ? { write: unit } : { unit };
function useUnit(unit: Unit = "count"): (value: number) => string {
  const { format } = useVigie();
  return typeof unit === "function" ? unit : format[unit];
}

type Drawn<Row> = Omit<PanelProps<Row>, "children" | "small">;

/** One figure: the first column of the first row, and how it moved since the previous period. */
export function Stat<Row extends object>({
  unit,
  alert,
  better,
  label,
  note,
  query,
  ...panel
}: Drawn<Row> & {
  unit?: Unit;
  /** Written in red, for instance above a limit. */
  alert?: (value: number) => boolean;
  /** Which way is good news: colours the change. */
  better?: "up" | "down";
  /** Name on screen of a value that is a text. */
  label?: (value: string) => string;
  /** Under the figure, from the other columns of the row. */
  note?: (row: Row) => ReactNode;
}) {
  const write = useUnit(unit);
  return (
    <Shown {...panel} shared={{ kind: "value", ...sharedUnit(unit), name: label }} query={query} small>
      {(rows) => {
        const value: unknown = Object.values(rows[0]!)[0];
        const figure = typeof value === "number";
        return (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p
              className={cn(
                "nums min-w-0 font-semibold break-words",
                figure ? "text-3xl leading-9" : "text-xl leading-9",
                figure && alert?.(value) && "text-destructive",
              )}
            >
              {figure ? write(value) : typeof value === "string" && value ? (label?.(value) ?? value) : "—"}
            </p>
            {figure && <Change query={query} value={value} better={better} />}
            {note && <p className="nums w-full text-xs text-muted-foreground">{note(rows[0]!)}</p>}
          </div>
        );
      }}
    </Shown>
  );
}

/** Asks the same figure over the period just before. Says nothing when there is nothing to compare with. */
function Change<Row>({
  query,
  value,
  better,
}: {
  query: Sql<Row>;
  value: number;
  better: "up" | "down" | undefined;
}) {
  const { scope, format, messages } = useVigie();
  const earlier = { ...scope, since: 2 * scope.since - scope.until, until: scope.since };
  // A figure that does not look at the period, such as who is there now, has nothing before it.
  const moves = JSON.stringify(compile(query, earlier)) !== JSON.stringify(compile(query, scope));
  const { rows } = useScopedQuery(moves ? query : undefined, earlier);
  const before: unknown = Object.values((rows?.[0] ?? {}) as object)[0];
  if (typeof before !== "number" || before <= 0) return null;
  const ratio = value / before - 1;
  const up = ratio > 0;
  const Icon = up ? TrendingUpIcon : TrendingDownIcon;
  const good = better && ratio !== 0 && (better === "up") === up;
  return (
    <span
      title={messages.before}
      className={cn(
        "nums inline-flex items-center gap-1 text-xs font-medium text-muted-foreground",
        better && ratio !== 0 && (good ? "text-span" : "text-destructive"),
      )}
    >
      {ratio !== 0 && <Icon className="size-3.5" aria-hidden />}
      {format.change(ratio)}
      <span className="sr-only">{messages.before}</span>
    </span>
  );
}

/**
 * Measures over time: a column `t` (see `bucket`), and one to four columns of figures. Drawn as bars when there is a
 * single one, as lines otherwise, unless `kind` says so.
 */
export function TimeSeries<Row extends { t: number }>({
  unit,
  labels = {},
  kind,
  tone,
  height,
  ...panel
}: Drawn<Row> & {
  unit?: Unit;
  /** Name of each column on screen. */
  labels?: Record<string, string>;
  kind?: ChartKind;
  tone?: Tone;
  height?: number;
}) {
  const { scope, format } = useVigie();
  const write = useUnit(unit);
  const label = useTimeLabel();
  return (
    <Shown
      {...panel}
      shared={{ kind: "series", ...sharedUnit(unit), labels, none: kind === "line" ? null : 0 }}
    >
      {(rows) => {
        const names = Object.keys(rows[0]!).filter((c) => c !== "t");
        if (names.length > SERIES.length) throw new Error(`TimeSeries: ${SERIES.length} measures at most`);
        const drawn = kind ?? (names.length > 1 ? "line" : "bar");
        // Nothing counted is zero on a bar; a measure that is missing is a hole in a line.
        const none = drawn === "line" ? null : 0;
        return (
          <TimeChart
            points={pointsOf(rows, slices(scope.since, scope.until, scope.step), names, none)}
            series={names.map((key) => ({ key, name: labels[key] ?? key }))}
            kind={drawn}
            label={label}
            unit={write}
            tick={unit === undefined || unit === "count" ? format.compact : write}
            {...(tone ? { tone } : {})}
            {...(height ? { height } : {})}
          />
        );
      }}
    </Shown>
  );
}

/** Amounts along a scale that is not time, such as a level: the first column is a number, the second counts. */
export function Histogram<Row extends object>({
  unit,
  label = String,
  name = "",
  tone,
  height,
  ...panel
}: Drawn<Row> & {
  unit?: Unit;
  /** Says a place on the scale. */
  label?: (value: number) => string;
  /** What is counted, under the pointer. */
  name?: string;
  tone?: Tone;
  height?: number;
}) {
  const { format } = useVigie();
  const write = useUnit(unit);
  return (
    <Shown {...panel} shared={{ kind: "rows", ...sharedUnit(unit) }}>
      {(rows) => (
        <TimeChart
          points={scaleOf(rows.map((row) => Object.values(row) as [number, number]))}
          series={[{ key: "value", name }]}
          kind="bar"
          label={label}
          unit={write}
          tick={unit === undefined || unit === "count" ? format.compact : write}
          {...(tone ? { tone } : {})}
          {...(height ? { height } : {})}
        />
      )}
    </Shown>
  );
}

/** One point per place on the scale, those nobody reached included when they are whole numbers. */
export function scaleOf(pairs: readonly (readonly [number, number])[]): Point[] {
  const at = new Map(pairs);
  const places = [...at.keys()].sort((a, b) => a - b);
  const [low = 0, high = 0] = [places[0], places.at(-1)];
  const whole = places.every(Number.isInteger) && high - low <= 200;
  const all = whole ? Array.from({ length: high - low + 1 }, (_, i) => low + i) : places;
  return all.map((t) => ({ t, value: at.get(t) ?? 0 }));
}

/** One point per slice of the period: the database only answers with those that hold something. */
export function pointsOf(
  rows: readonly { t: number }[],
  times: readonly number[],
  names: readonly string[],
  none: number | null,
): Point[] {
  const at = new Map(rows.map((r) => [r.t, r as Point]));
  return times.map((t) => ({
    ...Object.fromEntries(names.map((name) => [name, at.get(t)?.[name] ?? none])),
    t,
  }));
}

/** Writes a slice of the period: its day, or its hour too when slices are shorter. */
export function useTimeLabel(): (t: number) => string {
  const { format, scope } = useVigie();
  return scope.step >= 86_400 ? format.date : format.moment;
}

interface Named {
  unit?: Unit;
  /** Name on screen of the first column. */
  label?: (value: string) => string;
  color?: (value: string) => string | undefined;
}
/** First column: the name. Second: the amount. */
function items(rows: readonly object[], { label, color }: Named): Item[] {
  return rows.map((row) => {
    const [name, value] = Object.values(row) as [unknown, unknown];
    const key = String(name);
    return { label: label?.(key) ?? key, value: Number(value), color: color?.(key) };
  });
}

/** Amounts by name: the first column names, the second counts. */
export function BarList<Row extends object>({
  unit,
  label,
  color,
  share = true,
  ...panel
}: Drawn<Row> &
  Named & {
    /** Part of the sum beside each amount. To turn off when the same thing may count in several lines. */
    share?: boolean;
  }) {
  const write = useUnit(unit);
  return (
    <Shown {...panel} shared={{ kind: "names", ...sharedUnit(unit), name: label }}>
      {(rows) => (
        <List
          share={share}
          items={items(rows, { ...(label ? { label } : {}), ...(color ? { color } : {}) })}
          unit={write}
        />
      )}
    </Shown>
  );
}

/** Steps of a path, one row each and in order: the first column names, the second counts. */
export function Funnel<Row extends object>({ unit, label, color, ...panel }: Drawn<Row> & Named) {
  const write = useUnit(unit);
  return (
    <Shown {...panel} shared={{ kind: "names", ...sharedUnit(unit), name: label }}>
      {(rows) => (
        <Steps
          items={items(rows, { ...(label ? { label } : {}), ...(color ? { color } : {}) })}
          unit={write}
        />
      )}
    </Shown>
  );
}

/** Amounts by column and line: the first column is the abscissa, the second the ordinate, the third counts. */
export function Heatmap<Row extends object>({ unit, ...panel }: Drawn<Row> & { unit?: Unit }) {
  const write = useUnit(unit);
  return (
    <Shown {...panel} shared={{ kind: "rows", ...sharedUnit(unit) }}>
      {(rows) => (
        <Cells
          unit={write}
          cells={rows.map((row): Cell => {
            const [x, y, value] = Object.values(row) as unknown[];
            return { x: String(x), y: String(y), value: Number(value) };
          })}
        />
      )}
    </Shown>
  );
}

export interface Column<Row> {
  label: string;
  /** Numbers are aligned right without it. */
  right?: boolean;
  render?: (row: Row) => ReactNode;
}

/** Rows drawn at once. The export has them all. */
const DRAWN = 200;

/** Rows as they are, or the columns chosen. */
export function Table<Row extends object>({
  columns,
  highlight,
  ...panel
}: Drawn<Row> & {
  columns?: Partial<Record<keyof Row & string, Column<Row>>>;
  highlight?: (row: Row) => boolean;
}) {
  const { format, messages } = useVigie();
  const write = (value: unknown): ReactNode => {
    if (typeof value === "number") return format.count(value);
    if (value === null || value === undefined) return "—";
    return typeof value === "string" ? value : JSON.stringify(value);
  };
  return (
    <Shown {...panel} shared={{ kind: "rows" }}>
      {(rows) => {
        const first = rows[0]! as Record<string, unknown>;
        const shown = Object.entries(
          columns ?? Object.fromEntries(Object.keys(first).map((name) => [name, { label: name }])),
        ) as [string, Column<Row>][];
        const side = (name: string, c: Column<Row>): string =>
          (c.right ?? typeof first[name] === "number") ? "nums text-right" : "";
        return (
          <>
            <UiTable>
              <TableHeader>
                <TableRow>
                  {shown.map(([name, c]) => (
                    <TableHead key={name} className={side(name, c)}>
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.slice(0, DRAWN).map((row, i) => (
                  <TableRow key={i} className={cn(highlight?.(row) && "bg-muted")}>
                    {shown.map(([name, c]) => (
                      <TableCell key={name} className={side(name, c)}>
                        {c.render ? c.render(row) : write((row as Record<string, unknown>)[name])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </UiTable>
            {rows.length > DRAWN && (
              <p className="mt-3 text-sm text-muted-foreground">
                {messages.firstRows(format.count(DRAWN), format.count(rows.length))}
              </p>
            )}
          </>
        );
      }}
    </Shown>
  );
}

/** Signals line by line, which no widget shows: they tell what one person did. The query returns `signalColumns`, and links each line to its session. */
export function Logs(panel: Drawn<SignalRow>) {
  return <Shown {...panel}>{(rows) => <SignalList rows={rows} />}</Shown>;
}
