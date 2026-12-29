import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ask, ROOT, startVigie, TOKEN, VIGIE } from "./stack.ts";

interface Said {
  code: number | null;
  out: string;
  error: string;
}
let folder: string;
test.beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "vigie-"));
});
test.afterAll(() => rm(folder, { recursive: true }));

/** Runs the command as a terminal does. It keeps nothing outside of `folder`. */
function vigie(args: string[], env: Record<string, string> = {}, input = ""): Promise<Said> {
  const child = spawn(process.execPath, [join(ROOT, "packages/cli/src/main.ts"), ...args], {
    env: { PATH: process.env.PATH, XDG_CONFIG_HOME: folder, ...env },
  });
  const said = { out: "", error: "" };
  child.stdout.on("data", (chunk: Buffer) => (said.out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (said.error += chunk.toString()));
  child.stdin.end(input);
  return new Promise((done) => child.on("close", (code) => done({ code, ...said })));
}

/** Every command of the help, with something in the place of what it takes. */
async function commands(): Promise<string[][]> {
  const { code, out } = await vigie(["help"]);
  expect(code).toBe(0);
  const [found] = await ask<{ fingerprint: string }>(
    "SELECT any(fingerprint) AS fingerprint FROM signals WHERE project = 'blog' AND kind = 'error'",
  );
  const history = join(folder, "history.jsonl");
  const at = Date.now() - 40 * 86_400_000;
  await writeFile(
    history,
    `${JSON.stringify({ t: at, received_at: at, kind: "event", name: "old_order", release: "0.9.0", source: "server" })}\n`,
  );
  const given: Record<string, string> = {
    "<project>": "shop",
    "<fingerprint>": found!.fingerprint,
    "<id>": "session-0",
    "<old>": "1.0.0",
    "<new>": "1.1.0",
    '"<query>"': "SELECT count() AS signals FROM signals",
    "<url>": VIGIE,
    "<env>": "dev",
    "<file.jsonl>": history,
  };
  return [...out.matchAll(/^ {2}vigie (\w+)((?: (?:<[^>]+>|"<[^>]+>"))*)/gm)].map(([, name, places]) => [
    name!,
    ...(places!.match(/"<[^>]+>"|<[^>]+>/g) ?? []).map((place) => {
      expect(given, `a value for ${place}, of vigie ${name}`).toHaveProperty([place]);
      return given[place]!;
    }),
  ]);
}

test("every command of the help works", async () => {
  const all = await commands();
  expect(all.map(([name]) => name)).toEqual(expect.arrayContaining(["status", "sql", "login", "import"]));
  const access = { VIGIE_URL: VIGIE, VIGIE_TOKEN: TOKEN };
  for (const args of all) {
    const { code, out, error } = await vigie(args, args[0] === "login" ? {} : access, TOKEN);
    expect({ args, code, error }).toEqual({ args, code: 0, error: "" });
    expect(out.trim(), args.join(" ")).not.toBe("");
  }
  // What login kept is enough from then on.
  const { code, out } = await vigie(["status"]);
  expect(code).toBe(0);
  expect(out).toMatch(/^shop +prod/m);
  expect(await ask("SELECT env, release FROM signals WHERE name = 'old_order'")).toEqual([
    { env: "dev", release: "0.9.0" },
  ]);
});

async function refuse(env: Record<string, string>, message: RegExp): Promise<void> {
  // Whatever another test kept.
  const alone = { ...env, XDG_CONFIG_HOME: join(folder, "none") };
  for (const args of await commands()) {
    if (args[0] === "version") continue;
    if (args[0] === "login") args[1] = env.VIGIE_URL!;
    const { code, out, error } = await vigie(args, alone, "wrong");
    expect({ args, code, out }).toEqual({ args, code: 1, out: "" });
    expect(error, args.join(" ")).toMatch(message);
  }
}

test("no command pretends to have worked when it is refused", async () => {
  // Its own server: past a few failures, Vigie answers nothing more to this address.
  const server = await startVigie(3294);
  try {
    await refuse(
      { VIGIE_URL: server.url, VIGIE_TOKEN: "wrong", VIGIE_PASSWORD: "wrong" },
      /refuses this access|Unauthorized|Too many attempts/,
    );
  } finally {
    await server.stop();
  }
});

test("no command pretends to have worked when nothing answers", () =>
  refuse({ VIGIE_URL: "http://127.0.0.1:9" }, /does not answer|fetch failed/));

test("wrong passwords lock out their address, as the proxy named in the environment gives it", async () => {
  const from = async (visitor: string, password: string) => {
    const headers = { Authorization: `Basic ${btoa(`admin:${password}`)}`, "X-Visitor": visitor };
    return (await fetch(`${VIGIE}/api/config`, { headers })).status;
  };
  for (let i = 0; i < 10; i++) expect(await from("203.0.113.7", "wrong")).toBe(401);
  expect(await from("203.0.113.7", "admin")).toBe(429);
  expect(await from("203.0.113.8", "admin")).toBe(200);
});
