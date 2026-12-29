import type { Batch, Data, Kind, Level, Signal, Source, Value } from "./protocol.ts";
import { cut, LIMITS } from "./protocol.ts";

type FieldType = "string" | "number" | "boolean" | "string?" | "number?" | "boolean?";
type TypeOf<F> = F extends `string${string}` ? string : F extends `number${string}` ? number : boolean;
type Fields = Record<string, FieldType>;

/** What a project sends, described: types the calls, and tells an agent what each event means. */
export type Catalog = Record<string, { description: string; data?: Fields }>;
type DataOf<F> = { [K in keyof F as F[K] extends `${string}?` ? never : K]: TypeOf<F[K]> } & {
  [K in keyof F as F[K] extends `${string}?` ? K : never]?: TypeOf<F[K]>;
};
type EventArgs<E> = E extends { data: infer F } ? [data: DataOf<F>] : [];

export const defineCatalog = <const C extends Catalog>(catalog: C): C => catalog;

/** What an application may attach to a signal: `undefined` fields are left out. */
export type Extra = Record<string, Value | undefined>;

export interface Reporter<C extends Catalog> {
  /** Without a catalog, any name and any data. */
  event<K extends keyof C & string>(
    name: K,
    ...args: string extends keyof C ? [data?: Extra] : EventArgs<C[K]>
  ): void;
  error(error: unknown, data?: Extra): void;
  metric(name: string, value: number, data?: Extra): void;
  log: Record<Level, (name: string, data?: Extra & { message?: string }) => void>;
}

export interface Options<C extends Catalog = Catalog> {
  /** Version of the application. */
  release: string;
  /** Where batches go. Without it, every method does nothing. */
  endpoint?: string | undefined;
  catalog?: C;
  /** The user's choice: when false, nothing is recorded nor sent. */
  enabled?: () => boolean;
}

/** What the platform (browser or Node) provides. */
export interface Platform {
  source: Source;
  now: () => number;
  id: () => string;
  /** `closing`: the request must survive the page. */
  send: (body: string, closing: boolean) => Promise<{ ok: boolean; status: number }>;
  /** Read when a batch is built, only while enabled. */
  identity: () => Pick<Batch, "device" | "session" | "subject">;
  /** Runs `job` later; must not keep a process alive. */
  later: (job: () => void, ms: number) => void;
  /** How many errors are kept per window of this length; null: one window for the whole life of the page. */
  errorWindow: number | null;
}

/** Signals per batch, under the collector's limit. */
export const BATCH = 150;
/** Bytes that may leave with a page that closes, all requests together: browsers refuse what goes past 64 KB. */
const CLOSING_BYTES = 60_000;
/** More, for a small batch only: the end of the session may come just after a page hidden with a long queue. */
const LAST_BYTES = 2_000;
/** Bytes per batch, its envelope aside: two full ones leave with the page. */
const BATCH_BYTES = 28_000;
/** Signals kept while nothing answers; the oldest go first. */
export const MAX_QUEUE = 600;
export const FLUSH_EVERY = 30_000;
export const ERROR_DELAY = 1_000;
const SAME_ERROR = 5;
const ALL_ERRORS = 50;

const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/** Keeps what the collector does: a value that JSON refuses (`BigInt`, a loop) would block the whole queue. */
export function clean(extra: Extra | undefined): Data | undefined {
  if (!extra) return undefined;
  const data: Data = {};
  for (const [key, value] of Object.entries(extra)) {
    if (typeof value === "string") data[key] = cut(value, LIMITS.text);
    else if (typeof value === "number" || typeof value === "boolean") data[key] = value;
  }
  return data;
}

/** Name, message and stack of whatever was thrown. */
export function describe(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error)
    return {
      name: cut(String(error.name || "Error"), LIMITS.name),
      message: cut(String(error.message), LIMITS.message),
      ...(error.stack ? { stack: cut(String(error.stack), LIMITS.stack) } : {}),
    };
  let message: string;
  try {
    message = typeof error === "string" ? error : (JSON.stringify(error) ?? String(error));
  } catch {
    message = Object.prototype.toString.call(error);
  }
  return { name: "NonError", message: cut(message, LIMITS.message) };
}

/** Queue of signals, sent in batches. Nothing here throws into the application. */
export class Core {
  private queue: Signal[] = [];
  /** Batches already built: sent again as they are, so that the database recognises a copy. */
  private batches: Batch[] = [];
  /** The last sending asked for, while it runs. False once settled: the server does not answer. */
  private sending: Promise<boolean> | undefined;
  /** Bytes on their way with a page that closes. */
  private leaving = 0;
  private soon = false;
  private errors = { since: 0, all: 0, same: new Map<string, number>() };
  private readonly options: Options;
  private readonly platform: Platform;

  constructor(options: Options, platform: Platform) {
    this.options = options;
    this.platform = platform;
    if (options.endpoint) this.tick();
  }

  private tick(): void {
    this.platform.later(() => {
      void this.flush();
      this.tick();
    }, FLUSH_EVERY);
  }

  get pending(): number {
    return this.queue.length + this.batches.reduce((n, b) => n + b.signals.length, 0);
  }

  get enabled(): boolean {
    if (!this.options.endpoint) return false;
    try {
      return this.options.enabled?.() ?? true;
    } catch {
      return false;
    }
  }

  add(kind: Kind, name: string, rest: Partial<Signal> = {}): void {
    if (!this.enabled) return this.clear();
    this.queue.push({ t: this.platform.now(), kind, name, ...rest });
    this.trim();
  }

  addError(error: unknown, extra?: Extra, scope: Partial<Signal> = {}): void {
    if (!this.enabled) return this.clear();
    const { name, message, stack } = describe(error);
    if (!this.allow(`${name}: ${message}`)) return;
    const data = clean(extra);
    this.add("error", name, {
      level: "error",
      message,
      ...(stack ? { stack } : {}),
      ...(data ? { data } : {}),
      ...scope,
    });
    if (this.soon) return;
    this.soon = true;
    this.platform.later(() => {
      this.soon = false;
      void this.flush();
    }, ERROR_DELAY);
  }

  /** An error thrown at every frame must neither fill the queue nor the database. */
  private allow(key: string): boolean {
    const { errorWindow, now } = this.platform;
    if (errorWindow !== null && now() - this.errors.since > errorWindow)
      this.errors = { since: now(), all: 0, same: new Map() };
    const same = this.errors.same.get(key) ?? 0;
    if (same >= SAME_ERROR || this.errors.all >= ALL_ERRORS) return false;
    this.errors.same.set(key, same + 1);
    this.errors.all++;
    return true;
  }

  private trim(): void {
    while (this.pending > MAX_QUEUE && this.batches.length && !this.sending) this.batches.shift();
    const extra = this.pending - MAX_QUEUE;
    if (extra > 0) this.queue.splice(0, extra);
  }

  /** Statistics switched off: what waits is dropped. */
  clear(): void {
    this.queue = [];
    this.batches = [];
  }

  private build(): void {
    while (this.queue.length) {
      let bytes = 0;
      let count = 0;
      for (const signal of this.queue) {
        bytes += bytesOf(JSON.stringify(signal)) + 1;
        if (count === BATCH || (count > 0 && bytes > BATCH_BYTES)) break;
        count++;
      }
      this.batches.push({
        id: this.platform.id(),
        sentAt: 0,
        source: this.platform.source,
        release: this.options.release,
        ...this.platform.identity(),
        signals: this.queue.splice(0, count),
      });
    }
  }

  /** True when the batch is settled: stored, or refused for good. */
  private async deliver(batch: Batch, closing: boolean): Promise<boolean> {
    let size = 0;
    try {
      const body = JSON.stringify({ ...batch, sentAt: this.platform.now() });
      if (closing) {
        const bytes = bytesOf(body);
        // Past the limit the browser would refuse it: it waits, in case the page comes back.
        if (this.leaving + bytes > CLOSING_BYTES + (bytes < LAST_BYTES ? LAST_BYTES : 0)) return false;
        this.leaving += size = bytes;
      }
      const { ok, status } = await this.platform.send(body, closing);
      if (!ok && status !== 400 && status !== 413) return false;
    } catch {
      return false;
    } finally {
      this.leaving -= size;
    }
    this.batches = this.batches.filter((b) => b !== batch);
    return true;
  }

  /** Sends what waits, one batch after the other. False at the first failure, where it stops. */
  private async drain(): Promise<boolean> {
    try {
      let ok = true;
      if (this.enabled) this.build();
      for (const batch of this.batches) {
        // The user may refuse while a batch travels: those that follow must not leave.
        if (!ok || !this.enabled) break;
        if (this.batches.includes(batch)) ok = await this.deliver(batch, false);
      }
      if (!this.enabled) this.clear();
      return ok;
    } catch {
      return false;
    }
  }

  /**
   * Resolves once what waited is sent, or could not be. A call made during another takes its turn after it, and gives
   * up with it: when the server is down, nobody waits for more than one request. `closing`: the page is going away,
   * so every request leaves at once, the newest signals first, as far as the browser allows; one already on its way
   * leaves again, and the database drops the copy.
   */
  async flush(closing = false): Promise<void> {
    try {
      if (!this.enabled) return this.clear();
      if (closing) {
        this.build();
        await Promise.all([...this.batches].reverse().map((b) => this.deliver(b, true)));
        return;
      }
      const turn = this.sending?.then((ok) => ok && this.drain()) ?? this.drain();
      this.sending = turn;
      await turn;
      if (this.sending === turn) this.sending = undefined;
    } catch {
      // Never the application's problem.
    }
  }
}

/** Runs what an application asked. A failure here is never its problem. */
export function safe(job: () => void): void {
  try {
    job();
  } catch {
    // Said nowhere: the SDK does not report itself.
  }
}

/** The calls an application makes. `scope` is set on every signal: the session and trace of a request. */
export function reporter<C extends Catalog>(core: Core, scope: Partial<Signal> = {}): Reporter<C> {
  const add = (kind: Kind, name: string, extra: Extra | undefined, rest: Partial<Signal> = {}): void =>
    safe(() => {
      const data = clean(extra);
      core.add(kind, cut(name, LIMITS.name), { ...(data ? { data } : {}), ...rest, ...scope });
    });
  const log =
    (level: Level) =>
    (name: string, extra?: Extra & { message?: string }): void =>
      safe(() => {
        const { message, ...data } = extra ?? {};
        add("log", name, data, {
          level,
          ...(message && typeof message === "string" ? { message: cut(message, LIMITS.message) } : {}),
        });
      });
  return {
    event: (name, ...args: [data?: Extra]) => add("event", name, args[0]),
    error: (error, extra) => safe(() => core.addError(error, extra, scope)),
    metric: (name, value, extra) => {
      if (Number.isFinite(value)) add("metric", name, extra, { value });
    },
    log: { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") },
  };
}

/** Random id. `getRandomValues` also exists on plain http, unlike `randomUUID`. */
export function randomId(length = 16): string {
  const letters = "0123456789abcdefghijklmnopqrstuvwxyz";
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => letters[b % 36]).join("");
}
