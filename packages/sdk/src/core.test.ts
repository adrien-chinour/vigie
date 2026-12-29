import { expect, it, vi } from "vitest";
import type { Extra, Platform } from "./core.ts";
import { BATCH, Core, defineCatalog, MAX_QUEUE, reporter } from "./core.ts";
import type { Batch } from "./protocol.ts";
import { LIMITS, parseBatch } from "./protocol.ts";

function setup(over: Partial<Platform> = {}, enabled = () => true) {
  const sent: Batch[] = [];
  const answer = { ok: true, status: 202 };
  const jobs: { job: () => void; ms: number }[] = [];
  let ids = 0;
  const platform: Platform = {
    source: "browser",
    now: () => 1000,
    id: () => `batch-${++ids}`,
    send: async (body) => {
      sent.push(JSON.parse(body) as Batch);
      return { ...answer };
    },
    identity: () => ({ session: "session-1" }),
    later: (job, ms) => void jobs.push({ job, ms }),
    errorWindow: null,
    ...over,
  };
  const core = new Core({ release: "1.0.0", endpoint: "/api/vigie", enabled }, platform);
  return { core, sent, answer, jobs };
}

it("sends what waits in one batch the collector accepts", async () => {
  const { core, sent } = setup();
  const catalog = defineCatalog({ built: { description: "", data: { type: "string", level: "number?" } } });
  const vigie = reporter<typeof catalog>(core);
  vigie.event("built", { type: "port" });
  vigie.log.warn("save_retry", { attempt: 2, message: "timeout" });
  vigie.metric("fps", 58);
  vigie.error(new TypeError("boom"), { screen: "city" });
  await core.flush();
  expect(sent).toHaveLength(1);
  const { signals } = parseBatch(sent[0]);
  expect(signals.map((s) => [s.kind, s.name, s.value, s.level, s.message])).toEqual([
    ["event", "built", undefined, undefined, undefined],
    ["log", "save_retry", undefined, "warn", "timeout"],
    ["metric", "fps", 58, undefined, undefined],
    ["error", "TypeError", undefined, "error", "boom"],
  ]);
  expect(signals[3]?.stack).toContain("core.test.ts");
  expect(core.pending).toBe(0);
});

it("sends a failed batch again with the same id and content, before the newer signals", async () => {
  const { core, sent, answer } = setup();
  core.add("event", "first");
  answer.ok = false;
  answer.status = 503;
  await core.flush();
  core.add("event", "second");
  answer.ok = true;
  await core.flush();
  expect(sent.map((b) => [b.id, b.signals.map((s) => s.name)])).toEqual([
    ["batch-1", ["first"]],
    ["batch-1", ["first"]],
    ["batch-2", ["second"]],
  ]);
});

it("drops a batch refused for good", async () => {
  const { core, answer } = setup();
  core.add("event", "first");
  answer.ok = false;
  answer.status = 400;
  await core.flush();
  expect(core.pending).toBe(0);
});

it("keeps everything when the network throws, within a bound, the newest kept", async () => {
  const { core, sent } = setup({ send: () => Promise.reject(new Error("offline")) });
  for (let i = 0; i < 100; i++) core.add("event", `old${i}`);
  await core.flush();
  for (let i = 0; i < MAX_QUEUE; i++) core.add("event", `new${i}`);
  expect(core.pending).toBeLessThanOrEqual(MAX_QUEUE);
  expect(core.pending).toBeGreaterThan(MAX_QUEUE - BATCH);
  expect(sent).toEqual([]);
});

it("splits by count and by size, so that a closing page can still send", async () => {
  const { core, sent } = setup();
  for (let i = 0; i < BATCH + 1; i++) core.add("event", "e");
  await core.flush();
  expect(sent.map((b) => b.signals.length)).toEqual([BATCH, 1]);
  sent.length = 0;
  for (let i = 0; i < 10; i++) core.add("log", "l", { stack: "s".repeat(LIMITS.stack) });
  await core.flush(true);
  expect(sent.length).toBeGreaterThan(1);
  for (const batch of sent) expect(JSON.stringify(batch).length).toBeLessThan(64_000);
});

it("sends again a batch already on its way when the page closes", async () => {
  let release = (): void => {};
  const bodies: Batch[] = [];
  const { core } = setup({
    send: (body, closing) => {
      bodies.push(JSON.parse(body) as Batch);
      return closing
        ? Promise.resolve({ ok: true, status: 202 })
        : new Promise((done) => (release = () => done({ ok: true, status: 202 })));
    },
  });
  core.add("event", "first");
  const slow = core.flush();
  await core.flush(true);
  release();
  await slow;
  expect(bodies.map((b) => b.id)).toEqual(["batch-1", "batch-1"]);
  expect(core.pending).toBe(0);
});

it("records and sends nothing once the user refused", async () => {
  let on = true;
  const { core, sent } = setup({}, () => on);
  core.add("event", "before");
  on = false;
  core.add("event", "after");
  await core.flush();
  await core.flush(true);
  on = true;
  await core.flush();
  expect(sent).toEqual([]);
});

it("does nothing without an endpoint", async () => {
  const later = vi.fn<Platform["later"]>();
  const send = vi.fn<Platform["send"]>();
  const { core } = setup({ later, send });
  later.mockClear();
  const off = new Core(
    { release: "1" },
    { ...(core as unknown as { platform: Platform }).platform, later, send },
  );
  reporter(off).error(new Error("x"));
  await off.flush();
  expect(later).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("sends an error at once, and stops counting a repeated one", async () => {
  const { core, sent, jobs } = setup();
  for (let i = 0; i < 20; i++) core.addError(new Error("same"));
  for (let i = 0; i < 100; i++) core.addError(new Error(`other ${i}`));
  expect(jobs.filter((j) => j.ms <= 1000)).toHaveLength(1);
  jobs.find((j) => j.ms <= 1000)?.job();
  await vi.waitFor(() => expect(core.pending).toBe(0));
  const signals = sent.flatMap((b) => b.signals);
  expect(signals.filter((s) => s.message === "same")).toHaveLength(5);
  expect(signals).toHaveLength(50);
});

it("never throws into the application", async () => {
  const boom = () => {
    throw new Error("internal");
  };
  const { core } = setup({ now: boom, identity: boom });
  const vigie = reporter(core);
  vigie.event("e");
  vigie.metric("m", 1);
  vigie.log.error("l");
  const loop: { self?: unknown } = {};
  loop.self = loop;
  vigie.error(loop);
  vigie.error(undefined);
  vigie.error(Symbol("s"));
  await core.flush();
});

it("types the events of the catalog", () => {
  const { core } = setup();
  const catalog = defineCatalog({
    opened: { description: "" },
    built: { description: "", data: { type: "string", level: "number?" } },
  });
  const vigie = reporter<typeof catalog>(core);
  vigie.event("opened");
  vigie.event("built", { type: "port", level: 2 });
  // @ts-expect-error -- not in the catalog
  vigie.event("other");
  // @ts-expect-error -- `type` is missing
  vigie.event("built", { level: 2 });
  // @ts-expect-error -- `level` is a number
  vigie.event("built", { type: "port", level: "2" });
  expect(core.pending).toBe(5);
});

it("never cuts an emoji in two", async () => {
  const { core, sent } = setup();
  const vigie = reporter(core);
  const long = (max: number) => `${"x".repeat(max - 1)}🌊`;
  vigie.event(long(LIMITS.name), { text: long(LIMITS.text), short: "🌊" });
  vigie.log.info("l", { message: long(LIMITS.message) });
  vigie.error(Object.assign(new Error(long(LIMITS.message)), { stack: long(LIMITS.stack) }));
  await core.flush();
  expect(JSON.stringify(sent)).not.toMatch(/\\ud/);
  expect(sent[0]?.signals[0]).toMatchObject({
    name: "x".repeat(LIMITS.name - 1),
    data: { text: "x".repeat(LIMITS.text - 1), short: "🌊" },
  });
});

it("drops the values JSON refuses, and sends the rest", async () => {
  const { core, sent } = setup();
  const vigie = reporter(core);
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const odd = { big: 10n, loop, list: [1], none: null, text: "kept", n: 1, on: false } as unknown as Extra;
  vigie.event("odd", odd);
  vigie.error(new Error("boom"), odd);
  vigie.log.info("message", { message: 10n as unknown as string, n: 1 });
  vigie.event(10n as unknown as string);
  vigie.event("good");
  await core.flush();
  const signals = sent.flatMap((b) => b.signals);
  expect(signals.map((s) => [s.name, s.data])).toEqual([
    ["odd", { text: "kept", n: 1, on: false }],
    ["Error", { text: "kept", n: 1, on: false }],
    ["message", { n: 1 }],
    ["good", undefined],
  ]);
  expect(core.pending).toBe(0);
});

/** A server that answers when told to. */
function slowly(enabled?: () => boolean) {
  const bodies: Batch[] = [];
  const answers: ((ok: boolean) => void)[] = [];
  const { core } = setup(
    {
      send: (body) => {
        bodies.push(JSON.parse(body) as Batch);
        return new Promise((done) => answers.push((ok) => done({ ok, status: ok ? 202 : 503 })));
      },
    },
    enabled,
  );
  const names = () => bodies.map((b) => b.signals.map((s) => s.name));
  const turn = () => new Promise((done) => setTimeout(done));
  return { core, bodies, answers, names, turn };
}

it("stops at the batch under way when the user refuses", async () => {
  let on = true;
  const { core, bodies, answers } = slowly(() => on);
  for (let i = 0; i < 2 * BATCH; i++) core.add("event", "e");
  const flush = core.flush();
  on = false;
  answers[0]!(true);
  await flush;
  expect(bodies).toHaveLength(1);
  on = true;
  await core.flush();
  expect(bodies).toHaveLength(1);
});

it("forgets what was refused, even accepted again before the next batch", async () => {
  let on = true;
  const { core, bodies, answers } = slowly(() => on);
  for (let i = 0; i < 2 * BATCH; i++) core.add("event", "e");
  const flush = core.flush();
  on = false;
  core.add("event", "refused");
  on = true;
  answers[0]!(true);
  await flush;
  expect(bodies).toHaveLength(1);
});

it("waits for the sending under way, then sends what came since", async () => {
  const { core, names, answers, turn } = slowly();
  core.add("event", "first");
  void core.flush();
  core.add("event", "second");
  let done = false;
  const last = core.flush().then(() => (done = true));
  await turn();
  expect([names(), done]).toEqual([[["first"]], false]);
  answers[0]!(true);
  await turn();
  expect([names(), done]).toEqual([[["first"], ["second"]], false]);
  answers[1]!(true);
  await last;
  expect(core.pending).toBe(0);
});

it("sends a batch once, however many ask for it at the same time", async () => {
  const { core, names, answers } = slowly();
  core.add("event", "first");
  const all = Promise.all([core.flush(), core.flush(), core.flush()]);
  answers[0]!(true);
  await all;
  expect(names()).toEqual([["first"]]);
});

it("tries once for all those who wait while the server is down, and again at the next call", async () => {
  const { core, names, answers, turn } = slowly();
  core.add("event", "first");
  const all = Promise.all([core.flush(), core.flush(), core.flush()]);
  answers[0]!(false);
  await all;
  expect(names()).toEqual([["first"]]);
  const again = core.flush();
  await turn();
  answers[1]!(true);
  await again;
  expect(names()).toEqual([["first"], ["first"]]);
  expect(core.pending).toBe(0);
});

const bytes = (batches: Batch[]) => batches.reduce((n, b) => n + Buffer.byteLength(JSON.stringify(b)), 0);
/** What a browser lets leave with a page that closes, all requests together. */
const KEEPALIVE = 65_536;

it("counts the size of a batch in bytes", async () => {
  const { core, sent } = setup();
  for (let i = 0; i < BATCH; i++) core.add("log", "l", { message: "波".repeat(250) });
  await core.flush();
  expect(sent.length).toBeGreaterThan(1);
  for (const batch of sent) expect(bytes([batch])).toBeLessThan(KEEPALIVE);
  expect(sent.flatMap((b) => b.signals)).toHaveLength(BATCH);
});

it("keeps under the limit of the browser when the page closes, the newest first, the rest for later", async () => {
  const { core, bodies, names, answers, turn } = slowly();
  for (let i = 0; i < 400; i++) core.add("event", "old", { data: { text: "x".repeat(LIMITS.text) } });
  core.add("event", "session_end");
  const hidden = core.flush(true);
  expect(names().flat()).toContain("session_end");
  // More than half of what is allowed: the limit is used, not only respected.
  expect(bytes(bodies)).toBeGreaterThan(KEEPALIVE / 2);
  // Asked again before the browser is done: both count together.
  core.add("event", "last");
  const closed = core.flush(true);
  expect(names().flat()).toContain("last");
  expect(bytes(bodies)).toBeLessThan(KEEPALIVE);
  for (const answer of answers) answer(true);
  await Promise.all([hidden, closed]);
  // The page came back: what did not fit leaves.
  const left = core.pending;
  expect(left).toBeGreaterThan(0);
  const before = bodies.length;
  const later = core.flush();
  while (core.pending) {
    answers.at(-1)!(true);
    await turn();
  }
  await later;
  expect(names().slice(before).flat()).toHaveLength(left);
});

it("forgets what was refused, even when the batch under way fails", async () => {
  let on = true;
  const { core, bodies, answers } = slowly(() => on);
  core.add("event", "e");
  const flush = core.flush();
  on = false;
  answers[0]!(false);
  await flush;
  on = true;
  await core.flush();
  expect(bodies).toHaveLength(1);
});

it("keeps room for the end of the session, just after a page hidden with a long queue", () => {
  // Queues that fill the limit more or less exactly.
  for (let old = 230; old < 330; old++) {
    const { core, bodies, names } = slowly();
    for (let i = 0; i < old; i++) core.add("event", "old", { data: { text: "x".repeat(LIMITS.text) } });
    core.add("event", "o".repeat(LIMITS.name));
    void core.flush(true);
    core.add("event", "session_end");
    void core.flush(true);
    expect(names().flat(), `${old} signals`).toContain("session_end");
    expect(bytes(bodies)).toBeLessThan(KEEPALIVE);
  }
});
