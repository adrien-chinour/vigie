import { expect, it, vi } from "vitest";
import type { Extra } from "./node.ts";
import { createVigie } from "./node.ts";
import type { Batch } from "./protocol.ts";
import { LEVELS, LIMITS } from "./protocol.ts";

function setup(over: { key?: string | undefined; status?: number; fail?: boolean } = {}) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    over.fail
      ? Promise.reject(new Error("down"))
      : Promise.resolve(new Response(null, { status: over.status ?? 202 })),
  );
  const vigie = createVigie({
    release: "1.0.0",
    endpoint: "https://vigie.test/",
    key: "key" in over ? over.key : "secret",
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const batches = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string) as Batch);
  return { vigie, fetch, batches };
}
const browserBatch = JSON.stringify({ id: "batch-1", source: "server", signals: [] });

it("sends to the collector with the key", async () => {
  const { vigie, fetch, batches } = setup();
  vigie.log.info("started");
  await vigie.flush();
  expect(fetch.mock.calls[0]?.[0]).toBe("https://vigie.test/ingest/v1");
  expect(fetch.mock.calls[0]?.[1].headers).toMatchObject({ Authorization: "Bearer secret" });
  expect(batches()[0]).toMatchObject({ source: "server", release: "1.0.0" });
});

it("times a job, and lets its error through", async () => {
  const { vigie, batches } = setup();
  expect(await vigie.span("ok", () => 42)).toBe(42);
  await expect(vigie.span("ko", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  await vigie.flush();
  expect(batches()[0]?.signals.map((s) => [s.kind, s.name, s.data])).toEqual([
    ["span", "ok", { ok: true }],
    ["span", "ko", { ok: false }],
  ]);
});

it("attaches the signals of a request to the visitor's session", async () => {
  const { vigie, batches } = setup();
  const a = vigie.request({ "x-vigie-session": "session-a" });
  a.log.info("read");
  a.error(new Error("x"));
  vigie.request(new Headers({ "x-vigie-session": "session-b" })).timing("GET /", 12);
  vigie.request({ "x-vigie-session": "<script>" }).log.info("odd");
  await vigie.flush();
  const signals = batches()[0]?.signals ?? [];
  expect(signals.map((s) => s.session)).toEqual(["session-a", "session-a", "session-b", undefined]);
  expect(signals[0]?.trace).toBe(signals[1]?.trace);
  expect(new Set(signals.map((s) => s.trace)).size).toBe(3);
});

it("relays a browser's batch, which cannot pass for the server, and says nothing of the client", async () => {
  const { vigie, fetch, batches } = setup();
  expect(await vigie.relay(browserBatch, "203.0.113.7")).toBe(202);
  expect(batches()[0]).toEqual({ id: "batch-1", source: "browser", signals: [] });
  expect(JSON.stringify(fetch.mock.calls)).not.toContain("203.0.113.7");
});

it.each([
  ["not JSON", "{", {}, 400],
  ["a list", "[]", {}, 400],
  ["too large", JSON.stringify("é".repeat(LIMITS.bytes / 2)), {}, 413],
  ["refused by Vigie", browserBatch, { status: 400 }, 400],
  ["sent with a wrong key", browserBatch, { status: 401 }, 503],
  ["sent while Vigie is down", browserBatch, { fail: true }, 503],
  ["sent while Vigie is not configured", browserBatch, { key: undefined }, 204],
])("answers a batch %s", async (_, body, over, status) => {
  expect(await setup(over).vigie.relay(body, "a")).toBe(status);
});

it("limits each client apart", async () => {
  const { vigie } = setup();
  for (let i = 0; i < 120; i++) expect(await vigie.relay(browserBatch, "a")).toBe(202);
  expect(await vigie.relay(browserBatch, "a")).toBe(429);
  expect(await vigie.relay(browserBatch, "b")).toBe(202);
});

it("drops the values JSON refuses from a duration, and sends the rest", async () => {
  const { vigie, batches } = setup();
  const odd = { id: 10n, text: "x".repeat(LIMITS.text + 1) } as unknown as Extra;
  vigie.timing("timing", 1, odd);
  await vigie.span("span", () => 1, odd);
  await vigie.flush();
  const text = "x".repeat(LIMITS.text);
  expect(batches()[0]?.signals.map((s) => [s.name, s.data])).toEqual([
    ["timing", { text }],
    ["span", { text, ok: true }],
  ]);
});

const wrongs = [null, undefined, {}, 10n, Object.create(null)] as never[];
it.each(wrongs.map((w) => [w]))("lets no exception out of a call with %o", async (wrong) => {
  const { vigie } = setup();
  for (const calls of [vigie, vigie.request(wrong)]) {
    calls.event(wrong, wrong);
    calls.error(wrong, wrong);
    calls.metric(wrong, wrong, wrong);
    calls.metric("m", 1, wrong);
    calls.timing(wrong, wrong, wrong);
    calls.timing("t", 1, wrong);
    for (const level of LEVELS) {
      calls.log[level](wrong, wrong);
      calls.log[level]("l", wrong);
    }
    await calls.span(wrong, wrong, wrong);
    expect(await calls.span("s", () => 42, wrong)).toBe(42);
  }
  expect(await vigie.relay(wrong, wrong)).toBe(400);
  expect(await vigie.sourceMaps(wrong)).toBe(0);
  await vigie.flush();
});

it("lets no exception out of data whose reading fails", async () => {
  const { vigie } = setup();
  const trap = {
    get x(): string {
      throw new Error("trap");
    },
  };
  vigie.event("e", trap);
  vigie.log.info("l", trap);
  vigie.timing("t", 1, trap);
  expect(await vigie.span("s", () => 42, trap)).toBe(42);
  const headers = { get: () => trap.x };
  vigie.request(headers).log.info("l");
});

it("gives no session to a request without headers", async () => {
  const { vigie, batches } = setup();
  vigie.request(undefined as never).log.info("read", null as never);
  await vigie.flush();
  const [signal] = batches()[0]?.signals ?? [];
  expect(signal).toMatchObject({ name: "read", trace: expect.any(String) as string });
  expect(signal).not.toHaveProperty("session");
  expect(signal?.data ?? {}).toEqual({});
});
