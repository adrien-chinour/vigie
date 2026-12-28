import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { createVigie } from "./node.ts";
import { sourceMaps } from "./vite.ts";

it("takes the maps out of the published files, then gives them to Vigie", async () => {
  const root = await mkdtemp(join(tmpdir(), "vigie-"));
  const dir = join(root, "maps");
  const map = {
    version: 3,
    sources: ["src/a.ts", "node_modules/b.js"],
    sourcesContent: ["a", "b"],
    mappings: "",
  };
  const bundle = {
    "assets/index-1.js": { type: "chunk" },
    "assets/index-1.js.map": { type: "asset", source: JSON.stringify(map) },
  };
  await sourceMaps(dir).generateBundle.handler({}, bundle);
  expect(Object.keys(bundle)).toEqual(["assets/index-1.js"]);
  expect(await readdir(dir)).toEqual(["index-1.js.map"]);
  expect(JSON.parse(await readFile(join(dir, "index-1.js.map"), "utf8"))).toMatchObject({
    sourcesContent: ["a", null],
  });

  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(new Response(null, { status: 202 })),
  );
  const options = { release: "1.0.0", key: "secret", fetch: fetch as unknown as typeof globalThis.fetch };
  const vigie = createVigie({ ...options, endpoint: "https://vigie.test" });
  expect(await vigie.sourceMaps(dir)).toBe(1);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("https://vigie.test/ingest/v1/maps?release=1.0.0&file=index-1.js");
  expect(gunzipSync(init.body as Uint8Array).toString()).toContain('"src/a.ts"');
  expect(await vigie.sourceMaps(join(root, "nowhere"))).toBe(0);
  expect(await createVigie(options).sourceMaps(dir)).toBe(0);
  await rm(root, { recursive: true });
});
