import { resolve } from "node:path";
import type { Plugin } from "vite";

export const home = resolve(import.meta.dirname, "..");

/** What a dashboard imports from Vigie. */
const OWN: Record<string, string> = {
  "@vigie/dashboards": resolve(home, "src/client/index.ts"),
  "@vigie/dashboards/ui": resolve(home, "src/client/ui.ts"),
  "@vigie/dashboards/config": resolve(home, "src/config.ts"),
};
/** Libraries Vigie lends: one React for all, and nothing to install next to the dashboards. */
const LENT = /^(?:react|react-dom|recharts)(?:\/|$)/;

/** Resolves them from here: an instance is a folder of files, without node_modules. */
export const provide = (): Plugin => ({
  name: "vigie-provide",
  enforce: "pre",
  resolveId(id, _, options) {
    if (OWN[id]) return OWN[id];
    if (LENT.test(id)) return this.resolve(id, resolve(home, "src/main.ts"), { ...options, skipSelf: true });
    return null;
  },
});
