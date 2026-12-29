import type { Catalog, Extra, Options, Reporter } from "./core.ts";
import { clean, Core, randomId, reporter, safe } from "./core.ts";
import { cut, LIMITS } from "./protocol.ts";

export { defineCatalog } from "./core.ts";
export type { Catalog, Extra, Reporter } from "./core.ts";

const SESSION_HEADER = "x-vigie-session";
const ID = /^[A-Za-z0-9_-]{6,64}$/;
const TIMEOUT = 2_000;
/** Source maps weigh megabytes, and nobody waits for them. */
const MAPS_TIMEOUT = 60_000;
/** Batches a client may relay per window. */
const RELAY_LIMIT = 120;
const RELAY_WINDOW = 600_000;

type Headers_ = Pick<Headers, "get"> | Record<string, string | string[] | undefined>;

export interface NodeOptions<C extends Catalog = Catalog> extends Options<C> {
  /** Write key of the project. Without it, every method does nothing. */
  key?: string | undefined;
  /** Replaced by the tests. */
  fetch?: typeof fetch;
  now?: () => number;
}

export interface ServerReporter<C extends Catalog> extends Reporter<C> {
  /** Times `job` and reports it, failed or not. Its error is reported by whoever catches it. */
  span<T>(name: string, job: () => T | Promise<T>, data?: Extra): Promise<T>;
  /** Reports a duration already measured, in ms. */
  timing(name: string, ms: number, data?: Extra): void;
}

export interface NodeVigie<C extends Catalog> extends ServerReporter<C> {
  /** Signals of one request, attached to the visitor's session when the browser gave it. */
  request(headers: Headers_): ServerReporter<C>;
  /**
   * Passes a browser's batch to Vigie. Returns the status to answer. `client` (an address) only limits the rate: it
   * is neither stored nor sent.
   */
  relay(body: string, client: string): Promise<number>;
  /**
   * Gives Vigie the source maps that `sourceMaps` of `@adrien-chinour/vigie/vite` put in `dir`: the stacks of the
   * browsers then show the lines of the sources. To call when the server starts. Returns how many were sent.
   */
  sourceMaps(dir: string): Promise<number>;
  /** Sends what waits: before a process stops, or at the end of a Lambda invocation. */
  flush(): Promise<void>;
}

function header(headers: Headers_, name: string): string | undefined {
  try {
    const value =
      typeof headers.get === "function" ? headers.get(name) : (headers as Record<string, unknown>)[name];
    return typeof value === "string" && ID.test(value) ? value : undefined;
  } catch {
    // No headers, or not readable: a request without a session.
    return undefined;
  }
}

export function createVigie<const C extends Catalog = Catalog>(options: NodeOptions<C>): NodeVigie<C> {
  const { key, now = Date.now } = options;
  const call = options.fetch ?? fetch;
  const url = key && options.endpoint ? `${options.endpoint.replace(/\/$/, "")}/ingest/v1` : undefined;

  const post = async (body: string): Promise<{ ok: boolean; status: number }> => {
    const res = await call(url!, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    await res.body?.cancel();
    return { ok: res.ok, status: res.status };
  };
  const core = new Core(
    { ...options, endpoint: url },
    {
      source: "server",
      now,
      id: randomId,
      send: post,
      identity: () => ({}),
      later: (job, ms) => void setTimeout(job, ms).unref(),
      errorWindow: 60_000,
    },
  );

  const serverReporter = (scope: { session?: string; trace?: string } = {}): ServerReporter<C> => {
    const timing = (name: string, ms: number, extra?: Extra): void =>
      safe(() => {
        const data = clean(extra) ?? {};
        core.add("span", cut(name, LIMITS.name), { value: Math.round(ms * 10) / 10, data, ...scope });
      });
    return {
      ...reporter<C>(core, scope),
      timing,
      async span<T>(name: string, job: () => T | Promise<T>, data?: Extra) {
        // Nothing to time. An error of the job is the application's, this one would be ours.
        if (typeof job !== "function") return undefined as T;
        const start = performance.now();
        let ok = false;
        try {
          const result = await job();
          ok = true;
          return result;
        } finally {
          safe(() => timing(name, performance.now() - start, { ...data, ok }));
        }
      },
    };
  };

  let window = { since: 0, counts: new Map<string, number>() };
  const limited = (client: string): boolean => {
    if (now() - window.since > RELAY_WINDOW) window = { since: now(), counts: new Map() };
    const count = (window.counts.get(client) ?? 0) + 1;
    window.counts.set(client, count);
    return count > RELAY_LIMIT;
  };

  return {
    ...serverReporter(),
    request(headers) {
      const session = header(headers, SESSION_HEADER);
      return serverReporter({ trace: randomId(), ...(session ? { session } : {}) });
    },
    async relay(body, client) {
      // Not configured: the browser must drop its batch, not keep it for later.
      if (!url) return 204;
      if (limited(client)) return 429;
      if (typeof body !== "string") return 400;
      if (Buffer.byteLength(body) > LIMITS.bytes) return 413;
      let batch: unknown;
      try {
        batch = JSON.parse(body);
      } catch {
        return 400;
      }
      if (typeof batch !== "object" || batch === null || Array.isArray(batch)) return 400;
      try {
        // A browser cannot pass for the server.
        const { ok, status } = await post(JSON.stringify({ ...batch, source: "browser" }));
        return ok ? 202 : status === 400 || status === 413 ? status : 503;
      } catch {
        return 503;
      }
    },
    async sourceMaps(dir) {
      if (!url) return 0;
      let sent = 0;
      try {
        // Read here only: a function without a disk imports this file too.
        const [{ readdir, readFile }, { gzipSync }] = await Promise.all([
          import("node:fs/promises"),
          import("node:zlib"),
        ]);
        for (const name of (await readdir(dir)).filter((f) => f.endsWith(".js.map"))) {
          const search = new URLSearchParams({ release: options.release, file: name.slice(0, -4) });
          const res = await call(`${url}/maps?${search}`, {
            method: "POST",
            headers: { "Content-Type": "application/gzip", Authorization: `Bearer ${key}` },
            body: new Uint8Array(gzipSync(await readFile(`${dir}/${name}`))),
            signal: AbortSignal.timeout(MAPS_TIMEOUT),
          });
          await res.body?.cancel();
          if (res.ok) sent++;
        }
      } catch {
        // The stacks stay those of the build: never the application's problem.
      }
      return sent;
    },
    flush: () => core.flush(),
  };
}
