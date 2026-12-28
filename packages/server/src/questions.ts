/** What both the pages and the command ask: a figure is the same wherever it is read. */
import type { Kind, Level, Source } from "@adrien-chinour/vigie/protocol";
import { LEVELS } from "@adrien-chinour/vigie/protocol";
import type { Sql } from "./client/sql.ts";
import { bucket, filters, history, period, sql } from "./client/sql.ts";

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

export type Vital = "web_vital_lcp" | "web_vital_inp" | "web_vital_cls";
/** At the 75th percentile, good up to the first number, poor past the second. LCP and INP in ms. */
export const VITALS: Record<Vital, { label: string; good: number; poor: number }> = {
  web_vital_lcp: { label: "LCP", good: 2500, poor: 4000 },
  web_vital_inp: { label: "INP", good: 200, poor: 500 },
  web_vital_cls: { label: "CLS", good: 0.1, poor: 0.25 },
};
export const VITAL_NAMES = Object.keys(VITALS) as Vital[];
/** Under this many measures a percentile says little: it is shown, never judged. */
export const FEW = 20;
/** Days a duration is kept, see the migrations: measures live longer. */
export const SPAN_DAYS = 30;

export interface VitalRow {
  p75: number;
  count: number;
  name: Vital;
}
export type Verdict = "good" | "improve" | "poor" | "few";
export function verdictOf({ name, p75, count }: VitalRow): Verdict {
  const { good, poor } = VITALS[name];
  if (count < FEW) return "few";
  if (p75 <= good) return "good";
  return p75 <= poor ? "improve" : "poor";
}

/** Web Vitals that were measured, in the order of `VITALS`. */
export const webVitals = (names: readonly Vital[] = VITAL_NAMES): Sql<VitalRow> => sql`
  SELECT quantile(0.75)(value) AS p75, count() AS count, name
  FROM signals WHERE kind = 'metric' AND name IN ${names} AND ${filters}
  GROUP BY name ORDER BY indexOf(${VITAL_NAMES}, name)`;

export interface Operation {
  name: string;
  count: number;
  p50: number;
  p95: number;
  max: number;
}
/** What the servers spend their time on, the most in total first. Durations in ms. */
export const operations: Sql<Operation> = sql`
  SELECT name, count() AS count, quantile(0.5)(value) AS p50, quantile(0.95)(value) AS p95, max(value) AS max
  FROM signals WHERE kind = 'span' AND ${filters}
  GROUP BY name ORDER BY sum(value) DESC, name LIMIT 50`;

export interface Execution {
  t: number;
  value: number;
  release: string;
  session: string;
}
export const slowest = (operation: string): Sql<Execution> => sql`
  SELECT toUnixTimestamp64Milli(time) AS t, value, release, session
  FROM signals WHERE kind = 'span' AND name = ${operation} AND ${filters}
  ORDER BY value DESC, received_at DESC, seq DESC LIMIT 20`;

export interface Measure {
  name: string;
  count: number;
  p50: number;
  p5: number;
  p95: number;
}
/** What the project measures itself: nobody here knows whether high is good. */
export const otherMeasures: Sql<Measure> = sql`
  SELECT name, count() AS count, quantile(0.5)(value) AS p50, quantile(0.05)(value) AS p5, quantile(0.95)(value) AS p95
  FROM signals WHERE kind = 'metric' AND name NOT IN ${VITAL_NAMES} AND ${filters}
  GROUP BY name ORDER BY count DESC, name LIMIT 100`;

/** A percentile is null when the release sent no such measure. */
export interface ReleaseTimes {
  release: string;
  latest: number;
  lcp: number | null;
  lcps: number;
  inp: number | null;
  inps: number;
  cls: number | null;
  clss: number;
  server: number | null;
  spans: number;
}
const vitalOf = (name: Vital): Sql<never> => sql<never>`kind = 'metric' AND name = ${name}`;
/** Releases that sent measures, latest first, whichever is chosen in the header. */
export const releaseTimes: Sql<ReleaseTimes> = sql`
  SELECT release, toUnixTimestamp64Milli(max(received_at)) AS latest,
    quantileIf(0.75)(value, ${vitalOf("web_vital_lcp")}) AS lcp, countIf(${vitalOf("web_vital_lcp")}) AS lcps,
    quantileIf(0.75)(value, ${vitalOf("web_vital_inp")}) AS inp, countIf(${vitalOf("web_vital_inp")}) AS inps,
    quantileIf(0.75)(value, ${vitalOf("web_vital_cls")}) AS cls, countIf(${vitalOf("web_vital_cls")}) AS clss,
    quantileIf(0.95)(value, kind = 'span') AS server, countIf(kind = 'span') AS spans
  FROM signals
  WHERE (kind = 'span' OR (kind = 'metric' AND name IN ${VITAL_NAMES})) AND ${history} AND ${period}
  GROUP BY release ORDER BY latest DESC, release DESC LIMIT 10`;

export const visitors: Sql<{ visitors: number }> = sql`
  SELECT uniqExactIf(device, device != '') AS visitors FROM signals WHERE ${filters}`;

/** A server knows the visit, not the device: a visit is gathered before it is said to have none. */
export const visits: Sql<{ visits: number; anonymous: number }> = sql`
  SELECT count() AS visits, countIf(known = '') AS anonymous
  FROM (SELECT session, max(device) AS known FROM signals WHERE session != '' AND ${filters} GROUP BY session)`;

const views = sql<never>`FROM signals WHERE kind = 'event' AND name = 'page_view' AND ${filters}`;
export const pageViews: Sql<{ views: number }> = sql`SELECT count() AS views ${views}`;

/**
 * Median, in ms, of the visits whose end is known. A page hidden then shown again ends several times: the last counts.
 * Anybody may write something else than a number there.
 */
export const visitDuration: Sql<{ median: number | null }> = sql`
  SELECT quantile(0.5)(secs) * 1000 AS median
  FROM (
    SELECT session, max(toFloat64OrNull(data.secs::String)) AS secs
    FROM signals WHERE kind = 'event' AND name = 'session_end' AND session != '' AND ${filters}
    GROUP BY session)
  WHERE secs >= 0`;

/** Part of the visitors who came on two days or more, in UTC like the slices of the period. */
export const returning: Sql<{ share: number | null }> = sql`
  SELECT countIf(days > 1) / count() AS share
  FROM (SELECT device, uniqExact(toDate(time)) AS days FROM signals WHERE device != '' AND ${filters} GROUP BY device)`;

export const audienceOverTime: Sql<{ t: number; visitors: number; visits: number }> = sql`
  SELECT ${bucket} AS t, uniqExactIf(device, device != '') AS visitors, uniqExactIf(session, session != '') AS visits
  FROM signals WHERE ${filters} GROUP BY t ORDER BY t`;

export interface PageVisits {
  path: string;
  visits: number;
}
export const topPages: Sql<PageVisits> = sql`
  SELECT data.path::String AS path, uniqExact(session) AS visits
  ${views} AND session != '' AND path != ''
  GROUP BY path ORDER BY visits DESC, path LIMIT 20`;
const edgePages = (pick: Sql<never>): Sql<PageVisits> => sql`
  SELECT edge AS path, count() AS visits
  FROM (
    SELECT session, ${pick}(data.path::String, (time, received_at, seq)) AS edge
    ${views} AND session != '' AND data.path::String != '' GROUP BY session)
  GROUP BY path ORDER BY visits DESC, path LIMIT 20`;
/** First page of each visit. */
export const entryPages: Sql<PageVisits> = edgePages(sql<never>`argMin`);
/** Last page of each visit. */
export const exitPages: Sql<PageVisits> = edgePages(sql<never>`argMax`);

const TRAITS = {
  referrer: sql<never>`data.referrer::String`,
  browser: sql<never>`data.browser::String`,
  os: sql<never>`data.os::String`,
  lang: sql<never>`data.lang::String`,
  // Anybody may write something else than a boolean there.
  touch: sql<never>`if(data.touch::String IN ('true', 'false'), data.touch::String, '')`,
};
/** Visits by what `session_start` says of them, empty when it says nothing or did not come. */
export const visitsBy = (trait: keyof typeof TRAITS): Sql<{ value: string; visits: number }> => sql`
  SELECT said AS value, count() AS visits
  FROM (
    SELECT session, anyIf(${TRAITS[trait]}, kind = 'event' AND name = 'session_start') AS said
    FROM signals WHERE session != '' AND ${filters} GROUP BY session)
  GROUP BY value ORDER BY visits DESC, value LIMIT 20`;
