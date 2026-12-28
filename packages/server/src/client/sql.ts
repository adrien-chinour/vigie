export type Param = string | number | boolean | readonly string[];

/** Filled when the query runs, from what the viewer chose in the header. */
type Hole = "filters" | "history" | "period" | "bucket";
type Part = string | { value: Param } | { hole: Hole } | { clock: "since" | "until" };

declare const row: unique symbol;
/** A query, or a piece of one. `Row` is what it returns. */
export interface Sql<Row = Record<string, unknown>> {
  readonly parts: readonly Part[];
  readonly [row]?: Row;
}

const make = <Row>(parts: readonly Part[]): Sql<Row> => ({ parts });
const isSql = (x: unknown): x is Sql<unknown> => typeof x === "object" && x !== null && "parts" in x;

/**
 * Writes a query. A value is always sent apart, never pasted into the text: `${name}` needs no quotes. Another `sql`
 * is inserted as it is.
 */
export function sql<Row = Record<string, unknown>>(
  text: TemplateStringsArray,
  ...values: readonly (Param | Sql<unknown>)[]
): Sql<Row> {
  return make<Row>(
    text.raw.flatMap((piece, i): Part[] => {
      if (i === 0) return [piece];
      const value = values[i - 1]!;
      return [...(isSql(value) ? value.parts : [{ value }]), piece];
    }),
  );
}

/** Project, environment, release and period chosen in the header. */
export const filters: Sql<never> = make([{ hole: "filters" }]);
/**
 * Project and environment, whatever the period and the release: to know who came before. It reads all that is kept,
 * so it goes with `period` around it.
 */
export const history: Sql<never> = make([{ hole: "history" }]);
/** The period alone. */
export const period: Sql<never> = make([{ hole: "period" }]);
/** Start of the time slice of a signal, in ms, slices being sized for the period: `SELECT ${bucket} AS t`. */
export const bucket: Sql<never> = make([{ hole: "bucket" }]);

export interface Scope {
  project: string;
  env: string;
  release: string;
  since: number;
  until: number;
  /** Seconds in a time slice. */
  step: number;
}

export interface Compiled {
  sql: string;
  params: Record<string, { type: string; value: Param }>;
}

function typeOf(value: Param): string {
  if (typeof value === "string") return "String";
  if (typeof value === "boolean") return "Bool";
  if (typeof value === "number") return Number.isSafeInteger(value) ? "Int64" : "Float64";
  return "Array(String)";
}

function fill(hole: Hole, scope: Scope): readonly Part[] {
  const { project, env, release, step } = scope;
  // Under names of their own: a widget asks the same query later, with another clock.
  const range = sql`received_at >= fromUnixTimestamp64Milli(${make([{ clock: "since" }])}) AND received_at < fromUnixTimestamp64Milli(${make([{ clock: "until" }])})`;
  if (hole === "period") return range.parts;
  if (hole === "bucket")
    return sql`toUnixTimestamp(toStartOfInterval(received_at, toIntervalSecond(${step}))) * 1000`.parts;
  // Above the projects there is no project to keep, nor any release.
  const only = project ? sql`project = ${project} AND env = ${env}` : sql`true`;
  if (hole === "history") return only.parts;
  return [
    ...only.parts,
    " AND ",
    ...(project && release ? sql`release = ${release} AND `.parts : []),
    ...range.parts,
  ];
}

export function compile(query: Sql<unknown>, scope: Scope): Compiled {
  const params: Compiled["params"] = {};
  const names = new Map<string, string>();
  const write = (part: Part): string => {
    if (typeof part === "string") return part;
    if ("hole" in part) return fill(part.hole, scope).map(write).join("");
    if ("clock" in part) {
      params[part.clock] = { type: "Int64", value: scope[part.clock] };
      return `{${part.clock}:Int64}`;
    }
    const type = typeOf(part.value);
    const key = `${type} ${JSON.stringify(part.value)}`;
    const name = names.get(key) ?? `p${names.size}`;
    names.set(key, name);
    params[name] = { type, value: part.value };
    return `{${name}:${type}}`;
  };
  return { sql: query.parts.map(write).join(""), params };
}

/** The query as one would type it in a ClickHouse client. */
export function readable({ sql: text, params }: Compiled): string {
  const quote = (s: string): string => `'${s.replace(/[\\']/g, "\\$&")}'`;
  const literal = (value: Param): string => {
    if (typeof value === "string") return quote(value);
    return typeof value === "object" ? `[${value.map(quote).join(", ")}]` : String(value);
  };
  return dedent(
    text.replace(/\{(p\d+|since|until):[^}]+\}/g, (whole, name: string) => {
      const param = params[name];
      return param ? literal(param.value) : whole;
    }),
  );
}

function dedent(text: string): string {
  // A piece left out leaves an empty line.
  const lines = text.split("\n").filter((l) => l.trim());
  const margins = lines
    .slice(1)
    .filter((l) => l.trim())
    .map((l) => /^ */.exec(l)![0].length);
  const margin = margins.length ? Math.min(...margins) : 0;
  return lines.map((l, i) => (i ? l.slice(margin) : l.trimStart())).join("\n");
}
