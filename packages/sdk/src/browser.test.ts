import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { agentOf, createVigie, deviceId } from "./browser.ts";
import type { Batch } from "./protocol.ts";
import { LEVELS } from "./protocol.ts";

const DAY = 86_400_000;

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

it("keeps the device id thirteen months, visits or not", () => {
  const storage = memory();
  const first = deviceId(storage, "k", 0);
  expect(deviceId(storage, "k", 300 * DAY)).toBe(first);
  expect(deviceId(storage, "k", 391 * DAY)).not.toBe(first);
});

it("goes without a device id when the storage is refused", () => {
  const refuse = () => {
    throw new Error("denied");
  };
  expect(deviceId({ getItem: refuse, setItem: refuse }, "k", 0)).toBeUndefined();
});

it("reads families only from the User-Agent", () => {
  const chrome = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Mobile Safari/604.1";
  expect(agentOf(chrome)).toEqual({ browser: "chrome", os: "linux" });
  expect(agentOf(`${chrome} Edg/140.0`)).toEqual({ browser: "edge", os: "linux" });
  expect(agentOf(iphone)).toEqual({ browser: "safari", os: "ios" });
  expect(agentOf("curl")).toEqual({ browser: "other", os: "other" });
});

let page: EventTarget;
let doc: EventTarget & { hidden: boolean };
let storage: ReturnType<typeof memory>;
const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const batches = () => post.mock.calls.map(([, init]) => JSON.parse(init.body as string) as Batch);

beforeEach(() => {
  vi.useFakeTimers();
  page = new EventTarget();
  doc = Object.assign(new EventTarget(), { hidden: false });
  storage = memory();
  post.mockReset().mockImplementation(() => Promise.resolve(new Response(null, { status: 202 })));
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("document", doc);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", { userAgent: "Firefox/140", language: "fr" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("innerWidth", 800);
  vi.stubGlobal("innerHeight", 600);
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("fetch", post);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const options = { project: "demo", release: "1.0.0", endpoint: "/api/vigie" };

it("collects the session and uncaught errors without any call", async () => {
  createVigie(options);
  page.dispatchEvent(Object.assign(new Event("error"), { error: new Error("boom") }));
  page.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: "refused" }));
  await vi.advanceTimersByTimeAsync(2000);
  const [batch] = batches();
  expect(batch?.device).toMatch(/^[a-z0-9]{16}$/);
  expect(batch?.signals.map((s) => [s.kind, s.name, s.message])).toEqual([
    ["event", "session_start", undefined],
    ["error", "Error", "boom"],
    ["error", "NonError", "refused"],
  ]);
});

it.each([
  ["https://user:pass@news.example:8443/article/42?utm_source=mail&email=a@b.c#top", "news.example"],
  ["android-app://com.example.reader/", "com.example.reader"],
  ["https://shop.example/basket?token=1", undefined],
  ["", undefined],
  ["not an address", undefined],
  ["about:blank", undefined],
  ["http://192.168.1.20/admin", undefined],
  ["http://[2001:db8::1]/", undefined],
])("says of the page before, %s, nothing but its host", async (referrer, host) => {
  vi.stubGlobal("location", { href: "https://shop.example/", hostname: "shop.example" });
  vi.stubGlobal("document", Object.assign(doc, { referrer }));
  createVigie(options);
  await vi.advanceTimersByTimeAsync(31_000);
  const [start] = batches()[0]!.signals;
  expect(start?.name).toBe("session_start");
  if (host) expect(start?.data?.referrer).toBe(host);
  else expect(start?.data).not.toHaveProperty("referrer");
  expect(JSON.stringify(batches())).not.toMatch(/article|utm_|a@b|pass|token|8443|192\.168|2001/);
});

it("sends with keepalive when the page closes", async () => {
  createVigie(options);
  page.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(0);
  expect(post.mock.calls[0]?.[1].keepalive).toBe(true);
  expect(batches()[0]?.signals.map((s) => s.name)).toEqual(["session_start", "session_end"]);
});

it("leaves no trace on the device of a user who refused", async () => {
  const vigie = createVigie({ ...options, enabled: () => false });
  vigie.metric("fps", 60);
  page.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(post).not.toHaveBeenCalled();
  expect(storage.getItem("vigie.demo")).toBeNull();
});

it("gives the session to the server only while the user accepts", () => {
  let on = true;
  const vigie = createVigie({ ...options, enabled: () => on });
  expect(vigie.headers()).toEqual({ "X-Vigie-Session": expect.stringMatching(/^[a-z0-9]{16}$/) as string });
  on = false;
  expect(vigie.headers()).toEqual({});
});

it("sends no device id without persistence", async () => {
  createVigie({ ...options, persist: false });
  await vi.advanceTimersByTimeAsync(31_000);
  expect(batches()[0]).not.toHaveProperty("device");
  expect(storage.getItem("vigie.demo")).toBeNull();
});

it("reports each route once, never the address", async () => {
  const history = { pushState: (_: unknown, __: string, url: string) => (location.href = `http://x${url}`) };
  const location = { href: "http://x/repo/secret?token=1" };
  vi.stubGlobal("history", history);
  vi.stubGlobal("location", location);
  createVigie({ ...options, route: (url) => url.pathname.replace(/\/repo\/.+/, "/repo/:id") });
  history.pushState(null, "", "/repo/other");
  history.pushState(null, "", "/home");
  await vi.advanceTimersByTimeAsync(31_000);
  const signals = batches().flatMap((b) => b.signals);
  expect(signals.filter((s) => s.name === "page_view").map((s) => s.data?.path)).toEqual([
    "/repo/:id",
    "/home",
  ]);
  expect(JSON.stringify(signals)).not.toContain("secret");
});

const wrongs = [null, undefined, {}, 10n, Object.create(null)] as never[];
it.each(wrongs.map((w) => [w]))("lets no exception out of a call with %o", async (wrong) => {
  const vigie = createVigie(options);
  vigie.event(wrong, wrong);
  vigie.event("e", wrong);
  vigie.error(wrong, wrong);
  vigie.metric(wrong, wrong, wrong);
  vigie.metric("m", 1, wrong);
  for (const level of LEVELS) {
    vigie.log[level](wrong, wrong);
    vigie.log[level]("l", wrong);
  }
  expect(vigie.headers()).toHaveProperty("X-Vigie-Session");
  await vigie.flush(wrong);
  expect(batches().flatMap((b) => b.signals.map((s) => s.name))).toEqual(
    expect.arrayContaining(["session_start", "e", "m", "l"]),
  );
});

it("sends on, whatever the functions of the application return", async () => {
  vi.stubGlobal("history", { pushState: () => {} });
  vi.stubGlobal("location", { href: "http://x/", hostname: "x" });
  const odd = () => 10n as never;
  const vigie = createVigie({ ...options, route: odd, subject: odd, device: odd });
  vigie.event("good");
  await vigie.flush();
  expect(batches()[0]?.signals.map((s) => s.name)).toContain("good");
});
