import type { ReactNode } from "react";
import { createContext, useContext, useEffect } from "react";
import type { WidgetPanel } from "../widget.ts";
import type { Scope, Sql } from "./sql.ts";
import { compile } from "./sql.ts";

/** What a panel says of its rows, for a widget to show them too. */
export interface Shared extends Pick<WidgetPanel, "kind" | "unit" | "labels" | "none"> {
  write?: (value: number) => string;
  name?: ((value: string) => string) | undefined;
}
interface Entry {
  title: string;
  query: Sql<unknown>;
  rows: readonly object[];
  shared: Shared;
}

/** The panels on screen a widget may take. */
export class Shares {
  private readonly entries = new Map<object, Entry>();

  set(key: object, entry: Entry): void {
    this.entries.set(key, entry);
  }
  delete(key: object): void {
    this.entries.delete(key);
  }
  panels(scope: Scope): WidgetPanel[] {
    return [...this.entries.values()].flatMap((entry) => panelOf(entry, scope) ?? []);
  }
}
export const SharedContext = createContext<Shares | null>(null);

export function useShared(
  title: ReactNode,
  query: Sql<unknown>,
  rows: readonly unknown[] | undefined,
  shared: Shared | undefined,
): void {
  const shares = useContext(SharedContext);
  useEffect(() => {
    if (!shares || !shared || typeof title !== "string") return;
    const key = {};
    shares.set(key, { title, query, rows: (rows ?? []) as object[], shared });
    return () => shares.delete(key);
  });
}

export function panelOf({ title, query, rows, shared }: Entry, scope: Scope): WidgetPanel | undefined {
  const { sql, params } = compile(query, scope);
  // A query that took the clock as a value would show this moment for ever.
  if (
    Object.entries(params).some(
      ([key, { value }]) => key.startsWith("p") && (value === scope.since || value === scope.until),
    )
  )
    return undefined;
  const { kind, unit, labels, none, write, name } = shared;
  const columns = Object.entries(rows[0] ?? {}) as [string, unknown][];
  const figure = columns.find(([column, value]) => column !== "t" && typeof value === "number")?.[1];
  const firsts = name ? rows.map((row) => String(Object.values(row)[0])) : [];
  return {
    title,
    kind,
    sql,
    params: Object.fromEntries(Object.entries(params).map(([key, { value }]) => [key, { value }])),
    columns: Object.fromEntries(
      columns.map(([column, value]) => [column, value === null ? "null" : typeof value]),
    ),
    ...(unit ? { unit } : {}),
    ...(write && typeof figure === "number" ? { example: { value: figure, text: write(figure) } } : {}),
    ...(labels && Object.keys(labels).length ? { labels } : {}),
    ...(name && firsts.length
      ? { names: Object.fromEntries(firsts.map((first) => [first, name(first)])) }
      : {}),
    ...(none === undefined ? {} : { none }),
  };
}
