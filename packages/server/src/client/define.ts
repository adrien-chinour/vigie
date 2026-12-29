import type { ReactNode } from "react";
import type { Label } from "./messages.ts";
import type { Sql } from "./sql.ts";

interface Base {
  label: Label;
}
/** One value among several. */
export interface Select extends Base {
  kind: "select";
  /** The choices, or a query whose first column gives them. */
  options: readonly string[] | Sql<unknown>;
  /** Name of the empty choice, "" in the dashboard. */
  all?: Label;
}
export interface Text extends Base {
  kind: "text";
}
export interface Toggle extends Base {
  kind: "toggle";
}
export type Variable = Select | Text | Toggle;
export type Variables = Record<string, Variable>;
export type Values<V extends Variables> = { [K in keyof V]: V[K] extends Toggle ? boolean : string };

export const select = (label: Label, options: Select["options"], all?: Label): Select => ({
  kind: "select",
  label,
  options,
  ...(all ? { all } : {}),
});
export const text = (label: Label): Text => ({ kind: "text", label });
export const toggle = (label: Label): Toggle => ({ kind: "toggle", label });

export interface Dashboard<V extends Variables = Variables> {
  title: Label;
  /** One project, or "*" for every project. Without it the dashboard stands above the projects. */
  project?: string;
  /** Place in the menu, lowest first. 100 by default. */
  order?: number;
  /** Counts every device, one's own included, and does not offer to choose. */
  everyone?: boolean;
  /** What the viewer can choose, kept in the address. */
  variables?: V;
  /** A React component: hooks are allowed. */
  render: (values: Values<V>) => ReactNode;
}

const MARK = Symbol.for("vigie.dashboard");

export const defineDashboard = <const V extends Variables = Record<never, never>>(
  dashboard: Dashboard<V>,
): Dashboard => ({ ...dashboard, [MARK]: true }) as unknown as Dashboard;

export const isDashboard = (x: unknown): x is Dashboard => typeof x === "object" && x !== null && MARK in x;

/** Reads the values of a dashboard from the address. */
export function valuesOf(variables: Variables | undefined, vars: Record<string, string>): Values<Variables> {
  return Object.fromEntries(
    Object.entries(variables ?? {}).map(([name, v]) => [
      name,
      v.kind === "toggle" ? name in vars : (vars[name] ?? ""),
    ]),
  ) as Values<Variables>;
}
