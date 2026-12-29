import { createContext, useContext, useEffect, useState } from "react";
import type { PublicConfig } from "../config.ts";
import type { Format } from "./format.ts";
import type { Period, View } from "./location.ts";
import { href } from "./location.ts";
import type { Messages } from "./messages.ts";
import type { Compiled, Scope, Sql } from "./sql.ts";
import { compile } from "./sql.ts";

export interface Destination {
  project?: string;
  /** Name of a dashboard; the first one of the project without it. */
  dashboard?: string;
  session?: string;
  env?: string;
  release?: string;
  period?: Period;
  /** Counts one's own devices too. */
  mine?: boolean;
  /** Variables of the dashboard. Those of the current one are kept when the link stays on it. */
  vars?: Record<string, string>;
}

export interface Vigie {
  config: PublicConfig;
  messages: Messages;
  format: Format;
  view: View;
  /** Project, environment, release and period on screen, as the queries receive them. */
  scope: Scope;
  /** Address of another place, keeping the period and the rest. */
  link: (to: Destination) => string;
}

export function createLink(view: View): Vigie["link"] {
  return ({ dashboard, vars, ...to }) => {
    const moved = to.project !== undefined && to.project !== view.project;
    const left = moved || dashboard !== undefined || to.session !== undefined;
    return href({
      ...view,
      ...(moved ? { env: "prod", release: "", mine: false } : {}),
      ...to,
      session: to.session ?? (left ? "" : view.session),
      slug: left ? (dashboard ?? "") : view.slug,
      vars: vars ?? (left ? {} : view.vars),
    });
  };
}

export const VigieContext = createContext<Vigie | null>(null);
/** What surrounds a dashboard: its scope, the formats and texts of the language, and links. */
export function useVigie(): Vigie {
  const vigie = useContext(VigieContext);
  if (!vigie) throw new Error("useVigie: only inside a dashboard");
  return vigie;
}

export interface Result<Row> {
  /** Undefined until the first answer. */
  rows: Row[] | undefined;
  /** Why the last reading failed. The previous rows, if any, stay. */
  error: string;
  compiled: Compiled | undefined;
}

export async function runQuery<Row>(query: Compiled, signal?: AbortSignal): Promise<Row[]> {
  const res = await fetch("/api/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    const { error = "" } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error || `HTTP ${res.status}`);
  }
  return (await res.json()) as Row[];
}

/** Runs a query in a given scope, and again when the scope moves. */
export function useScopedQuery<Row>(query: Sql<Row> | undefined, scope: Scope): Result<Row> {
  const compiled = query && compile(query, scope);
  const body = compiled ? JSON.stringify(compiled) : "";
  // The question without the clock: a refresh asks the same one, and keeps the rows on screen meanwhile.
  const question = query ? JSON.stringify(compile(query, { ...scope, since: 0, until: 1 })) : "";
  const [state, setState] = useState<{ question: string; rows: Row[] | undefined; error: string }>({
    question: "",
    rows: undefined,
    error: "",
  });
  useEffect(() => {
    if (!body) return;
    const abort = new AbortController();
    runQuery<Row>(JSON.parse(body) as Compiled, abort.signal)
      .then((rows) => setState({ question, rows, error: "" }))
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        const error = e instanceof Error ? e.message : String(e);
        setState((s) => ({ question, rows: s.question === question ? s.rows : undefined, error }));
      });
    return () => abort.abort();
  }, [body, question]);
  const current = state.question === question;
  return { rows: current ? state.rows : undefined, error: current ? state.error : "", compiled };
}

/** Rows of a query, for a component that is not a panel. */
export function useRows<Row>(query: Sql<Row> | undefined): Result<Row> {
  return useScopedQuery(query, useVigie().scope);
}
