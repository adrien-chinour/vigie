import { expect, it, vi } from "vitest";
import { createApp } from "./app.ts";
import type { ClickHouse } from "./clickhouse.ts";
import { ClickHouseError } from "./clickhouse.ts";
import { hashKey } from "./ingest.ts";

const basic = (text: string) => ({ Authorization: `Basic ${btoa(text)}` });
const batch = {
  id: "batch-1",
  sentAt: 1,
  source: "browser",
  release: "1.0.0",
  signals: [{ t: 1, kind: "event", name: "e" }],
};

function setup(admin: { user: string; password: string } | null = { user: "a", password: "b" }) {
  const insert = vi.fn<ClickHouse["insert"]>(() => Promise.resolve());
  const query = vi.fn((_sql: string, _params?: Record<string, unknown>) => Promise.resolve([{ n: 1 }]));
  const ping = vi.fn(() => Promise.resolve(true));
  const app = createApp({
    writer: { insert, ping, query: () => Promise.resolve([]), run: () => Promise.resolve() },
    reader: { query: query as unknown as ClickHouse["query"] },
    keys: new Map([[hashKey("secret"), { project: "demo", env: "prod" }]]),
    config: { title: "Demo", locale: "fr" },
    admin: admin ?? undefined,
    log: () => {},
  });
  const ingest = (body: unknown, key = "secret") =>
    app.request("/ingest/v1", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { app, insert, query, ping, ingest };
}

it("stores a batch under the project of its key, whatever the body says", async () => {
  const { insert, ingest } = setup();
  const res = await ingest({ ...batch, project: "other", env: "staging" });
  expect(res.status).toBe(202);
  expect(insert).toHaveBeenCalledWith(
    "signals",
    [expect.objectContaining({ project: "demo", env: "prod", name: "e" })],
    "demo:prod:batch-1",
  );
});

it("refuses an unknown key, a malformed batch and a large one", async () => {
  const { insert, ingest } = setup();
  expect((await ingest(batch, "wrong")).status).toBe(401);
  expect((await ingest("{")).status).toBe(400);
  expect((await ingest({ ...batch, id: "" })).status).toBe(400);
  expect((await ingest("x".repeat(300_000))).status).toBe(413);
  expect(insert).not.toHaveBeenCalled();
});

it.each(["/ingest/v1", "/ingest/v1/maps?release=1.0.0&file=a.js"])(
  "refuses an unknown key on %s without reading what comes with it",
  async (path) => {
    const { app } = setup();
    const read = vi.fn((body: ReadableStreamDefaultController<Uint8Array>) => {
      body.enqueue(new Uint8Array(1024));
      if (read.mock.calls.length === 10) body.close();
    });
    const post = (headers: Record<string, string>) =>
      app.request(path, {
        method: "POST",
        // Without a length, only reading the body tells its size.
        headers: { "Transfer-Encoding": "chunked", ...headers },
        body: new ReadableStream({ pull: read }, { highWaterMark: 0 }),
        duplex: "half",
      } as RequestInit);
    expect((await post({})).status).toBe(401);
    expect((await post({ Authorization: "Bearer wrong" })).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  },
);

it("asks to try again when the database does not answer", async () => {
  const { insert, ingest } = setup();
  insert.mockRejectedValueOnce(new Error("down"));
  expect((await ingest(batch)).status).toBe(503);
});

it("tells the process from the database in its health", async () => {
  const { app, ping } = setup();
  ping.mockResolvedValue(false);
  expect((await app.request("/api/health")).status).toBe(200);
  expect((await app.request("/api/health/ready")).status).toBe(503);
});

it("runs the SQL of a panel with its values apart", async () => {
  const { app, query } = setup();
  const ask = (body: unknown, headers: Record<string, string> = { "Content-Type": "application/json" }) =>
    app.request("/api/query", {
      method: "POST",
      headers: { ...basic("a:b"), ...headers },
      body: JSON.stringify(body),
    });
  const asked = { sql: "SELECT {p0:String}", params: { p0: { type: "String", value: "demo" } } };
  expect(await (await ask(asked)).json()).toEqual([{ n: 1 }]);
  expect(query).toHaveBeenCalledWith("SELECT {p0:String}", { p0: "demo" });
  // What a form of another site can send, with the password the browser remembers.
  expect((await ask(asked, { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await ask({ sql: "SELECT 1" })).status).toBe(400);
  expect((await ask({ sql: "SELECT 1", params: { p0: { value: { a: 1 } } } })).status).toBe(400);
  expect((await ask({ sql: "SELECT 1", params: { "x&readonly": { value: 1 } } })).status).toBe(400);
  expect(query).toHaveBeenCalledTimes(1);

  query.mockRejectedValueOnce(new ClickHouseError("Unknown identifier"));
  const wrong = await ask(asked);
  expect([wrong.status, await wrong.json()]).toEqual([400, { error: "Unknown identifier" }]);
  query.mockRejectedValueOnce(new TypeError("fetch failed http://secret-host"));
  const down = await ask(asked);
  expect([down.status, await down.text()]).toEqual([502, expect.not.stringContaining("secret-host")]);
});

it("hides the dashboards without credentials configured, and locks after wrong passwords", async () => {
  const path = "/api/config";
  expect((await setup(null).app.request(path)).status).toBe(404);
  const { app } = setup();
  const from = async (ip: string, headers = {}) =>
    (await app.request(path, { headers: { "cf-connecting-ip": ip, ...headers } })).status;
  for (let i = 0; i < 20; i++) expect(await from("1.1.1.1")).toBe(401);
  for (let i = 0; i < 10; i++) expect(await from("1.1.1.1", basic("a:wrong"))).toBe(401);
  expect(await from("1.1.1.1", basic("a:b"))).toBe(429);
  expect(await from("2.2.2.2", basic("a:b"))).toBe(200);
});

it("lets a token run queries, and nothing else", async () => {
  const query = vi.fn(() => Promise.resolve([{ n: 1 }]));
  const insert = vi.fn(() => Promise.resolve());
  const app = createApp({
    writer: {
      insert,
      ping: () => Promise.resolve(true),
      query: () => Promise.resolve([]),
      run: () => Promise.resolve(),
    },
    reader: { query: query as unknown as ClickHouse["query"] },
    keys: new Map(),
    config: { title: "Demo", locale: "fr" },
    tokens: new Set([hashKey("token")]),
    log: () => {},
  });
  const post = (path: string, token: string, type = "application/json") =>
    app.request(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": type },
      body: JSON.stringify({ sql: "SELECT 1", params: {} }),
    });
  expect(await (await post("/api/query", "token")).json()).toEqual([{ n: 1 }]);
  expect((await post("/api/import/demo/prod", "token", "application/x-ndjson")).status).toBe(403);
  expect((await app.request("/", { headers: { Authorization: "Bearer token" } })).status).toBe(403);
  // Without a password set, the pages do not exist.
  expect((await app.request("/")).status).toBe(404);
  for (let i = 0; i < 10; i++) expect((await post("/api/query", "wrong")).status).toBe(401);
  expect((await post("/api/query", "token")).status).toBe(429);
  expect(insert).not.toHaveBeenCalled();
});

it("marks a device for whoever is signed in, never for a token", async () => {
  const run = vi.fn(() => Promise.resolve());
  const insert = vi.fn(() => Promise.resolve());
  const app = createApp({
    writer: { insert, run, ping: () => Promise.resolve(true), query: () => Promise.resolve([]) },
    reader: { query: () => Promise.resolve([]) },
    keys: new Map(),
    config: { title: "Demo", locale: "fr" },
    admin: { user: "a", password: "b" },
    tokens: new Set([hashKey("token")]),
    log: () => {},
  });
  const ask = async (method: string, path: string, headers: Record<string, string> = basic("a:b")) =>
    (await app.request(`/api/devices/${path}`, { method, headers })).status;
  for (const method of ["PUT", "DELETE"]) {
    expect(await ask(method, "demo/device-1", { Authorization: "Bearer token" })).toBe(403);
    expect(await ask(method, "demo/device-1", {})).toBe(401);
    expect(await ask(method, "Not%20a%20name/device-1")).toBe(400);
    expect(await ask(method, "demo/x'y")).toBe(400);
  }
  expect(insert).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(await ask("PUT", "demo/device-1")).toBe(204);
  expect(insert).toHaveBeenCalledWith("own_devices", [{ project: "demo", device: "device-1" }], "");
  insert.mockRejectedValueOnce(new Error("away"));
  expect(await ask("PUT", "demo/device-1")).toBe(503);
  run.mockRejectedValueOnce(new Error("away"));
  expect(await ask("DELETE", "demo/device-1")).toBe(503);
});
