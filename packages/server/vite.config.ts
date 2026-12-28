import { defineConfig } from "vite-plus";

/** Only the declarations, for the editors of those who write dashboards: Node and Vite run the sources. */
export default defineConfig({
  pack: {
    entry: {
      "client/index": "src/client/index.ts",
      "client/ui": "src/client/ui.ts",
      config: "src/config.ts",
    },
    outDir: "types",
    format: ["esm"],
    platform: "neutral",
    dts: { dtsOnly: true },
    deps: { alwaysBundle: ["@adrien-chinour/vigie/protocol"], neverBundle: [/^react/] },
  },
});
