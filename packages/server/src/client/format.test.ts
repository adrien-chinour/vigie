import { expect, it } from "vitest";
import { createFormat, duration, slices, toCsv } from "./format.ts";

it("writes durations and ages", () => {
  expect([12, 4000, 61_000, 120_000, 3_600_000, 5_400_000].map(duration)).toEqual([
    "12 ms",
    "4 s",
    "1 min 1 s",
    "2 min",
    "1 h",
    "1 h 30 min",
  ]);
  expect(createFormat("fr").ago(0, 7_200_000)).toBe("il y a 2 h");
  expect(createFormat("en").ago(0, 30_000)).toBe("just now");
});

it("keeps what matters of a time that is measured", () => {
  const write = (locale: "en" | "fr") =>
    [0, 0.44, 9.96, 12.4, 999.6, 2500, 4004, 61_000].map(createFormat(locale).timing);
  expect(write("en")).toEqual(["0 ms", "0.4 ms", "10 ms", "12 ms", "1 s", "2.5 s", "4 s", "1 min 1 s"]);
  expect(write("fr")[5]).toBe("2,5 s");
});

it("lists every slice of the period", () => {
  expect(slices(30_000, 150_000, 60)).toEqual([0, 60_000, 120_000]);
});

it("exports rows a spreadsheet cannot run", () => {
  const rows = [
    { a: 1, b: 'say "hi", ok' },
    { a: -2, b: "=HYPERLINK(1)" },
    { a: null, b: "x" },
  ];
  expect(toCsv(rows)).toBe('a,b\r\n1,"say ""hi"", ok"\r\n-2,\'=HYPERLINK(1)\r\nnull,x');
});
