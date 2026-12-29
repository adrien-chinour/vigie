import { readdir, readFile } from "node:fs/promises";

export interface ClickHouseOptions {
  url: string;
  user: string;
  password: string;
  database?: string;
}

export class ClickHouseError extends Error {}

export type Value = string | number | boolean | readonly string[];
export const isValue = (v: unknown): v is Value =>
  ["string", "number", "boolean"].includes(typeof v) ||
  (Array.isArray(v) && v.every((item) => typeof item === "string"));

/** ClickHouse reads a parameter as a field of a TSV file: a string is escaped, an array quotes its own. */
const parameter = (value: Value): string => {
  if (typeof value === "string")
    return value.replace(
      /[\\\t\n\r]/g,
      (c) => ({ "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" })[c] ?? c,
    );
  return typeof value === "object" ? `[${value.map(quote).join(",")}]` : String(value);
};

const named = (params: Record<string, Value>): Record<string, string> =>
  Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, parameter(v)]));

/** ClickHouse over its HTTP interface. */
export class ClickHouse {
  private readonly options: ClickHouseOptions;

  constructor(options: ClickHouseOptions) {
    this.options = options;
  }

  private async call(params: Record<string, string>, body: string, timeout = 15_000): Promise<string> {
    const { url, user, password, database } = this.options;
    const search = new URLSearchParams({ ...(database ? { database } : {}), ...params });
    const res = await fetch(`${url}/?${search}`, {
      method: "POST",
      headers: { "X-ClickHouse-User": user, "X-ClickHouse-Key": password },
      body,
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text();
    if (!res.ok) throw new ClickHouseError(text.slice(0, 500));
    return text;
  }

  async run(sql: string, params: Record<string, Value> = {}): Promise<void> {
    await this.call(named(params), sql);
  }

  /** `params` fill the `{name:Type}` of the query: ClickHouse reads them as values, never as SQL. */
  async query<T>(sql: string, params: Record<string, Value> = {}): Promise<T[]> {
    const text = await this.call({ ...named(params), default_format: "JSON" }, sql);
    // A FORMAT written in the query wins over the default one.
    const { data } = (text.startsWith("{") ? JSON.parse(text) : {}) as { data?: T[] };
    if (!data) throw new ClickHouseError("the query must return rows, without a FORMAT of its own");
    return data;
  }

  /** `token`: a second insertion with the same one is ignored. Empty: every insertion counts. */
  async insert(table: string, rows: object[], token: string): Promise<void> {
    await this.call(
      {
        query: `INSERT INTO ${table} FORMAT JSONEachRow`,
        ...(token ? { insert_deduplication_token: token } : {}),
        date_time_input_format: "best_effort",
      },
      rows.map((row) => JSON.stringify(row)).join("\n"),
    );
  }

  async ping(): Promise<boolean> {
    try {
      await this.call({}, "SELECT 1", 2_000);
      return true;
    } catch {
      return false;
    }
  }
}

const quote = (text: string): string => `'${text.replace(/[\\']/g, "\\$&")}'`;

/** Applies the missing migrations, in order. A migration is one statement. */
export async function migrate(
  options: ClickHouseOptions & { database: string },
  dir: string,
): Promise<string[]> {
  const { database } = options;
  await new ClickHouse({ ...options, database: undefined }).run(`CREATE DATABASE IF NOT EXISTS ${database}`);
  const db = new ClickHouse(options);
  await db.run(
    "CREATE TABLE IF NOT EXISTS migrations (name String, at DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY name",
  );
  const done = new Set((await db.query<{ name: string }>("SELECT name FROM migrations")).map((r) => r.name));
  const missing = (await readdir(dir)).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
  for (const name of missing) {
    await db.run(await readFile(`${dir}/${name}`, "utf8"));
    await db.run(`INSERT INTO migrations (name) VALUES (${quote(name)})`);
  }
  return missing;
}

/** The account of the dashboards: it reads the signals and one's own devices, within limits it cannot change. */
export async function createReader(
  options: ClickHouseOptions & { database: string },
  password: string,
): Promise<ClickHouseOptions> {
  const user = `${options.database}_reader`;
  const db = new ClickHouse(options);
  // Never replaced: for a moment it would have no right, and a Vigie already running on this database would fail.
  await db.run(`CREATE USER IF NOT EXISTS ${user} IDENTIFIED WITH sha256_password BY ${quote(password)}`);
  await db.run(
    `ALTER USER ${user} IDENTIFIED WITH sha256_password BY ${quote(password)}
     SETTINGS readonly = 1, max_execution_time = 10, max_memory_usage = 500000000, max_result_rows = 10000,
       result_overflow_mode = 'throw', output_format_json_quote_64bit_integers = 0,
       output_format_json_quote_denormals = 0, default_format = 'JSON'`,
  );
  // In one statement: a second one would replace the rights the first gives.
  await db.run(
    `GRANT SELECT ON ${options.database}.signals, SELECT ON ${options.database}.own_devices
     TO ${user} WITH REPLACE OPTION`,
  );
  return { ...options, user, password };
}
