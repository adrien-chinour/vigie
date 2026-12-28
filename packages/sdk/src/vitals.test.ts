import { expect, it } from "vitest";
import { interactionDelay, shiftScore } from "./vitals.ts";

it("scores the worst group of close layout shifts, ignoring those the user caused", () => {
  const score = shiftScore();
  const shift = (startTime: number, value: number, hadRecentInput = false) =>
    score({ startTime, value, hadRecentInput });
  shift(100, 0.1);
  expect(shift(600, 0.1)).toBeCloseTo(0.2);
  expect(shift(700, 5, true)).toBeCloseTo(0.2);
  expect(shift(5000, 0.05)).toBeCloseTo(0.2);
});

it("takes the slowest interaction, minus one outlier per 50", () => {
  expect(interactionDelay([])).toBeUndefined();
  expect(interactionDelay([40, 300, 80])).toBe(300);
  expect(interactionDelay([900, ...Array<number>(60).fill(50)])).toBe(50);
});
