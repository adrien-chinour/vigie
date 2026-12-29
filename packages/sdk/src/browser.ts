import type { Catalog, Options, Reporter } from "./core.ts";
import { clean, Core, randomId, reporter } from "./core.ts";
import { watchVitals } from "./vitals.ts";

export { defineCatalog } from "./core.ts";
export type { Catalog, Extra, Reporter } from "./core.ts";

/** Longest life of a device id, never extended by a visit (CNIL recommendation). */
const DEVICE_LIFE = 390 * 86_400_000;

export interface BrowserOptions<C extends Catalog = Catalog> extends Options<C> {
  /** Names the stored device id. */
  project: string;
  /** The id the application already keeps for this browser, instead of one of ours. */
  device?: () => string | undefined;
  /** False: no id is kept from one visit to the next. */
  persist?: boolean;
  /** Opaque id that links the devices of one user. Never an e-mail nor a name. */
  subject?: () => string | undefined;
  /** Turns an address into its route (`/repo/:id`). Without it, page views are not collected. */
  route?: (url: URL) => string;
  /** Collected without any call. All true by default. */
  auto?: { session?: boolean; errors?: boolean; vitals?: boolean };
}

export interface BrowserVigie<C extends Catalog> extends Reporter<C> {
  /**
   * To add to the calls to the project's own server, which attaches its signals to the visit. Empty when the user
   * refused: read it at every call.
   */
  headers: () => Record<string, string>;
  /** `closing`: the page is going away, and the request must survive it. */
  flush: (closing?: boolean) => Promise<void>;
}

/** The device id, created at the first batch: a user who refused leaves no trace. */
export function deviceId(
  storage: Pick<Storage, "getItem" | "setItem">,
  key: string,
  now: number,
): string | undefined {
  try {
    const [id, since] = (storage.getItem(key) ?? "").split(".");
    const age = now - Number(since);
    if (id && age >= 0 && age < DEVICE_LIFE) return id;
    const fresh = randomId();
    storage.setItem(key, `${fresh}.${now}`);
    return fresh;
  } catch {
    // Storage refused by the browser: this visit counts alone.
    return undefined;
  }
}

/** Families only: the full User-Agent would help recognise a visitor. */
export function agentOf(ua: string): { browser: string; os: string } {
  const first = (list: [RegExp, string][]): string => list.find(([re]) => re.test(ua))?.[1] ?? "other";
  return {
    browser: first([
      [/Edg\//, "edge"],
      [/OPR\//, "opera"],
      [/Firefox\/|FxiOS/, "firefox"],
      [/Chrome\/|CriOS/, "chrome"],
      [/Safari\//, "safari"],
    ]),
    os: first([
      [/Android/, "android"],
      [/iPhone|iPad/, "ios"],
      [/Windows/, "windows"],
      [/Mac OS X/, "macos"],
      [/Linux|CrOS/, "linux"],
    ]),
  };
}

/** The host alone of the page before, when it is another site: its address may say who the visitor is. */
function originOf(): { referrer?: string } {
  try {
    const { hostname } = new URL(document.referrer);
    // Never an IP address, not even that of a site.
    if (hostname && hostname !== location.hostname && !/^\[|^[\d.]+$/.test(hostname))
      return { referrer: hostname };
  } catch {
    // None, or not an address.
  }
  return {};
}

function watchPages(core: Core, route: (url: URL) => string): void {
  let last = "";
  const view = (): void => {
    try {
      const path = route(new URL(location.href));
      if (path === last) return;
      last = path;
      core.add("event", "page_view", { data: clean({ path }) ?? {} });
    } catch {
      // The application's own function failed: no page view.
    }
  };
  const push = history.pushState.bind(history);
  history.pushState = (...args) => {
    push(...args);
    view();
  };
  addEventListener("popstate", view);
  view();
}

export function createVigie<const C extends Catalog = Catalog>(options: BrowserOptions<C>): BrowserVigie<C> {
  const session = randomId();
  const { endpoint = "", project, persist = true, subject, route } = options;
  const auto = { session: true, errors: true, vitals: true, ...options.auto };
  const core = new Core(options, {
    source: "browser",
    now: Date.now,
    id: randomId,
    later: (job, ms) => void setTimeout(job, ms),
    errorWindow: null,
    identity() {
      let device: string | undefined;
      let user: string | undefined;
      try {
        if (options.device) device = options.device();
        else device = persist ? deviceId(localStorage, `vigie.${project}`, Date.now()) : undefined;
      } catch {
        // Reading `localStorage` itself can throw, and so can the application's own function.
      }
      try {
        user = subject?.();
      } catch {
        // The application's own function failed.
      }
      return {
        session,
        ...(device && typeof device === "string" ? { device } : {}),
        ...(user && typeof user === "string" ? { subject: user } : {}),
      };
    },
    async send(body, closing) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: closing,
        signal: AbortSignal.timeout(10_000),
      });
      return { ok: res.ok, status: res.status };
    },
  });
  const vigie = reporter<C>(core);

  const start = Date.now();
  if (auto.session)
    core.add("event", "session_start", {
      data: {
        ...agentOf(navigator.userAgent),
        touch: matchMedia("(pointer: coarse)").matches,
        w: innerWidth,
        h: innerHeight,
        dpr: devicePixelRatio,
        lang: navigator.language,
        ...originOf(),
      },
    });
  if (auto.errors) {
    addEventListener("error", (e) => {
      // A resource that fails to load has no `error`, and a script of another site says nothing useful.
      if (e.error) vigie.error(e.error, { caught: false });
    });
    addEventListener("unhandledrejection", (e) => vigie.error(e.reason, { caught: false }));
  }
  if (route) watchPages(core, route);
  const vitals = auto.vitals ? watchVitals((name, value) => vigie.metric(name, value)) : undefined;

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    vitals?.();
    void core.flush(true);
  });
  addEventListener("pagehide", () => {
    vitals?.();
    if (auto.session)
      core.add("event", "session_end", { data: { secs: Math.round((Date.now() - start) / 1000) } });
    void core.flush(true);
  });
  return {
    ...vigie,
    headers: (): Record<string, string> => (core.enabled ? { "X-Vigie-Session": session } : {}),
    flush: (closing) => core.flush(closing),
  };
}
