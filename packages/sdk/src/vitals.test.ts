import { afterEach, expect, it, vi } from "vitest";
import { interactionDelay, shiftScore, watchVitals } from "./vitals.ts";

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

afterEach(() => void vi.unstubAllGlobals());

/** A browser that knows some measures. Asked for another one, it says nothing, or throws as the older ones did. */
function browser(supportedEntryTypes: string[], shifts: number[] = [], strict = false, late: number[] = []) {
  const entries = (values: number[]) =>
    values.map((value, i) => ({ value, startTime: i, hadRecentInput: false }));
  class Observer {
    static supportedEntryTypes = supportedEntryTypes;
    private readonly read: (list: { getEntries: () => object[] }) => void;
    constructor(read: Observer["read"]) {
      this.read = read;
    }
    observe({ type }: { type: string }) {
      if (strict && !supportedEntryTypes.includes(type)) throw new TypeError(type);
      if (type !== "layout-shift" || !shifts.length) return;
      this.read({ getEntries: () => entries(shifts) });
    }
    takeRecords() {
      return supportedEntryTypes[0] === "layout-shift" ? entries(late) : [];
    }
    disconnect() {}
  }
  vi.stubGlobal("PerformanceObserver", Observer);
  const said: [string, number][] = [];
  watchVitals((name, value) => said.push([name, value]))();
  return said;
}

it("says 0 of a page that did not move, and nothing where it is not measured", () => {
  expect(browser(["layout-shift"])).toEqual([["web_vital_cls", 0]]);
  expect(browser(["layout-shift"], [0.1, 0.05])).toEqual([["web_vital_cls", 0.15]]);
  // Measured, but not said yet when the page is hidden.
  expect(browser(["layout-shift"], [], false, [0.3])).toEqual([["web_vital_cls", 0.3]]);
  expect(browser(["largest-contentful-paint"])).toEqual([]);
  expect(browser([], [], true)).toEqual([]);
  vi.stubGlobal("PerformanceObserver", undefined);
  const report = vi.fn<(name: string, value: number) => void>();
  watchVitals(report)();
  expect(report).not.toHaveBeenCalled();
});
