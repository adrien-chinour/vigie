import { randomUUID } from "node:crypto";
import { slices } from "../client/format.ts";
import type { WidgetPanel, WidgetSpec } from "../widget.ts";
import { KINDS, PANELS, PERIODS, UNITS } from "../widget.ts";
import type { ClickHouse, Value } from "./clickhouse.ts";
import { isValue } from "./clickhouse.ts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Widgets at most: each one lets strangers ask the database something. */
export const WIDGETS = 50;
/** Rows of a panel at most, and how long an answer serves whoever asks again. */
const ROWS = 100;
const FRESH = 60_000;

export interface Kept {
  id: string;
  at: number;
  spec: WidgetSpec;
}

type Row = Record<string, unknown>;
export type WidgetData = Pick<WidgetPanel, "title" | "kind" | "unit" | "labels"> &
  ({ value: unknown; before?: number } | { rows: Row[]; truncated?: true } | { error: string });
export interface WidgetAnswer {
  title: string;
  project: string;
  period: string;
  since: number;
  updated: number;
  panels: WidgetData[];
}

const isRecord = (x: unknown): x is Row => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const areTexts = (x: unknown): boolean =>
  x === undefined ||
  (isRecord(x) && Object.keys(x).length <= 1000 && Object.values(x).every((v) => isText(v, 200)));

function isPanel(x: unknown): x is WidgetPanel {
  if (!isRecord(x)) return false;
  const { title, kind, sql, params, columns, unit, example, labels, names, none } = x;
  return (
    isText(title, 200) &&
    KINDS.some((k) => k === kind) &&
    isText(sql, 20_000) &&
    isRecord(params) &&
    Object.entries(params).every(([name, p]) => /^\w+$/.test(name) && isRecord(p) && isValue(p.value)) &&
    isRecord(columns) &&
    [columns, labels, names].every(areTexts) &&
    (unit === undefined || UNITS.some((u) => u === unit)) &&
    (example === undefined ||
      (isRecord(example) && typeof example.value === "number" && isText(example.text, 100))) &&
    (none === undefined || none === null || none === 0)
  );
}

export function isSpec(x: unknown): x is WidgetSpec {
  if (!isRecord(x)) return false;
  const { title, project, period, path, panels } = x;
  return (
    isText(title, 200) &&
    isText(project, 100) &&
    typeof period === "string" &&
    Object.hasOwn(PERIODS, period) &&
    isText(path, 1000) &&
    /^\/(?![/\\])\S*$/.test(path) &&
    Array.isArray(panels) &&
    panels.length > 0 &&
    panels.length <= PANELS &&
    panels.every(isPanel)
  );
}

/** The widgets, kept in the database and read with the account of the dashboards. */
export class Widgets {
  private readonly writer: Pick<ClickHouse, "insert" | "query" | "run">;
  private readonly reader: Pick<ClickHouse, "query">;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private kept: Promise<Map<string, Kept>> | undefined;
  private readonly answers = new Map<string, { at: number; answer: Promise<WidgetAnswer> }>();

  constructor(
    writer: Pick<ClickHouse, "insert" | "query" | "run">,
    reader: Pick<ClickHouse, "query">,
    now: () => number,
    log: (message: string) => void,
  ) {
    this.writer = writer;
    this.reader = reader;
    this.now = now;
    this.log = log;
  }

  /** Read once: a wrong address then costs the database nothing. */
  private load(): Promise<Map<string, Kept>> {
    this.kept ??= this.writer
      .query<{ id: string; spec: string; t: number }>(
        "SELECT toString(id) AS id, spec, toFloat64(toUnixTimestamp64Milli(at)) AS t FROM widgets ORDER BY at",
      )
      .then(
        (rows) =>
          new Map(rows.map(({ id, spec, t }) => [id, { id, at: t, spec: JSON.parse(spec) as WidgetSpec }])),
      );
    this.kept.catch(() => (this.kept = undefined));
    return this.kept;
  }

  /** Latest first. */
  async all(): Promise<Kept[]> {
    return [...(await this.load()).values()].reverse();
  }
  async find(id: string): Promise<Kept | undefined> {
    return (await this.load()).get(id);
  }
  async add(spec: WidgetSpec): Promise<Kept> {
    const kept = await this.load();
    const widget = { id: randomUUID(), at: this.now(), spec };
    await this.writer.insert(
      "widgets",
      [{ id: widget.id, spec: JSON.stringify(spec), at: new Date(widget.at).toISOString() }],
      "",
    );
    kept.set(widget.id, widget);
    return widget;
  }
  async remove(id: string): Promise<void> {
    await this.writer.run("DELETE FROM widgets WHERE id = {id:UUID}", { id });
    (await this.load()).delete(id);
    this.answers.delete(id);
  }

  /** The figures, asked to the database once a minute at most however many ask. */
  read({ id, spec }: Kept): Promise<WidgetAnswer> {
    const now = this.now();
    const last = this.answers.get(id);
    if (last && now - last.at < FRESH) return last.answer;
    const answer = this.ask(spec, now);
    this.answers.set(id, { at: now, answer });
    return answer;
  }

  private async ask({ title, project, period, panels }: WidgetSpec, now: number): Promise<WidgetAnswer> {
    const { ms } = PERIODS[period];
    return {
      title,
      project,
      period,
      since: now - ms,
      updated: now,
      panels: await Promise.all(
        panels.map(async (panel): Promise<WidgetData> => {
          const { title: name, kind, unit, labels } = panel;
          const said = { title: name, kind, ...(unit ? { unit } : {}), ...(labels ? { labels } : {}) };
          try {
            return { ...said, ...(await this.figures(panel, period, now)) };
          } catch (e) {
            this.log(`widget not read: ${String(e)}`);
            return { ...said, error: "unavailable" };
          }
        }),
      ),
    };
  }

  private async figures(
    panel: WidgetPanel,
    period: WidgetSpec["period"],
    now: number,
  ): Promise<{ value: unknown; before?: number } | { rows: Row[]; truncated?: true }> {
    const { ms, step } = PERIODS[period];
    const over = (until: number): Promise<Row[]> => {
      const clock: Record<string, Value> = { since: until - ms, until };
      const params = Object.entries(panel.params).map(([k, p]): [string, Value] => [k, clock[k] ?? p.value]);
      return this.reader.query<Row>(panel.sql, Object.fromEntries(params));
    };
    const first = (row: Row | undefined): unknown => Object.values(row ?? {})[0];
    const named = (value: unknown): unknown =>
      typeof value === "string" ? (panel.names?.[value] ?? value) : value;
    if (panel.kind === "value") {
      const moves = "since" in panel.params;
      const [current, earlier] = await Promise.all([over(now), moves ? over(now - ms) : []]);
      const before = first(earlier[0]);
      return { value: named(first(current[0])) ?? null, ...(typeof before === "number" ? { before } : {}) };
    }
    const rows = await over(now);
    if (panel.kind === "series") {
      // The database only answers with the slices that hold something.
      const at = new Map(rows.map((row) => [row.t, row]));
      const none = Object.keys(panel.columns).filter((column) => column !== "t");
      const empty = Object.fromEntries(none.map((column) => [column, panel.none ?? null]));
      return { rows: slices(now - ms, now, step).map((t) => at.get(t) ?? { t, ...empty }) };
    }
    const kept = rows.slice(0, ROWS).map((row) => {
      if (!panel.names) return row;
      const [column = ""] = Object.keys(row);
      return { ...row, [column]: named(row[column]) };
    });
    return { rows: kept, ...(rows.length > ROWS ? { truncated: true as const } : {}) };
  }
}
