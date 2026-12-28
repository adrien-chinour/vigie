import { expect, it } from "vitest";
import { FEW, verdictOf } from "./questions.ts";

it.each([
  ["web_vital_lcp", 2500, 4000],
  ["web_vital_inp", 200, 500],
  ["web_vital_cls", 0.1, 0.25],
] as const)("judges %s, a value on the limit staying in the better class", (name, good, poor) => {
  const at = (p75: number) => verdictOf({ name, p75, count: FEW });
  expect(at(0)).toBe("good");
  expect(at(good)).toBe("good");
  expect(at(good + 0.001)).toBe("improve");
  expect(at(poor)).toBe("improve");
  expect(at(poor + 0.001)).toBe("poor");
});

it("judges nothing from less than twenty measures", () => {
  expect(verdictOf({ name: "web_vital_lcp", p75: 9000, count: 19 })).toBe("few");
  expect(verdictOf({ name: "web_vital_lcp", p75: 9000, count: 20 })).toBe("poor");
});
