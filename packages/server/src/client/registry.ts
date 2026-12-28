import type { Dashboard } from "./define.ts";
import { isDashboard } from "./define.ts";

export interface Entry {
  /** Name in the address. */
  slug: string;
  dashboard: Dashboard;
}

/**
 * The dashboards of an instance over Vigie's own. A file replaces the built-in one of the same name:
 * `dashboards/home.tsx`, or `dashboards/shop/events.tsx` for the project `shop` alone.
 */
export class Registry {
  private readonly entries: Entry[];

  /** `own`: modules by path inside `dashboards/`. Files that hold no dashboard are parts of others: ignored. */
  constructor(builtIn: Record<string, Dashboard>, own: Record<string, unknown> = {}) {
    const files = new Map<string, Dashboard>(Object.entries(builtIn));
    for (const [path, module] of Object.entries(own)) {
      const dashboard = (module as { default?: unknown }).default;
      if (isDashboard(dashboard)) files.set(path.replace(/\.tsx?$/, ""), dashboard);
    }
    this.entries = [...files].map(([id, dashboard]) => {
      const folder = `${dashboard.project ?? ""}/`;
      return { slug: id.startsWith(folder) ? id.slice(folder.length) : id, dashboard };
    });
  }

  /** Dashboards of a project, or those above the projects when it is empty, in the order of the menu. */
  list(project: string): Entry[] {
    const found = new Map<string, Entry>();
    for (const entry of this.entries) {
      const { project: of } = entry.dashboard;
      if (project ? of !== project && of !== "*" : of !== undefined) continue;
      // A project's own dashboard wins over the one made for all.
      if (of !== "*" || !found.has(entry.slug)) found.set(entry.slug, entry);
    }
    return [...found.values()].sort(
      (a, b) => (a.dashboard.order ?? 100) - (b.dashboard.order ?? 100) || a.slug.localeCompare(b.slug),
    );
  }

  find(project: string, slug: string): Dashboard | undefined {
    const list = this.list(project);
    return (slug ? list.find((e) => e.slug === slug) : list[0])?.dashboard;
  }
}
