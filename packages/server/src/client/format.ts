import type { Locale } from "../config.ts";
import { MESSAGES } from "./messages.ts";

export interface Format {
  count: (n: number) => string;
  /** Short, for an axis: 12 k. */
  compact: (n: number) => string;
  /** Signed: +12 %. */
  change: (ratio: number) => string;
  percent: (ratio: number) => string;
  duration: (ms: number) => string;
  /** Finer than `duration`: 2.5 s. */
  timing: (ms: number) => string;
  /** Without a unit, small: 0.104. */
  score: (n: number) => string;
  clock: (t: number) => string;
  date: (t: number) => string;
  moment: (t: number) => string;
  ago: (t: number, now: number) => string;
}

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
  // Past a day the minutes say nothing more.
  const minutes = s < 86_400 ? Math.floor((s % 3600) / 60) : 0;
  return minutes ? `${Math.floor(s / 3600)} h ${minutes} min` : `${Math.floor(s / 3600)} h`;
}

export function createFormat(locale: Locale): Format {
  const m = MESSAGES[locale];
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const tenths = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const score = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const change = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
    signDisplay: "exceptZero",
  });
  const date = (options: Intl.DateTimeFormatOptions): ((t: number) => string) => {
    const format = new Intl.DateTimeFormat(locale, options);
    return (t) => format.format(t);
  };
  return {
    count: (n) => number.format(n),
    compact: (n) => compact.format(n),
    change: (n) => change.format(n),
    percent: (n) => percent.format(n),
    duration,
    timing(ms) {
      if (ms < 999.5) return `${ms < 10 ? tenths.format(ms) : Math.round(ms)} ms`;
      return ms < 59_995 ? `${number.format(ms / 1000)} s` : duration(ms);
    },
    score: (n) => score.format(n),
    clock: date({ hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    date: date({ day: "numeric", month: "short" }),
    moment: date({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
    ago(t, now) {
      const s = Math.max(0, Math.round((now - t) / 1000));
      if (s < 60) return m.now;
      if (s < 3600) return m.minutesAgo(Math.floor(s / 60));
      if (s < 86_400) return m.hoursAgo(Math.floor(s / 3600));
      return m.daysAgo(Math.floor(s / 86_400));
    },
  };
}

/** Start of every time slice of the period. Slices start on multiples of `step`, in UTC, like the database's. */
export function slices(since: number, until: number, step: number): number[] {
  const ms = step * 1000;
  const out: number[] = [];
  for (let t = Math.floor(since / ms) * ms; t < until; t += ms) out.push(t);
  return out;
}

/** Rows as a CSV file. */
export function toCsv(rows: readonly object[]): string {
  const columns = Object.keys(rows[0] ?? {});
  const cell = (value: unknown): string => {
    let text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
    // Anybody's browser may have sent this text: a spreadsheet must not run it as a formula.
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns, ...rows.map((r) => columns.map((c) => (r as Record<string, unknown>)[c]))]
    .map((line) => line.map(cell).join(","))
    .join("\r\n");
}
