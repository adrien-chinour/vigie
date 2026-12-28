/** What both the pages and the command ask: a figure is the same wherever it is read. */
import type { Kind, Level, Source } from "@adrien-chinour/vigie/protocol";
import { LEVELS } from "@adrien-chinour/vigie/protocol";
import type { Sql } from "./client/sql.ts";
import { filters, history, period, sql } from "./client/sql.ts";

export interface SignalRow {
  t: number;
  session: string;
  source: Source;
  kind: Kind;
  name: string;
  level: Level | "";
  value: number | null;
  message: string;
  stack: string;
  release: string;
  data: string;
}
/** Columns read by `Logs`. */
export const signalColumns: Sql<never> = sql<never>`toUnixTimestamp64Milli(time) AS t, session, source, kind, name, level, value, message, stack, release, toJSONString(data) AS data`;

const contains = (text: Sql<never>, search: string): Sql<never> =>
  search ? sql<never>`AND positionCaseInsensitiveUTF8(${text}, ${search}) > 0` : sql<never>``;

export interface ErrorGroup {
  fingerprint: string;
  error: string;
  /** The latest message: those of a group differ by a number or an address. */
  said: string;
  count: number;
  sessions: number;
  devices: number;
  releases: string[];
  latest: number;
  /** First time ever seen, whatever the period, and the release it came with. */
  born: number;
  born_in: string;
  is_new: boolean;
}
/** Errors that have the same cause, most frequent first. */
export const errorGroups = ({ search = "", fresh = false } = {}): Sql<ErrorGroup> => sql`
  SELECT fingerprint, error, said, count, sessions, devices, releases, latest,
    toUnixTimestamp64Milli(received_at) AS born, born_in, toBool(${period}) AS is_new
  FROM (
    SELECT fingerprint, any(name) AS error, argMax(message, received_at) AS said, count() AS count,
      uniqExactIf(session, session != '') AS sessions, uniqExactIf(device, device != '') AS devices,
      arraySort(groupUniqArray(release)) AS releases, toUnixTimestamp64Milli(max(received_at)) AS latest
    FROM signals WHERE kind = 'error' AND ${filters} ${contains(sql`concat(name, ' ', message, ' ', stack)`, search)}
    GROUP BY fingerprint) AS seen
  INNER JOIN (
    SELECT fingerprint, min(at) AS received_at, argMin(release, at) AS born_in
    FROM (SELECT fingerprint, received_at AS at, release FROM signals WHERE kind = 'error' AND ${history})
    GROUP BY fingerprint) AS ever USING fingerprint
  ${fresh ? sql`WHERE is_new` : sql``}
  ORDER BY count DESC, latest DESC
  LIMIT 200`;

export interface Occurrence {
  t: number;
  project: string;
  env: string;
  session: string;
  release: string;
  source: Source;
  message: string;
  stack: string;
  data: string;
}
export const occurrences = (fingerprint: string, limit: number): Sql<Occurrence> => sql`
  SELECT toUnixTimestamp64Milli(time) AS t, project, env, session, release, source, message, stack,
    toJSONString(data) AS data
  FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${filters}
  ORDER BY received_at DESC, seq DESC LIMIT ${limit}`;

/** Browsers of the sessions an error hit. */
export const browsersOf = (fingerprint: string): Sql<{ browser: string; sessions: number }> => sql`
  SELECT concat(data.browser::String, ', ', data.os::String) AS browser, uniqExact(session) AS sessions
  FROM signals
  WHERE kind = 'event' AND name = 'session_start' AND data.browser IS NOT NULL AND ${history} AND session IN (
    SELECT session FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${filters})
  GROUP BY browser ORDER BY sessions DESC LIMIT 12`;

/** Logs at least this serious, all of them without a level. */
export const logs = (level: string, search: string): Sql<never> => {
  const from = LEVELS.findIndex((l) => l === level);
  return sql<never>`
    FROM signals WHERE kind = 'log' AND ${filters}
      ${from > 0 ? sql`AND level IN ${LEVELS.slice(from)}` : sql``}
      ${contains(sql`concat(name, ' ', message, ' ', toJSONString(data))`, search)}`;
};
export const logLines = (level: string, search: string, limit: number): Sql<SignalRow> => sql`
  SELECT ${signalColumns} ${logs(level, search)} ORDER BY received_at DESC, seq DESC LIMIT ${limit}`;
