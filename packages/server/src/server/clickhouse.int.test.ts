import { gzipSync } from "node:zlib";
import { createVigie } from "@adrien-chinour/vigie/node";
import type { Batch } from "@adrien-chinour/vigie/protocol";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { App } from "../client/app.tsx";
import audience from "../client/dashboards/audience.tsx";
import errors from "../client/dashboards/errors.tsx";
import events from "../client/dashboards/events.tsx";
import home from "../client/dashboards/home.tsx";
import logs from "../client/dashboards/logs.tsx";
import performance from "../client/dashboards/performance.tsx";
import sessions from "../client/dashboards/sessions.tsx";
import { Registry } from "../client/registry.ts";
import type { Compiled, Param, Scope, Sql } from "../client/sql.ts";
import { compile, filters, history, period, sql } from "../client/sql.ts";
import {
  audienceOverTime,
  entryPages,
  exitPages,
  operations,
  otherMeasures,
  pageViews,
  releaseTimes,
  returning,
  slowest,
  topPages,
  visitDuration,
  visitors,
  visits,
  visitsBy,
  webVitals,
} from "../questions.ts";
import type { Ask } from "../../../cli/src/read.ts";
import { read as vigieRead } from "../../../cli/src/read.ts";
import { createApp } from "./app.ts";
import { ClickHouse, createReader, migrate } from "./clickhouse.ts";
import { hashKey } from "./ingest.ts";

const options = {
  url: process.env.CLICKHOUSE_URL ?? "http://localhost:8124",
  user: "vigie",
  password: "vigie",
  database: "vigie_test",
};
const migrations = `${import.meta.dirname}/../../migrations`;
const root = new ClickHouse({ ...options, database: undefined });
let writer: ClickHouse;
let reader: ClickHouse;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  await root.run("DROP DATABASE IF EXISTS vigie_test SYNC");
  expect(await migrate(options, migrations)).toContain("0001_signals.sql");
  writer = new ClickHouse(options);
  // Creates system.query_log, which the reader must not see.
  await root.run("SYSTEM FLUSH LOGS");
  reader = new ClickHouse(await createReader(options, "it's a \\ test"));
  app = createApp({
    writer,
    reader,
    keys: new Map([
      [hashKey("secret"), { project: "demo", env: "prod" }],
      [hashKey("perf"), { project: "perf", env: "prod" }],
      [hashKey("audience"), { project: "audience", env: "prod" }],
      [hashKey("audience-dev"), { project: "audience", env: "dev" }],
      [hashKey("pageless"), { project: "pageless", env: "prod" }],
      [hashKey("perf-dev"), { project: "perf", env: "dev" }],
      [hashKey("own"), { project: "own", env: "prod" }],
      [hashKey("own-dev"), { project: "own", env: "dev" }],
      [hashKey("twin"), { project: "twin", env: "prod" }],
    ]),
    config: { title: "Vigie", locale: "en" },
    admin: { user: "a", password: "b" },
  });
});
afterAll(async () => {
  await root.run("DROP USER IF EXISTS vigie_test_reader");
  await root.run("DROP DATABASE IF EXISTS vigie_test SYNC");
});

const send = (batch: Partial<Batch>, key = "secret") =>
  app.request("/ingest/v1", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: JSON.stringify({ sentAt: Date.now(), source: "browser", release: "1.0.0", signals: [], ...batch }),
  });
async function run<Row>(query: Compiled): Promise<Row[]> {
  const res = await app.request("/api/query", {
    method: "POST",
    headers: { Authorization: `Basic ${btoa("a:b")}`, "Content-Type": "application/json" },
    body: JSON.stringify(query),
  });
  const text = await res.text();
  expect(res.status, `${text}\n${query.sql}`).toBe(200);
  return JSON.parse(text) as Row[];
}
const read = <Row>(query: Sql<Row>, over: Partial<Scope> = {}): Promise<Row[]> =>
  run(
    compile(query, {
      project: "demo",
      env: "prod",
      release: "",
      since: Date.now() - 3_600_000,
      until: Date.now() + 60_000,
      step: 3600,
      ...over,
    }),
  );

/** Draws a page as the browser first does, and gives the queries it asks. */
function queriesOf(address: string): Compiled[] {
  const asked: Compiled[] = [];
  vi.stubGlobal("location", { href: `http://vigie.test${address}` });
  recorded = (query) => asked.push(query);
  renderToStaticMarkup(
    createElement(App, {
      config: { title: "Vigie", locale: "en" },
      registry: new Registry({ home, audience, events, sessions, errors, performance, logs }),
    }),
  );
  return asked;
}
let recorded: (query: Compiled) => void = () => {};
vi.mock(import("../client/sql.ts"), async (original) => {
  const module = await original();
  return {
    ...module,
    compile: (...args: Parameters<typeof module.compile>) => {
      const compiled = module.compile(...args);
      recorded(compiled);
      return compiled;
    },
  };
});

it("applies a migration once", async () => {
  expect(await migrate(options, migrations)).toEqual([]);
});

it("counts once a batch sent twice, even a second later", async () => {
  const batch: Partial<Batch> = {
    id: "batch-1",
    session: "session-1",
    device: "device-1",
    signals: [
      {
        t: Date.now(),
        kind: "event",
        name: "session_start",
        data: { browser: "firefox", os: "linux", touch: true },
      },
      { t: Date.now(), kind: "event", name: "built", data: { type: "port", level: 2 } },
      { t: Date.now(), kind: "error", name: "TypeError", message: "boom", stack: "Error\n at f (a.js:1:2)" },
    ],
  };
  expect((await send(batch)).status).toBe(202);
  await new Promise((done) => setTimeout(done, 1000));
  expect((await send(batch)).status).toBe(202);
  expect(await read(sql`SELECT count() AS n, uniqExact(session) AS s FROM signals WHERE ${filters}`)).toEqual(
    [{ n: 3, s: 1 }],
  );
});

it("shows a request of the server in the session of its visitor", async () => {
  const vigie = createVigie({
    release: "1.0.0",
    endpoint: "http://vigie.test",
    key: "secret",
    fetch: (async (url: string, init: RequestInit) =>
      app.request(new URL(url).pathname, init)) as unknown as typeof fetch,
  });
  await vigie.request({ "x-vigie-session": "session-1" }).span("GET /api/save", () => "ok");
  await vigie.flush();
  const rows = await read(
    sql`SELECT source, kind, name FROM signals WHERE session = ${"session-1"} ORDER BY time, received_at, seq`,
  );
  expect(rows.map((r) => [r.source, r.kind, r.name])).toEqual([
    ["browser", "event", "session_start"],
    ["browser", "event", "built"],
    ["browser", "error", "TypeError"],
    ["server", "span", "GET /api/save"],
  ]);
});

it.each([
  ["/", 1],
  ["/p/demo", 4],
  ["/p/demo/events?var-event=built&release=1.0.0", 6],
  ["/p/demo/sessions?var-errors=&var-event=built", 4],
  ["/p/demo/session/session-1", 3],
  ["/p/demo/errors?var-search=boom&var-new=", 5],
  ["/p/demo/errors?var-error=0123456789abcdef&release=1.0.0", 9],
  ["/p/demo/audience", 14],
  ["/p/demo/performance", 7],
  ["/p/demo/performance?var-operation=GET%20%2Fapi&release=1.0.0", 9],
  ["/p/demo/logs?var-search=it%27s&var-level=warn", 2],
])("runs every query of %s, within the limits of the reader", async (address, least) => {
  const queries = queriesOf(address);
  expect(new Set(queries.map((q) => q.sql)).size).toBeGreaterThanOrEqual(least);
  for (const query of queries) await run(query);
});

it("finds a session by what happened in it", async () => {
  const find = (vars: string): Promise<object[]> => {
    const all = queriesOf(`/p/demo/sessions?${vars}`);
    return run(all.find((q) => q.sql.includes("latest_release"))!);
  };
  expect(await find("var-errors=&var-event=built")).toMatchObject([
    { session: "session-1", browser: "firefox", os: "linux", touch: true, events: 2, errors: 1 },
  ]);
  expect(await find("var-event=other")).toEqual([]);
});

it("answers the questions of an agent, from an error to what led to it", async () => {
  const ask: Ask = <Row>(query: Compiled) => run<Row>(query);
  const json = async (...args: string[]): Promise<any> =>
    JSON.parse(await vigieRead([...args, "--json"], ask)).data;
  await send({
    id: "batch-2",
    session: "session-2",
    device: "device-2",
    release: "1.1.0",
    signals: [
      {
        t: Date.now(),
        kind: "log",
        name: "save_retry",
        level: "warn",
        message: "it's late",
        data: { attempt: 2 },
      },
      { t: Date.now(), kind: "log", name: "ready", level: "info" },
      { t: Date.now(), kind: "error", name: "TypeError", message: "boom", stack: "Error\n at f (a.js:3:4)" },
      {
        t: Date.now(),
        kind: "error",
        name: "RangeError",
        message: "size 12",
        stack: "Error\n at g (b.js:1:2)",
      },
      { t: Date.now(), kind: "metric", name: "fps", value: 30 },
    ],
  });

  expect(await json("status")).toMatchObject([
    { project: "demo", env: "prod", sessions: 2, errors: 3, distinct_errors: 2 },
  ]);

  // The same error at another line of the next release is the same error.
  const groups = await json("errors", "demo");
  expect(groups).toMatchObject([
    {
      error: "TypeError",
      count: 2,
      sessions: 2,
      releases: ["1.0.0", "1.1.0"],
      born_in: "1.0.0",
      is_new: true,
    },
    { error: "RangeError", count: 1, born_in: "1.1.0" },
  ]);
  expect(await json("errors", "demo", "--grep", "SIZE")).toHaveLength(1);

  const one = await json("error", groups[1].fingerprint.slice(0, 8));
  expect(one).toMatchObject({ project: "demo", latest: [{ stack: "Error\n at g (b.js:1:2)" }] });
  expect(one.before.map((s: { name: string }) => s.name)).toEqual([
    "save_retry",
    "ready",
    "TypeError",
    "RangeError",
  ]);
  expect((await json("error", groups[0].fingerprint)).browsers).toEqual([
    { browser: "firefox, linux", sessions: 1 },
  ]);
  expect(await json("error", "ffff")).toBeNull();

  expect(await json("session", "session-2")).toHaveLength(5);
  expect(await json("logs", "demo", "--level", "warn", "--grep", "it's")).toMatchObject([
    { name: "save_retry" },
  ]);
  expect(await json("logs", "demo")).toHaveLength(2);

  const compared = await json("compare", "demo", "1.0.0", "1.1.0");
  expect(compared.releases.map((r: { release: string }) => r.release)).toEqual(["1.0.0", "1.1.0"]);
  expect(compared.errors[0]).toMatchObject({ old: 0, new: 1, error: "RangeError: size 12" });
  expect(await json("catalog", "demo")).toContainEqual(
    expect.objectContaining({ kind: "event", name: "built", fields: { level: ["Int64"], type: ["String"] } }),
  );
  expect(await json("sql", "SELECT count() AS n FROM signals WHERE kind = 'metric'")).toEqual([{ n: 1 }]);
  // Each answer can be read too.
  for (const args of [
    ["status"],
    ["errors", "demo"],
    ["error", groups[0].fingerprint],
    ["compare", "demo", "1.0.0", "9"],
    ["catalog", "demo"],
    ["session", "session-1"],
  ])
    expect(await vigieRead(args, ask)).not.toMatch(/undefined|NaN|\[object/);
});

it("gives the times of a project as computed by hand", async () => {
  const at = Date.now();
  const metric = (name: string, value: number) => ({ t: at, kind: "metric" as const, name, value });
  const span = (name: string, value: number, session = "") => ({
    t: at,
    kind: "span" as const,
    name,
    value,
    ...(session ? { session } : {}),
  });
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  // 1.0.0: LCP from 100 to 4100 ms, so 3100 at the 75th percentile.
  await send(
    {
      id: "perf-old",
      release: "1.0.0",
      signals: [
        ...upTo(41).map((i) => metric("web_vital_lcp", i * 100)),
        ...upTo(21).map((i) => metric("fps", i * 10)),
        ...upTo(101).map((i) => span("GET /slow", i * 10)),
      ],
    },
    "perf",
  );
  await new Promise((done) => setTimeout(done, 20));
  // 1.1.0: a page that moves, and an operation more frequent than costly.
  await send(
    {
      id: "perf-new",
      release: "1.1.0",
      signals: [
        ...upTo(5).map((i) => metric("web_vital_cls", i / 10)),
        ...upTo(150).map(() => span("GET /often", 2)),
        span("GET /slow", 5000, "session-slow"),
      ],
    },
    "perf",
  );
  await send({ id: "perf-dev", signals: [metric("web_vital_lcp", 99_999)] }, "perf-dev");
  const perf = { project: "perf" };

  expect(await read(webVitals(), perf)).toEqual([
    { p75: 3100, count: 41, name: "web_vital_lcp" },
    { p75: 0.4, count: 5, name: "web_vital_cls" },
  ]);
  expect(await read(webVitals(["web_vital_inp"]), perf)).toEqual([]);
  expect(await read(webVitals(), { ...perf, release: "1.1.0" })).toEqual([
    { p75: 0.4, count: 5, name: "web_vital_cls" },
  ]);

  // 101 × 510 ms and one of 5 s weigh more than 150 × 2 ms, although less frequent.
  expect(await read(operations, { ...perf, release: "1.0.0" })).toEqual([
    { name: "GET /slow", count: 101, p50: 510, p95: 960, max: 1010 },
  ]);
  expect((await read(operations, perf)).map((o) => [o.name, o.count, o.max])).toEqual([
    ["GET /slow", 102, 5000],
    ["GET /often", 150, 2],
  ]);
  const latest = await read(slowest("GET /slow"), perf);
  expect(latest).toHaveLength(20);
  expect(latest[0]).toMatchObject({ value: 5000, session: "session-slow", release: "1.1.0" });
  expect(latest[1]).toMatchObject({ value: 1010, session: "" });

  expect(await read(otherMeasures, perf)).toEqual([{ name: "fps", count: 21, p50: 110, p5: 20, p95: 200 }]);

  // Whatever the release chosen: the table is there to compare them.
  const releases = await read(releaseTimes, { ...perf, release: "1.0.0" });
  expect(releases).toMatchObject([
    { release: "1.1.0", lcp: null, lcps: 0, inp: null, cls: 0.4, clss: 5, spans: 151 },
    { release: "1.0.0", lcp: 3100, lcps: 41, cls: null, server: 960, spans: 101 },
  ]);

  for (const query of [webVitals(), operations, otherMeasures, releaseTimes])
    expect(await read<unknown>(query, { project: "nothing" })).toEqual([]);

  const ask: Ask = <Row>(query: Compiled) => run<Row>(query);
  const { data } = JSON.parse(await vigieRead(["perf", "perf", "--json"], ask, Date.now() + 1000));
  expect(data.vitals).toEqual([
    { p75: 3100, count: 41, name: "web_vital_lcp", verdict: "improve" },
    { p75: 0.4, count: 5, name: "web_vital_cls", verdict: "few" },
  ]);
  expect(data.operations).toEqual(await read(operations, perf));
  const said = await vigieRead(["perf", "perf"], ask, Date.now() + 1000);
  expect(said).toMatch(/LCP +3100 ms +41 +needs improvement/);
  expect(said).toMatch(/CLS +0\.4 +5 +few measures/);
  expect(said.indexOf("GET /slow")).toBeLessThan(said.indexOf("GET /often"));
  expect(await vigieRead(["perf", "nothing"], ask)).toMatch(/no Web Vitals[^]*no duration/);
});

it("counts visitors, visits and pages as by hand", async () => {
  const now = Date.now();
  const DAY = 86_400_000;
  const visit = (
    id: string,
    {
      device,
      at = now,
      start = {},
      pages = [],
      ends = [],
      release = "1.0.0",
      key = "audience",
    }: {
      device?: string;
      at?: number;
      start?: Record<string, string | boolean>;
      pages?: string[];
      ends?: (number | string)[];
      release?: string;
      key?: string;
    },
  ) =>
    send(
      {
        id: `audience-${id}`,
        session: `session-${id}`,
        release,
        ...(device ? { device } : {}),
        signals: [
          { t: at - 5000, kind: "event", name: "session_start", data: start },
          ...pages.map((path, i) => ({
            t: at - 4000 + i,
            kind: "event" as const,
            name: "page_view",
            data: { path },
          })),
          ...ends.map((secs) => ({ t: at, kind: "event" as const, name: "session_end", data: { secs } })),
        ],
      },
      key,
    );
  const mine = { browser: "chrome", os: "windows", lang: "fr", touch: false };
  // Hidden then shown again, a page says twice that it ends.
  await visit("aaaa", {
    device: "device-a",
    start: { ...mine, referrer: "news.example" },
    pages: ["/", "/a", "/b"],
    ends: [60, 100],
  });
  await visit("bbbb", {
    device: "device-a",
    at: now - 2 * DAY,
    start: { ...mine, referrer: "search.example" },
    pages: ["/"],
    ends: [40],
  });
  // No device, and what a visitor may have made up.
  await visit("cccc", {
    start: { browser: "firefox", os: "linux", lang: "en", touch: "neither" },
    pages: ["/"],
    ends: ["long"],
  });
  await visit("dddd", {
    device: "device-b",
    start: { browser: "safari", os: "ios", lang: "fr", touch: true },
    pages: ["/a"],
    ends: [20],
    release: "1.1.0",
  });
  await visit("eeee", { device: "device-c", pages: ["/dev"], key: "audience-dev" });
  await visit("ffff", { device: "device-d", start: mine, key: "pageless" });
  // The server knows the visit, not the device: still the same visit.
  await send(
    {
      id: "audience-server",
      source: "server",
      signals: [{ t: now, kind: "log", name: "seen", level: "info", session: "session-aaaa" }],
    },
    "audience",
  );
  const on = { project: "audience" };

  expect(await read(visitors, on)).toEqual([{ visitors: 2 }]);
  expect(await read(visits, on)).toEqual([{ visits: 4, anonymous: 1 }]);
  expect(await read(pageViews, on)).toEqual([{ views: 6 }]);
  expect(await read(visitDuration, on)).toEqual([{ median: 40_000 }]);
  expect(await read(returning, on)).toEqual([{ share: 0.5 }]);
  expect(await read(topPages, on)).toEqual([
    { path: "/", visits: 3 },
    { path: "/a", visits: 2 },
    { path: "/b", visits: 1 },
  ]);
  expect(await read(entryPages, on)).toEqual([
    { path: "/", visits: 3 },
    { path: "/a", visits: 1 },
  ]);
  expect(await read(exitPages, on)).toEqual([
    { path: "/", visits: 2 },
    { path: "/a", visits: 1 },
    { path: "/b", visits: 1 },
  ]);
  expect(await read(visitsBy("referrer"), on)).toEqual([
    { value: "", visits: 2 },
    { value: "news.example", visits: 1 },
    { value: "search.example", visits: 1 },
  ]);
  expect(await read(visitsBy("browser"), on)).toEqual([
    { value: "chrome", visits: 2 },
    { value: "firefox", visits: 1 },
    { value: "safari", visits: 1 },
  ]);
  expect((await read(visitsBy("os"), on))[0]).toEqual({ value: "windows", visits: 2 });
  expect((await read(visitsBy("lang"), on))[0]).toEqual({ value: "fr", visits: 3 });
  // What is neither yes nor no is unknown.
  expect(await read(visitsBy("touch"), on)).toEqual([
    { value: "false", visits: 2 },
    { value: "", visits: 1 },
    { value: "true", visits: 1 },
  ]);
  const curve = await read(audienceOverTime, { ...on, step: 86_400 });
  expect(curve.map(({ visitors, visits }) => [visitors, visits])).toEqual([[2, 4]]);

  expect(await read(visits, { ...on, release: "1.1.0" })).toEqual([{ visits: 1, anonymous: 0 }]);
  expect(await read(topPages, { ...on, env: "dev" })).toEqual([{ path: "/dev", visits: 1 }]);
  const pageless = { project: "pageless" };
  expect(await read(visitors, pageless)).toEqual([{ visitors: 1 }]);
  expect(await read(pageViews, pageless)).toEqual([{ views: 0 }]);
  expect(await read(visitDuration, pageless)).toEqual([{ median: null }]);
  expect(await read(entryPages, pageless)).toEqual([]);
});

it("opens an error found in several places, once told which one", async () => {
  const signals: Batch["signals"] = [
    { t: Date.now(), kind: "error", name: "Error", message: "everywhere", stack: "Error\n at f (a.js:1:2)" },
  ];
  for (const key of ["audience", "audience-dev", "perf-dev"])
    expect((await send({ id: `batch-${key}`, release: "9.0.0", signals }, key)).status).toBe(202);
  const [{ fingerprint } = { fingerprint: "" }] = await read<{ fingerprint: string }>(
    sql`SELECT DISTINCT fingerprint FROM signals WHERE message = 'everywhere' AND ${period}`,
  );
  const ask: Ask = (query) => run(query);
  const open = async (...args: string[]) =>
    (JSON.parse(await vigieRead(["error", fingerprint, "--json", ...args], ask)) as { data: unknown }).data;

  expect(await open()).toHaveLength(3);
  const list = await vigieRead(["error", fingerprint], ask);
  expect(list).toContain(`vigie error ${fingerprint} --project perf --env dev`);
  // What the list says to type opens one.
  expect(await open("--project", "audience", "--env", "dev")).toMatchObject({
    project: "audience",
    env: "dev",
  });
  expect(await open("--env", "prod")).toMatchObject({ project: "audience", env: "prod" });
  expect(await open("--env", "dev")).toHaveLength(2);
  // Alone in its project, though not in the default environment: no need to say it.
  expect(await open("--project", "perf")).toMatchObject({ project: "perf", env: "dev" });
  expect(await open("--env", "staging")).toBeNull();
  // A period that was typed goes with the command to type.
  expect(await vigieRead(["error", fingerprint, "--since", "365d"], ask)).toContain("--env dev --since 365d");

  // In one place only, and not the default environment.
  const alone = signals.map((s) => ({ ...s, name: "AloneError" }));
  await send({ id: "batch-alone", release: "9.0.0", signals: alone }, "perf-dev");
  const [one] = await read<{ fingerprint: string }>(
    sql`SELECT DISTINCT fingerprint FROM signals WHERE name = 'AloneError' AND ${period}`,
  );
  const opened = JSON.parse(await vigieRead(["error", one!.fingerprint, "--json"], ask)) as { data: unknown };
  expect(opened.data).toMatchObject({ project: "perf", env: "dev" });
});

it("reads the stacks of a build with the map its server sent", async () => {
  const map = {
    version: 3,
    sources: ["../src/game.ts"],
    sourcesContent: ["one;\n  repair('it\\'s \\\\ é');\n"],
    names: [],
    mappings: "AACE",
  };
  const post = (body: BodyInit, file = "index-abc12345.js", secret = "secret") =>
    app.request(`/ingest/v1/maps?release=2.0.0&file=${file}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      body,
    });
  const body = new Uint8Array(gzipSync(JSON.stringify(map)));
  expect((await post(body, undefined, "wrong")).status).toBe(401);
  expect((await post("plain text")).status).toBe(400);
  expect((await post(body, "../x.js")).status).toBe(400);
  expect((await post(body)).status).toBe(202);
  expect((await post(body)).status).toBe(202);

  const stack = "Error: lost\n    at a (https://game.test/assets/index-abc12345.js:1:2)";
  await send({
    id: "batch-maps",
    release: "2.0.0",
    signals: [{ t: Date.now(), kind: "error", name: "Error", message: "lost", stack }],
  });
  const [row] = await read<{ stack: string }>(
    sql`SELECT stack FROM signals WHERE message = 'lost' AND ${filters}`,
  );
  expect(row?.stack).toBe("Error: lost\n    at src/game.ts:2:3\n        > repair('it\\'s \\\\ é');");
  // The sources are not for whoever reads the signals.
  const asked = await app.request("/api/query", {
    method: "POST",
    headers: { Authorization: `Basic ${btoa("a:b")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql: "SELECT map FROM maps", params: {} }),
  });
  expect(asked.status).toBe(400);
});

it("stores a text whose emoji was cut in two, and the rest of its batch", async () => {
  const wave = (length: number) => `${"x".repeat(length)}🌊`;
  const res = await send({
    id: "batch-emoji",
    release: "3.0.0",
    signals: [
      { t: Date.now(), kind: "log", name: "cut_here", message: wave(499), data: { text: wave(159) } },
      { t: Date.now(), kind: "log", name: "cut_there", message: "m\ud83c", data: { text: "d\ud83c" } },
      { t: Date.now(), kind: "event", name: "whole", data: { text: "🌊" } },
    ],
  });
  expect(res.status).toBe(202);
  const rows = await read<{ name: string; message: string; text: string }>(
    sql`SELECT name, message, data.text::String AS text FROM signals WHERE ${filters} ORDER BY seq`,
    { release: "3.0.0" },
  );
  expect(rows).toEqual([
    { name: "cut_here", message: "x".repeat(499), text: "x".repeat(159) },
    { name: "cut_there", message: "m", text: "d" },
    { name: "whole", message: "", text: "🌊" },
  ]);
});

it("imports a history once, and tells who was there before the period", async () => {
  const old = Date.now() - 40 * 86_400_000;
  const at = (received_at: number, device: string) =>
    JSON.stringify({
      received_at,
      t: received_at,
      kind: "event",
      name: "played",
      source: "browser",
      release: "0.9.0",
      device,
      session: `${device}-s`,
    });
  const body = [at(old, "veteran"), at(Date.now() - 1000, "veteran"), at(Date.now() - 1000, "newcomer")].join(
    "\n",
  );
  for (let i = 0; i < 2; i++) {
    const res = await app.request("/api/import/demo/prod", {
      method: "POST",
      headers: { Authorization: `Basic ${btoa("a:b")}`, "Content-Type": "application/x-ndjson" },
      body,
    });
    expect(await res.json()).toEqual({ accepted: 3, refused: [] });
  }
  expect(await read(sql`SELECT count() AS n FROM signals WHERE ${history} AND name = 'played'`)).toEqual([
    { n: 3 },
  ]);
  const fresh = sql`
    SELECT device FROM (SELECT device, min(received_at) AS first FROM signals WHERE ${history} AND name = 'played' GROUP BY device)
    WHERE first IN (SELECT received_at FROM signals WHERE ${period})`;
  expect(await read(fresh)).toEqual([{ device: "newcomer" }]);
});

it.each<Param>([
  "' OR 1=1 --",
  "back\\slash \\n \\' tab\t line\n é 🌊",
  "",
  42,
  -1.5,
  true,
  ["it's", "a\\b", "new\nline", ""],
])("gives a value back as it was: %j", async (value) => {
  expect(await read(sql`SELECT ${value} AS value`)).toEqual([{ value }]);
});

it("refuses rows in another format", async () => {
  await expect(reader.query("SELECT 1 FORMAT CSV")).rejects.toThrow(/FORMAT/);
});

it("never cuts a Vigie that runs when another one starts, and takes back what the reader should not have", async () => {
  await root.run("GRANT SELECT ON vigie_test.widgets TO vigie_test_reader");
  let starting = true;
  const asking = Array.from({ length: 4 }, async () => {
    while (starting) await reader.query("SELECT count() FROM signals");
  });
  const starts = (async () => {
    for (let i = 0; i < 25; i++) await createReader(options, "it's a \\ test");
  })().finally(() => (starting = false));
  await Promise.all([starts, ...asking]);
  await expect(reader.query("SELECT * FROM widgets")).rejects.toThrow(/privileges/);
});

it.each([
  "INSERT INTO signals (project) VALUES ('x')",
  "SELECT * FROM url('http://localhost:1', 'CSV', 'a String')",
  "SELECT * FROM file('/etc/passwd', 'CSV', 'a String')",
  "SELECT * FROM migrations",
  "SELECT * FROM system.query_log",
  "SET max_execution_time = 1000",
  "DROP TABLE signals",
])("refuses the reader: %s", async (sql) => {
  await expect(reader.query(sql)).rejects.toThrow(/privileges|readonly/i);
});

it("keeps a widget, reads it through its address, then forgets it", async () => {
  const headers = { Authorization: `Basic ${btoa("a:b")}`, "Content-Type": "application/json" };
  const scope = { project: "demo", env: "prod", release: "", since: 1, until: 2, step: 3600 };
  const { sql: text, params } = compile(sql`SELECT count() AS n FROM signals WHERE ${filters}`, scope);
  const spec = {
    title: 'It\'s \\ "one"\n',
    project: "demo",
    period: "24h",
    path: "/p/demo",
    panels: [{ title: "All", kind: "value", sql: text, params, columns: { n: "number" } }],
  };
  const res = await app.request("/api/widgets", { method: "POST", headers, body: JSON.stringify(spec) });
  const { id } = (await res.json()) as { id: string };
  // Another server, which has only the database to know it.
  const other = createApp({
    writer,
    reader,
    keys: new Map(),
    config: { title: "Vigie", locale: "en" },
    admin: { user: "a", password: "b" },
  });
  const data = (await (await other.request(`/w/${id}/data`)).json()) as {
    title: string;
    panels: { value: number }[];
  };
  expect(data.title).toBe(spec.title);
  expect(data.panels[0]!.value).toBeGreaterThan(0);
  await expect(reader.query("SELECT * FROM widgets")).rejects.toThrow(/privileges/);
  await other.request(`/api/widgets/${id}`, { method: "DELETE", headers });
  expect(await writer.query("SELECT id FROM widgets")).toEqual([]);
});

/** Marks a device as one's own, or not any more. */
const mark = async (method: "PUT" | "DELETE", project: string, device: string): Promise<number> =>
  (
    await app.request(`/api/devices/${project}/${device}`, {
      method,
      headers: { Authorization: `Basic ${btoa("a:b")}` },
    })
  ).status;

it("leaves one's own devices out of the use, and none of their errors", async () => {
  const t = Date.now();
  const event = (name: string) => ({ t, kind: "event" as const, name });
  const visit = (id: string, device: string, key = "own", signals: Batch["signals"] = []) =>
    send(
      {
        id: `batch-${id}`,
        session: `session-${id}`,
        device,
        signals: [event("session_start"), event("played"), ...signals],
      },
      key,
    );
  await visit("own-1", "device-mine", "own", [
    { t, kind: "error", name: "TypeError", message: "mine", stack: "Error\n at f (a.js:1:2)" },
    { t, kind: "log", name: "mine", level: "warn" },
  ]);
  await visit("own-2", "device-other");
  await visit("own-3", "device-mine", "own-dev");
  // The same identifier elsewhere is somebody else.
  await visit("twin-1", "device-mine", "twin");
  // The server does not know the device, and sometimes not even the session.
  await send(
    {
      id: "batch-own-server",
      source: "server",
      signals: [
        { t, kind: "span", name: "GET /save", value: 10, session: "session-own-1" },
        { t, kind: "span", name: "GET /save", value: 20, session: "session-own-2" },
        { t, kind: "span", name: "GET /save", value: 30 },
      ],
    },
    "own",
  );
  const on = { project: "own" };
  const kinds = sql<{ kind: string; n: number }>`
    SELECT kind, count() AS n FROM signals WHERE ${filters} GROUP BY kind ORDER BY kind`;
  const everything = [
    { kind: "event", n: 4 },
    { kind: "log", n: 1 },
    { kind: "error", n: 1 },
    { kind: "span", n: 3 },
  ];
  expect(await read(kinds, on)).toEqual(everything);

  expect(await mark("PUT", "own", "device-mine")).toBe(204);
  expect(await mark("PUT", "own", "device-mine")).toBe(204);
  expect(await read(kinds, on)).toEqual([
    { kind: "event", n: 2 },
    { kind: "span", n: 2 },
  ]);
  expect(await read(kinds, { ...on, mine: true })).toEqual(everything);
  expect(await read(visitors, on)).toEqual([{ visitors: 1 }]);
  expect(await read(operations, on)).toMatchObject([{ name: "GET /save", count: 2, max: 30 }]);
  expect(await read(sql`SELECT count() AS n FROM signals WHERE ${history} AND name = 'played'`, on)).toEqual([
    { n: 1 },
  ]);
  // Every environment of the project, and no other project.
  expect(await read(visitors, { ...on, env: "dev" })).toEqual([{ visitors: 0 }]);
  expect(await read(visitors, { project: "twin" })).toEqual([{ visitors: 1 }]);

  // A dashboard may give a column the name of one that the filter reads.
  expect(
    await read(
      sql`SELECT any(session) AS session, any(device) AS device FROM signals WHERE ${filters} AND kind = 'event'`,
      on,
    ),
  ).toEqual([{ session: "session-own-2", device: "device-other" }]);

  // A filter after a subquery finds the columns of the signals under their name.
  expect(
    await read(
      sql`SELECT count() AS n FROM (SELECT * FROM signals WHERE kind = 'event') AS signals WHERE ${filters}`,
      on,
    ),
  ).toEqual([{ n: 2 }]);

  // What the pages ask: errors and logs are complete, the overview says both.
  const asked = async (address: string, part: string): Promise<object[]> =>
    run(queriesOf(address).find((q) => q.sql.includes(part))!);
  expect(await asked("/p/own/errors", "fingerprint, error, said")).toMatchObject([{ said: "mine" }]);
  expect(await asked("/p/own/logs", "ORDER BY received_at DESC, seq DESC")).toMatchObject([{ name: "mine" }]);
  expect(await asked("/p/own/sessions", "latest_release")).toMatchObject([{ session: "session-own-2" }]);
  expect(await asked("/p/own/sessions?mine=1", "latest_release")).toHaveLength(2);
  const overview = (await asked("/", "last_received")) as { project: string; env: string }[];
  expect(overview.filter((p) => p.project === "own")).toMatchObject([
    { env: "dev", sessions: 0, devices: 0, events: 0, errors: 0 },
    { env: "prod", sessions: 1, devices: 1, events: 2, errors: 1, own_errors: 1 },
  ]);
  const session = await asked("/p/own/session/session-own-1", "toJSONString(data)");
  expect(session).toHaveLength(5);

  // The command says the same.
  const ask: Ask = <Row>(query: Compiled) => run<Row>(query);
  const told = async (...args: string[]): Promise<any> =>
    JSON.parse(await vigieRead([...args, "--json"], ask, Date.now() + 1000)).data;
  const status = async (...args: string[]): Promise<object> =>
    (await told("status", ...args)).find((p: any) => p.project === "own" && p.env === "prod");
  expect(await status()).toMatchObject({ signals: 4, sessions: 1, errors: 1, distinct_errors: 1 });
  expect(await status("--with-mine")).toMatchObject({ signals: 9, sessions: 2, errors: 1 });
  expect((await told("perf", "own")).operations).toMatchObject([{ count: 2 }]);
  expect((await told("perf", "own", "--with-mine")).operations).toMatchObject([{ count: 3 }]);
  const [group] = await told("errors", "own");
  expect(group).toMatchObject({ said: "mine", devices: 1 });
  expect((await told("error", group.fingerprint)).before.length).toBeGreaterThan(0);
  expect(await told("logs", "own")).toHaveLength(1);
  expect(await told("session", "session-own-1")).toHaveLength(5);

  expect(await mark("DELETE", "own", "device-mine")).toBe(204);
  expect(await read(kinds, on)).toEqual(everything);
});

it("lets the reader see one's own devices, never change them", async () => {
  await mark("PUT", "own", "device-kept");
  expect(await reader.query("SELECT project, device FROM own_devices")).toEqual([
    { project: "own", device: "device-kept" },
  ]);
  for (const text of [
    "INSERT INTO own_devices VALUES ('own', 'device-more')",
    "DELETE FROM own_devices WHERE true",
    "TRUNCATE TABLE own_devices",
  ])
    await expect(reader.query(text), text).rejects.toThrow(/privileges|readonly/i);
  await mark("DELETE", "own", "device-kept");
  expect(await reader.query("SELECT * FROM own_devices")).toEqual([]);
});

it("leaves a device marked later out of a widget made before", async () => {
  const headers = { Authorization: `Basic ${btoa("a:b")}`, "Content-Type": "application/json" };
  const { sql: text, params } = compile(visitors, {
    project: "own",
    env: "prod",
    release: "",
    since: 1,
    until: 2,
    step: 3600,
  });
  const panel = { title: "Visitors", kind: "value", sql: text, params, columns: { visitors: "number" } };
  let now = Date.now() + 1000;
  const server = createApp({
    writer,
    reader,
    keys: new Map(),
    config: { title: "Vigie", locale: "en" },
    admin: { user: "a", password: "b" },
    now: () => now,
  });
  const spec = { title: "w", project: "own", period: "24h", path: "/p/own", panels: [panel] };
  const made = await server.request("/api/widgets", { method: "POST", headers, body: JSON.stringify(spec) });
  const { id } = (await made.json()) as { id: string };
  const figure = async (): Promise<unknown> => {
    // Past the minute during which an answer is kept.
    now += 61_000;
    const said = (await (await server.request(`/w/${id}/data`)).json()) as { panels: { value: number }[] };
    return said.panels[0]!.value;
  };
  expect(await figure()).toBe(2);
  await mark("PUT", "own", "device-mine");
  expect(await figure()).toBe(1);
  await mark("DELETE", "own", "device-mine");
  expect(await figure()).toBe(2);
  await server.request(`/api/widgets/${id}`, { method: "DELETE", headers });
});
