import { expect, it, vi } from "vitest";
import { createApp } from "./app.ts";
import { readImport } from "./import.ts";

const NOW = Date.UTC(2026, 11, 28);
const RECEIVED = Date.UTC(2026, 10, 2, 10);
const key = { project: "demo", env: "prod" };
const line = (change: object = {}): string =>
  JSON.stringify({
    received_at: RECEIVED,
    t: RECEIVED - 60_000,
    kind: "event",
    name: "death",
    source: "browser",
    release: "0.3.0",
    device: "device-1",
    session: "session-1",
    data: { x: 12.5 },
    ...change,
  });

it("keeps the dates of a history", () => {
  const { rows, refused } = readImport(line(), key, NOW);
  expect(refused).toEqual([]);
  expect(rows).toMatchObject([
    {
      ...key,
      name: "death",
      release: "0.3.0",
      device: "device-1",
      received_at: new Date(RECEIVED).toISOString(),
      time: new Date(RECEIVED - 60_000).toISOString(),
      data: { x: 12.5 },
    },
  ]);
});

it("says which lines it refuses, and why, without losing the others", () => {
  const text = [
    line(),
    "{",
    line({ received_at: NOW + 1 }),
    line({ kind: "metric" }),
    "",
    line({ device: "?" }),
    line(),
  ].join("\n");
  const { rows, refused } = readImport(text, key, NOW);
  expect(rows).toHaveLength(2);
  expect(refused).toEqual([
    { line: 2, reason: "not JSON" },
    { line: 3, reason: "received_at" },
    { line: 4, reason: "signal" },
    { line: 6, reason: "device" },
  ]);
});

const appWith = (insert: () => Promise<void>) =>
  createApp({
    writer: { insert, ping: async () => true, query: async () => [], run: async () => {} },
    reader: { query: async () => [] },
    keys: new Map(),
    config: { title: "Vigie", locale: "en" },
    admin: { user: "a", password: "b" },
    now: () => NOW,
    log: () => {},
  });
const post = (app: ReturnType<typeof appWith>, path: string, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers, body: line() });
const signedIn = { Authorization: `Basic ${btoa("a:b")}` };
const ndjson = { "Content-Type": "application/x-ndjson" };

it("imports only for whoever is signed in, from no other site, into a valid place", async () => {
  const insert = vi.fn(async () => {});
  const app = appWith(insert);
  expect((await post(app, "/api/import/demo/prod", ndjson)).status).toBe(401);
  expect(
    (await post(app, "/api/import/demo/prod", { ...signedIn, "Content-Type": "text/plain" })).status,
  ).toBe(415);
  expect((await post(app, "/api/import/De%20mo/prod", { ...signedIn, ...ndjson })).status).toBe(400);
  expect(insert).not.toHaveBeenCalled();
  const res = await post(app, "/api/import/demo/prod", { ...signedIn, ...ndjson });
  expect(await res.json()).toEqual({ accepted: 1, refused: [] });
  expect(insert).toHaveBeenCalledOnce();
});

it("says to try again when the database does not answer", async () => {
  const app = appWith(async () => Promise.reject(new Error("down")));
  expect((await post(app, "/api/import/demo/prod", { ...signedIn, ...ndjson })).status).toBe(503);
});
