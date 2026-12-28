import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { findAccess, keepAccess } from "./access.ts";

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
