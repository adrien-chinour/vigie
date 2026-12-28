/** What a dashboard can use. Everything exported here is a contract: a break changes the major version. */
export { defineDashboard, select, text, toggle } from "./define.ts";
export type { Dashboard, Variable, Variables } from "./define.ts";
export { bucket, compile, filters, history, period, sql } from "./sql.ts";
export type { Compiled, Param, Scope, Sql } from "./sql.ts";
export {
  BarList,
  Frame,
  Funnel,
  Grid,
  Heatmap,
  Histogram,
  Logs,
  Panel,
  Stat,
  Stats,
  Table,
  TimeSeries,
} from "./panels.tsx";
export type { Column, PanelProps, Unit } from "./panels.tsx";
export { Data, Figure, Link } from "./parts.tsx";
export { useRows, useVigie } from "./context.ts";
export type { Destination, Result, Vigie } from "./context.ts";
export type { Format } from "./format.ts";
export type { Label, Messages } from "./messages.ts";
export { signalColumns } from "./signals.tsx";
export type { SignalRow } from "./signals.tsx";
