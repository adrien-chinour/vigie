import { gzipSync } from "node:zlib";
import { build } from "vite";
import { expect, it } from "vitest";

it("stays under 4 kB compressed in the browser", async () => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: true,
      lib: { entry: `${import.meta.dirname}/browser.ts`, formats: ["es"], fileName: "vigie" },
    },
  });
  const [bundle] = Array.isArray(result) ? result : [result];
  if (!bundle || !("output" in bundle)) throw new Error("no output");
  const code = bundle.output.map((file) => (file.type === "chunk" ? file.code : "")).join("");
  expect(code).toContain("session_start");
  expect(gzipSync(code).length).toBeLessThan(4096);
});
