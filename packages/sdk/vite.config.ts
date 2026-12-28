import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/browser.ts", "src/node.ts", "src/protocol.ts", "src/vite.ts"],
    format: ["esm"],
    platform: "neutral",
    dts: true,
    deps: { neverBundle: [/^node:/] },
  },
});
