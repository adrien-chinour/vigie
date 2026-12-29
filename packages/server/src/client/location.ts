import { useSyncExternalStore } from "react";
import type { Period } from "../widget.ts";
import { PERIODS } from "../widget.ts";

export type { Period } from "../widget.ts";
export { PERIODS } from "../widget.ts";

/** The whole state of the screen is in the address: a view is shared by its link. */
export interface View {
  /** Empty above the projects. */
  project: string;
  /** Dashboard; empty for the first one. */
  slug: string;
  /** Session looked at, instead of a dashboard. */
  session: string;
  env: string;
  period: Period;
  release: string;
  /** Counts one's own devices too. */
  mine: boolean;
  /** Variables of the dashboard. */
  vars: Record<string, string>;
}

const VAR = "var-";

export function parse(url: URL): View {
  const [area = "", ...rest] = url.pathname
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  const inProject = area === "p" && rest.length > 0;
  const path = inProject ? rest.slice(1) : area === "d" ? rest : area ? [area, ...rest] : [];
  const q = url.searchParams;
  const period = q.get("period") ?? "";
  const session = inProject && path[0] === "session" ? (path[1] ?? "") : "";
  return {
    project: inProject ? rest[0]! : "",
    slug: session ? "" : path.join("/"),
    session,
    env: q.get("env") ?? "prod",
    period: Object.hasOwn(PERIODS, period) ? (period as Period) : "24h",
    release: q.get("release") ?? "",
    mine: q.has("mine"),
    vars: Object.fromEntries(
      [...q].filter(([k]) => k.startsWith(VAR)).map(([k, v]) => [k.slice(VAR.length), v]),
    ),
  };
}

export function href({ project, slug, session, env, period, release, mine, vars }: View): string {
  const parts = [
    ...(project ? ["p", project] : slug ? ["d"] : []),
    ...(session ? ["session", session] : slug.split("/")),
  ];
  const q = new URLSearchParams();
  if (project && env !== "prod") q.set("env", env);
  if (period !== "24h") q.set("period", period);
  if (project && release) q.set("release", release);
  if (project && mine) q.set("mine", "1");
  for (const [name, value] of Object.entries(vars)) q.set(VAR + name, value);
  const search = q.toString();
  return `/${parts.filter(Boolean).map(encodeURIComponent).join("/")}${search ? `?${search}` : ""}`;
}

const CHANGED = "vigie:navigate";
export function navigate(to: string): void {
  history.pushState(null, "", to);
  dispatchEvent(new Event(CHANGED));
}

export function useAddress(): string {
  return useSyncExternalStore(
    (changed) => {
      addEventListener("popstate", changed);
      addEventListener(CHANGED, changed);
      return () => {
        removeEventListener("popstate", changed);
        removeEventListener(CHANGED, changed);
      };
    },
    () => location.href,
    () => location.href,
  );
}
