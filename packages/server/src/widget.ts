/** What a widget may show, as the page that makes one and the server that serves it both know it. */
import type { Param } from "./client/sql.ts";

export const PERIODS = {
  "1h": { ms: 3_600_000, step: 120 },
  "24h": { ms: 86_400_000, step: 3_600 },
  "7d": { ms: 7 * 86_400_000, step: 21_600 },
  "30d": { ms: 30 * 86_400_000, step: 86_400 },
  "90d": { ms: 90 * 86_400_000, step: 3 * 86_400 },
} as const;
export type Period = keyof typeof PERIODS;

/** `value`: one figure. `series`: amounts over time. `names`: amounts by name. `rows`: anything else. */
export const KINDS = ["value", "series", "names", "rows"] as const;
export const UNITS = ["count", "percent", "duration"] as const;

export interface WidgetPanel {
  title: string;
  kind: (typeof KINDS)[number];
  /** Compiled, its clock left open: `since` and `until` are set at each reading. */
  sql: string;
  params: Record<string, { value: Param }>;
  /** Name and type of what it returns. */
  columns: Record<string, string>;
  unit?: (typeof UNITS)[number];
  /** A unit of the dashboard's own, shown by a figure written with it. */
  example?: { value: number; text: string };
  /** Names on screen of the columns. */
  labels?: Record<string, string>;
  /** Names on screen of what the first column holds. */
  names?: Record<string, string>;
  /** What a slice of time without a row is worth. */
  none?: 0 | null;
}

export interface WidgetSpec {
  title: string;
  project: string;
  period: Period;
  /** Address of the dashboard, from the root. */
  path: string;
  panels: WidgetPanel[];
}

export interface Widget {
  id: string;
  title: string;
  project: string;
  period: Period;
  at: number;
  /** The page to open on a phone. */
  url: string;
  prompt: string;
}

export const PANELS = 8;
