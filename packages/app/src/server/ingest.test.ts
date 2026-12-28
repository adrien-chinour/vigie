import type { Batch } from "@adrien-chinour/vigie/protocol";
import { expect, it } from "vitest";
import { fingerprint, firstFrame, hashKey, parseKeys, signature, toRows } from "./ingest.ts";

const NOW = Date.UTC(2026, 11, 27, 12);
const key = { project: "demo", env: "prod" };
const batch = (more: Partial<Batch>, t = NOW - 1000): Batch => ({
  id: "batch-1",
  sentAt: NOW,
  source: "browser",
  release: "1.0.0",
  signals: [{ t, kind: "event", name: "e" }],
  ...more,
});
const timeOf = (b: Batch) => Date.parse((toRows(b, key, NOW)[0] as { time: string }).time);

it("reads the keys, and refuses a malformed line at start", () => {
  const hash = hashKey("secret");
  expect(parseKeys(`demo:prod:${hash}, demo:staging:${hashKey("b")},`).get(hash)).toEqual(key);
  expect(parseKeys("").size).toBe(0);
  expect(() => parseKeys("demo:prod:secret")).toThrow('"demo:prod"');
});

it("corrects a wrong clock, and leaves the travel time", () => {
  expect(timeOf(batch({}))).toBe(NOW - 1000);
  const hour = 3_600_000;
  expect(timeOf(batch({ sentAt: NOW + hour }, NOW + hour - 1000))).toBe(NOW - 1000);
  expect(timeOf(batch({ sentAt: NOW - 500 }))).toBe(NOW - 1000);
});

it("bounds the time of a signal", () => {
  expect(timeOf(batch({}, NOW + 99_999_999))).toBe(NOW);
  expect(timeOf(batch({}, 0))).toBe(NOW - 7 * 86_400_000);
});

it("gives a signal its own session before the batch's", () => {
  const rows = toRows(
    batch({
      session: "session-batch",
      signals: [
        { t: NOW, kind: "log", name: "a", session: "session-own" },
        { t: NOW, kind: "log", name: "b" },
      ],
    }),
    key,
    NOW,
  );
  expect(rows).toMatchObject([{ session: "session-own" }, { session: "session-batch" }]);
});

it("blanks what changes from one message to the next", () => {
  expect(signature("Failed https://x.test/a?b=1 after 1200 ms, id 9f8e7d6c5b")).toBe(
    "Failed <url> after # ms, id <hex>",
  );
});

it("finds the project's first frame in each browser's format", () => {
  const chrome = `Error: x
    at Module.run (node:internal/modules/run:1:2)
    at dep (/app/node_modules/dep/index.js:1:2)
    at loop (https://demo.test/assets/index-a1B2c3D4.js:12:34)`;
  const firefox = "loop@https://demo.test/assets/index-ZZZZZZZZ.js:99:1\n";
  expect(firstFrame(chrome)).toBe("loop@index-<hash>.js");
  expect(firstFrame(firefox)).toBe(firstFrame(chrome));
  expect(firstFrame("nothing useful")).toBe("");
});

it("groups the same error across values and releases, and only that one", () => {
  const at = (line: number, hash: string) => `Error\n    at loop (https://x.test/index-${hash}.js:${line}:1)`;
  const first = fingerprint("Error", "slot 12 is full", at(10, "aaaaaaaa"));
  expect(fingerprint("Error", "slot 7 is full", at(99, "bbbbbbbb"))).toBe(first);
  expect(fingerprint("TypeError", "slot 12 is full", at(10, "aaaaaaaa"))).not.toBe(first);
});
