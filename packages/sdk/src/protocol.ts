/** What travels between the SDK and the collector. Shared by both: a change must accept the SDKs already deployed. */

export type Value = string | number | boolean;
export type Data = Record<string, Value>;

export const KINDS = ["event", "log", "error", "metric", "span"] as const;
export type Kind = (typeof KINDS)[number];
export const LEVELS = ["debug", "info", "warn", "error"] as const;
export type Level = (typeof LEVELS)[number];
export const SOURCES = ["browser", "server"] as const;
export type Source = (typeof SOURCES)[number];

/** Bounds of a batch: what goes past them is cut or dropped, never stored. */
export const LIMITS = {
  signals: 200,
  bytes: 256 * 1024,
  keys: 24,
  name: 120,
  text: 160,
  message: 500,
  stack: 8 * 1024,
} as const;

/** Cuts a text without leaving half of an emoji: the database refuses such a half, and the whole batch with it. */
export const cut = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");
/** The same, for what comes from outside: the SDKs already published may have cut an emoji. */
const received = (text: string, max: number): string => cut(text, max).toWellFormed();

export interface Signal {
  /** Client time, ms since epoch. */
  t: number;
  kind: Kind;
  name: string;
  level?: Level;
  /** The measure of a metric, the duration in ms of a span. */
  value?: number;
  message?: string;
  stack?: string;
  /** Set by a server, whose batch mixes the requests of several visitors. */
  session?: string;
  trace?: string;
  data?: Data;
}

/** The project and the environment are not in the batch: the write key gives them. */
export interface Batch {
  /** Stays the same when the batch is sent again: the database drops the copy. */
  id: string;
  /** Client time of the sending, to correct a wrong clock. */
  sentAt: number;
  source: Source;
  release: string;
  /** Random id kept by the browser. */
  device?: string;
  /** Random id of the page load. */
  session?: string;
  /** Opaque id that links the devices of one user. */
  subject?: string;
  signals: Signal[];
}

export class InvalidBatch extends Error {}

export const ID = /^[A-Za-z0-9_-]{6,64}$/;
export const RELEASE = /^[0-9A-Za-z.+_-]{1,40}$/;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for
const CONTROL = /[\u0000-\u001f\u007f]/;

const isId = (x: unknown): x is string => typeof x === "string" && ID.test(x);
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const oneOf = <T extends string>(all: readonly T[], x: unknown): T | undefined => all.find((v) => v === x);

function parseData(x: unknown): Data | undefined {
  if (!isRecord(x)) return undefined;
  const out: Data = {};
  let count = 0;
  for (const [key, v] of Object.entries(x)) {
    if (!KEY.test(key)) continue;
    if (typeof v === "string") out[key] = received(v, LIMITS.text);
    else if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[key] = v;
    else continue;
    if (++count === LIMITS.keys) break;
  }
  return count ? out : undefined;
}

function parseSignal(x: unknown): Signal | null {
  if (!isRecord(x)) return null;
  const kind = oneOf(KINDS, x.kind);
  if (!kind || typeof x.t !== "number" || !Number.isFinite(x.t)) return null;
  if (typeof x.name !== "string" || !x.name || x.name.length > LIMITS.name || CONTROL.test(x.name))
    return null;
  const value = typeof x.value === "number" && Number.isFinite(x.value) ? x.value : undefined;
  if (value === undefined && (kind === "metric" || kind === "span")) return null;

  const signal: Signal = { t: Math.round(x.t), kind, name: x.name.toWellFormed() };
  const level = oneOf(LEVELS, x.level);
  const data = parseData(x.data);
  if (level) signal.level = level;
  if (value !== undefined) signal.value = value;
  if (typeof x.message === "string") signal.message = received(x.message, LIMITS.message);
  if (typeof x.stack === "string") signal.stack = received(x.stack, LIMITS.stack);
  if (isId(x.session)) signal.session = x.session;
  if (isId(x.trace)) signal.trace = x.trace;
  if (data) signal.data = data;
  return signal;
}

/**
 * Checks a batch. A malformed envelope is refused; a malformed signal is dropped, so that an older or newer client
 * never loses the rest of its batch.
 */
export function parseBatch(x: unknown): Batch {
  if (!isRecord(x)) throw new InvalidBatch("not an object");
  const source = oneOf(SOURCES, x.source);
  if (!isId(x.id)) throw new InvalidBatch("id");
  if (!source) throw new InvalidBatch("source");
  if (typeof x.sentAt !== "number" || !Number.isFinite(x.sentAt)) throw new InvalidBatch("sentAt");
  if (typeof x.release !== "string" || !RELEASE.test(x.release)) throw new InvalidBatch("release");
  if (!Array.isArray(x.signals) || x.signals.length > LIMITS.signals) throw new InvalidBatch("signals");
  const batch: Batch = {
    id: x.id,
    sentAt: x.sentAt,
    source,
    release: x.release,
    signals: x.signals.map(parseSignal).filter((s) => s !== null),
  };
  for (const key of ["device", "session", "subject"] as const) {
    const id = x[key];
    if (id === undefined) continue;
    if (!isId(id)) throw new InvalidBatch(key);
    batch[key] = id;
  }
  return batch;
}
