import { expect, it, vi } from "vitest";
import type { ClickHouse } from "./clickhouse.ts";
import { fingerprint } from "./ingest.ts";
import { Budget, Maps, parseMap } from "./maps.ts";

// Columns 0 and 10 of the only line: line 2 of game.ts, then line 1 of a library.
const map = JSON.stringify({
  version: 3,
  sources: ["../../src/game.ts", "../../node_modules/.pnpm/three@1/node_modules/three/src/a.js"],
  sourcesContent: ["const a = 1;\n  return hull.of(ship);\n", null],
  names: [],
  mappings: "AACE,UCDF",
});
function setup(rows: object[] = [{ map }]) {
  let time = 0;
  const query = vi.fn(() => Promise.resolve(rows));
  const insert = vi.fn(() => Promise.resolve());
  const maps = new Maps({ query: query as unknown as ClickHouse["query"], insert }, () => time);
  return { maps, query, insert, later: (ms: number) => (time += ms) };
}
const url = "https://game.test/assets/index-abc12345.js";

it("gives the lines of the sources, with their code, whatever the browser", async () => {
  const { maps, query } = setup();
  const read = [
    "    at repair (src/game.ts:2:3)",
    "        > return hull.of(ship);",
    "    at node_modules/three/src/a.js:1:1",
  ].join("\n");
  expect(
    await maps.read("game", "1", `TypeError: x\n    at Xe.repair (${url}:1:3)\n    at ${url}:1:12`),
  ).toBe(`TypeError: x\n${read}`);
  expect(await maps.read("game", "1", `repair@${url}:1:3\nb@${url}:1:12`)).toBe(read);
  expect(query).toHaveBeenCalledTimes(1);
});

it("gives one group to an error, built twice", async () => {
  const { maps } = setup();
  const of = async (stack: string) => fingerprint("TypeError", "x", await maps.read("game", "1", stack));
  expect(await of(`TypeError: x\n    at ab (${url}:1:3)`)).toBe(
    await of(`TypeError: x\n    at zt (${url.replace("abc12345", "zzz99999")}:1:5)`),
  );
});

it("leaves a stack without a map, and looks again later or when the map comes", async () => {
  const { maps, query, later } = setup([]);
  const stack = `Error: x\n    at a (${url}:1:3)\n    at native`;
  expect(await maps.read("game", "1", stack)).toBe(stack);
  await maps.read("game", "1", stack);
  expect(query).toHaveBeenCalledTimes(1);
  later(60_000);
  await maps.read("game", "1", stack);
  expect(query).toHaveBeenCalledTimes(2);
  await maps.keep("game", "1", "index-abc12345.js", map);
  await maps.read("game", "1", stack);
  expect(query).toHaveBeenCalledTimes(3);
});

it("shows a long line of code without half of an emoji", async () => {
  const line = `${"x".repeat(159)}🌊`;
  const { maps } = setup([{ map: map.replace("  return hull.of(ship);", line) }]);
  const read = await maps.read("game", "1", `Error: x\n    at a (${url}:1:3)`);
  expect(read.split("\n").at(-1)).toBe(`        > ${"x".repeat(159)}`);
});

it("refuses what is not a source map", () => {
  for (const wrong of ["null", "{}", '{"version":3}', "x"]) expect(() => parseMap(wrong)).toThrow();
});

const frames = (count: number, file: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => `    at https://game.test/assets/${file(i)}:1:3`);

it("looks for a few files only in a batch, and leaves the other lines as they are", async () => {
  const { maps, query } = setup([]);
  const budget = new Budget();
  for (let n = 0; n < 5; n++) {
    const stack = frames(40, (i) => `f${n}-${i}.js`).join("\n");
    expect(await maps.read("game", "1", stack, budget)).toBe(stack);
  }
  expect(query.mock.calls.length).toBeLessThanOrEqual(10);
  // Another batch has its own.
  await maps.read("game", "1", frames(1, () => "other.js")[0]!, new Budget());
  expect(query.mock.lastCall).toEqual([expect.any(String), expect.objectContaining({ file: "other.js" })]);
});

it("does not read again and again more maps than it keeps", async () => {
  const { maps, query } = setup();
  const lines = frames(48, (i) => `f${i % 4}.js`);
  const read = (await maps.read("game", "1", lines.join("\n"))).split("\n").filter((l) => !l.includes(">"));
  expect(query.mock.calls.length).toBeLessThanOrEqual(10);
  expect(read).toHaveLength(48);
  expect(read[0]).toBe("    at src/game.ts:2:3");
  // Those it could not translate any more came through unchanged.
  const left = read.filter((l) => !l.includes("src/game.ts"));
  expect(left.length).toBeGreaterThan(0);
  expect(lines).toEqual(expect.arrayContaining(left));
});

it("translates the top of an endless stack, and a bounded number of lines in a batch", async () => {
  const { maps } = setup();
  const budget = new Budget();
  const translated = async () => {
    const read = await maps.read("game", "1", frames(200, () => "f.js").join("\n"), budget);
    return read.split("\n").filter((l) => l.includes("src/game.ts")).length;
  };
  expect(await translated()).toBe(50);
  let all = 50;
  for (let i = 0; i < 30; i++) all += await translated();
  expect(all).toBe(500);
});
