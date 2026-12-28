import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Compiled } from "@vigie/server/sql";

/** How the command reaches Vigie: an address, and what to show at the door. */
export interface Access {
  url: string;
  authorization: string;
}

const LOCAL = "http://localhost:3100";

const file = (env: NodeJS.ProcessEnv): string =>
  resolve(env.XDG_CONFIG_HOME ?? resolve(env.HOME ?? env.USERPROFILE ?? ".", ".config"), "vigie/config.json");

/** The environment first, then what `vigie login` kept, then the instance running on this machine. */
export async function findAccess(env: NodeJS.ProcessEnv = process.env): Promise<Access> {
  const kept = await readFile(file(env), "utf8")
    .then((text) => JSON.parse(text) as { url?: string; token?: string })
    .catch(() => ({}) as { url?: string; token?: string });
  const { VIGIE_TOKEN, VIGIE_URL, VIGIE_USER = "admin", VIGIE_PASSWORD = "admin" } = env;
  if (VIGIE_TOKEN)
    return {
      url: VIGIE_URL ?? kept.url ?? LOCAL,
      authorization: `Bearer ${VIGIE_TOKEN}`,
    };
  // A token goes only to the address it was given for.
  if (kept.url && kept.token && (!VIGIE_URL || VIGIE_URL === kept.url))
    return { url: kept.url, authorization: `Bearer ${kept.token}` };
  return {
    url: VIGIE_URL ?? LOCAL,
    authorization: `Basic ${Buffer.from(`${VIGIE_USER}:${VIGIE_PASSWORD}`).toString("base64")}`,
  };
}

/** Keeps the address and the token, readable by this user only. Returns where. */
export async function keepAccess(
  url: string,
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const path = file(env);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify({ url, token }, null, 2)}\n`, { mode: 0o600 });
  return path;
}

export async function query<Row>({ url, authorization }: Access, asked: Compiled): Promise<Row[]> {
  let res: Response;
  try {
    res = await fetch(new URL("/api/query", url), {
      method: "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify(asked),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`${url} does not answer (${why}). Another address: vigie login <url>`, { cause: e });
  }
  const text = await res.text();
  if (res.status === 401) throw new Error(`${url} refuses this access: see vigie login`);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status} ${text.slice(0, 500)}`);
  return JSON.parse(text) as Row[];
}
