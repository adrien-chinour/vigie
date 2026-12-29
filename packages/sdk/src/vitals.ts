interface Shift extends PerformanceEntry {
  value: number;
  hadRecentInput: boolean;
}
interface Interaction extends PerformanceEntry {
  interactionId?: number;
}

/** Layout shifts add up while they follow each other closely: the score is the worst such group. */
export function shiftScore(): (entry: Pick<Shift, "value" | "hadRecentInput" | "startTime">) => number {
  let worst = 0;
  let sum = 0;
  let first = 0;
  let last = 0;
  return ({ value, hadRecentInput, startTime }) => {
    if (hadRecentInput) return worst;
    if (sum && startTime - last < 1000 && startTime - first < 5000) sum += value;
    else {
      sum = value;
      first = startTime;
    }
    last = startTime;
    worst = Math.max(worst, sum);
    return worst;
  };
}

/** Slowest interaction, one slow outlier being ignored for every 50 interactions. */
export function interactionDelay(durations: Iterable<number>): number | undefined {
  const sorted = [...durations].sort((a, b) => b - a);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))];
}

/** Watches the Core Web Vitals. The function returned reports them, once: call it when the page is hidden. */
export function watchVitals(report: (name: string, value: number) => void): () => void {
  let lcp: number | undefined;
  let cls: number | undefined;
  const interactions = new Map<number, number>();
  const score = shiftScore();
  const observe = (
    type: string,
    read: (entry: PerformanceEntry) => void,
    options = {},
  ): (() => void) | null => {
    try {
      // Some browsers say nothing of a type they do not know.
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) return null;
      const observer = new PerformanceObserver((list) => list.getEntries().forEach(read));
      observer.observe({ type, buffered: true, ...options });
      return () => {
        // Measured, but not said yet.
        observer.takeRecords().forEach(read);
        observer.disconnect();
      };
    } catch {
      // Not measured by this browser.
      return null;
    }
  };
  const observers = [
    observe("largest-contentful-paint", (e) => (lcp = e.startTime)),
    observe("layout-shift", (e) => (cls = score(e as Shift))),
    observe(
      "event",
      (e) => {
        const id = (e as Interaction).interactionId;
        if (id) interactions.set(id, Math.max(interactions.get(id) ?? 0, e.duration));
      },
      { durationThreshold: 40 },
    ),
  ];
  // No shift is a measure too: without it, only the pages that moved would count.
  if (observers[1]) cls ??= 0;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    for (const stop of observers) stop?.();
    const inp = interactionDelay(interactions.values());
    if (lcp !== undefined) report("web_vital_lcp", Math.round(lcp));
    if (cls !== undefined) report("web_vital_cls", Math.round(cls * 1000) / 1000);
    if (inp !== undefined) report("web_vital_inp", Math.round(inp));
  };
}
