import { expect, it } from "vitest";
import { InvalidBatch, LIMITS, parseBatch } from "./protocol.ts";

const envelope = { id: "batch-1", sentAt: 1000, source: "browser", release: "1.0.0" };
const event = { t: 900, kind: "event", name: "building_placed" };
const parse = (signals: unknown[], more = {}) => parseBatch({ ...envelope, signals, ...more });

it("keeps a valid batch as it is", () => {
  const signal = { ...event, data: { type: "port", level: 2, first: true } };
  expect(parse([signal], { device: "device-1", session: "session-1" })).toEqual({
    ...envelope,
    device: "device-1",
    session: "session-1",
    signals: [signal],
  });
});

it("drops the invalid signals and keeps the others", () => {
  const bad = [
    null,
    "x",
    {},
    { ...event, kind: "other" },
    { ...event, t: "900" },
    { ...event, name: "" },
    { ...event, name: "a\nb" },
    { ...event, name: "x".repeat(LIMITS.name + 1) },
    { t: 1, kind: "metric", name: "fps" },
    { t: 1, kind: "span", name: "GET /", value: Number.NaN },
  ];
  expect(parse([...bad, event]).signals).toEqual([event]);
});

it("cuts long texts, and drops nested data and odd keys", () => {
  const [signal] = parse([
    {
      ...event,
      message: "m".repeat(9999),
      stack: "s".repeat(99_999),
      data: { long: "x".repeat(999), nested: { a: 1 }, list: [1], none: null, "bad key": 1, ok: 1 },
    },
  ]).signals;
  expect(signal?.message).toHaveLength(LIMITS.message);
  expect(signal?.stack).toHaveLength(LIMITS.stack);
  expect(signal?.data).toEqual({ long: "x".repeat(LIMITS.text), ok: 1 });
});

it("bounds the number of keys", () => {
  const data = Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`k${i}`, i]));
  expect(Object.keys(parse([{ ...event, data }]).signals[0]?.data ?? {})).toHaveLength(LIMITS.keys);
});

it.each([
  ["not an object", null],
  ["no id", { ...envelope, id: undefined, signals: [] }],
  ["an unknown source", { ...envelope, source: "phone", signals: [] }],
  ["a release with spaces", { ...envelope, release: "1 0", signals: [] }],
  ["too many signals", { ...envelope, signals: Array(LIMITS.signals + 1).fill(event) }],
  ["a malformed device", { ...envelope, device: "a b", signals: [] }],
])("refuses an envelope with %s", (_, batch) => {
  expect(() => parseBatch(batch)).toThrow(InvalidBatch);
});

it("leaves no half of an emoji, cut here or by an SDK already published", () => {
  const long = (max: number) => `${"x".repeat(max - 1)}🌊`;
  const [cutHere, cutThere] = parse([
    {
      ...event,
      message: long(LIMITS.message),
      stack: long(LIMITS.stack),
      data: { text: long(LIMITS.text), ok: 1 },
    },
    { ...event, name: "a\ud83c", message: "b\ud83c", stack: "c\udf0a", data: { text: "d\ud83c" } },
  ]).signals;
  expect(cutHere).toEqual({
    ...event,
    message: "x".repeat(LIMITS.message - 1),
    stack: "x".repeat(LIMITS.stack - 1),
    data: { text: "x".repeat(LIMITS.text - 1), ok: 1 },
  });
  expect(cutThere?.name).toMatch(/^a/);
  expect(JSON.stringify(cutThere)).not.toMatch(/\\ud/);
});
