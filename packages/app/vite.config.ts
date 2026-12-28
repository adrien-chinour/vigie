import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      cli: "src/cli.ts",
      config: "src/config.ts",
      "server/start": "src/server/start.ts",
      "client/index": "src/client/index.ts",
      "client/ui": "src/client/ui.ts",
      "client/mount": "src/client/mount.tsx",
    },
    format: ["esm"],
    platform: "neutral",
    dts: true,
    external: [/^node:/],
  },
});
