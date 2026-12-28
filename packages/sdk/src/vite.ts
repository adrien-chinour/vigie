import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

interface Output {
  type: string;
  source?: string | Uint8Array;
}
/** What this plugin uses of Vite, whose types an application may have in another version. */
export interface MapsPlugin {
  name: string;
  apply: "build";
  enforce: "post";
  config: () => { build: { sourcemap: "hidden" } };
  generateBundle: {
    order: "post";
    handler: (options: unknown, bundle: Record<string, Output>) => Promise<void>;
  };
}

/** Without the code of the libraries, which nobody corrects from here: most of the weight of a map. */
function light(source: string): string {
  const map = JSON.parse(source) as { sources: string[]; sourcesContent?: (string | null)[] };
  map.sourcesContent = map.sourcesContent?.map((code, i) =>
    map.sources[i]?.includes("node_modules/") ? null : code,
  );
  return JSON.stringify(map);
}

/**
 * Builds the source maps and puts them in `dir`, out of the published files. The server of the application then gives
 * them to Vigie: `vigie.sourceMaps(dir)`.
 */
export function sourceMaps(dir: string): MapsPlugin {
  return {
    name: "vigie-source-maps",
    apply: "build",
    enforce: "post",
    config: () => ({ build: { sourcemap: "hidden" } }),
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        for (const [file, { type, source }] of Object.entries(bundle)) {
          if (!file.endsWith(".js.map") || type !== "asset" || source === undefined) continue;
          await writeFile(join(dir, basename(file)), light(Buffer.from(source).toString("utf8")));
          delete bundle[file];
        }
      },
    },
  };
}
