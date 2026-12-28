import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findAccess, keepAccess, query } from "./access.ts";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "vigie-"));
});
afterEach(() => rm(home, { recursive: true }));

it("keeps a token for its address only, away from other users", async () => {
  const env = { XDG_CONFIG_HOME: home };
  const path = await keepAccess("https://vigie.test", "secret", env);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(await findAccess(env)).toEqual({ url: "https://vigie.test", authorization: "Bearer secret" });
  const elsewhere = await findAccess({ ...env, VIGIE_URL: "https://other.test" });
  expect(elsewhere.url).toBe("https://other.test");
  expect(elsewhere.authorization).not.toContain("secret");
});

it("prefers the environment, and falls back on this machine", async () => {
  expect(await findAccess({ XDG_CONFIG_HOME: home, VIGIE_TOKEN: "t", VIGIE_URL: "https://a.test" })).toEqual({
    url: "https://a.test",
    authorization: "Bearer t",
  });
  expect((await findAccess({ XDG_CONFIG_HOME: home })).url).toBe("http://localhost:3100");
});

const access = { url: "http://vigie.test", authorization: "Bearer secret" };
const asked = { sql: "SELECT 1", params: {} };
afterEach(() => void vi.unstubAllGlobals());

it("asks with what opens the door, and gives the rows", async () => {
  const post = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>(async () =>
    Response.json([{ n: 1 }]),
  );
  vi.stubGlobal("fetch", post);
  expect(await query(access, asked)).toEqual([{ n: 1 }]);
  const [url, init] = post.mock.calls[0]!;
  expect(url.href).toBe("http://vigie.test/api/query");
  expect(new Headers(init.headers).get("authorization")).toBe("Bearer secret");
});

it.each([
  ["refuses this access", async () => new Response("", { status: 401 })],
  ["HTTP 400 Unknown column", async () => new Response("Unknown column", { status: 400 })],
  ["does not answer (away)", () => Promise.reject(new Error("away"))],
])("says why it has no answer: %s", async (message, answer) => {
  vi.stubGlobal("fetch", answer);
  await expect(query(access, asked)).rejects.toThrow(message);
});
