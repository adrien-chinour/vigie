/** The servers the tests run against: Vigie as it is shipped, and an application that uses its SDK. */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { createVigie } from "../packages/sdk/src/node.ts";
import { hashKey } from "../packages/server/src/server/ingest.ts";

export const ROOT = resolve(import.meta.dirname, "..");
export const WORK = resolve(import.meta.dirname, ".work");
export const CLICKHOUSE = process.env.CLICKHOUSE_URL ?? "http://localhost:8124";
export const DATABASE = "vigie_e2e";
export const TOKEN = "token-of-the-browser-tests";
export const RELEASE = "1.0.0";
/** Vigie, in each language. */
export const PORTS = { en: 3291, fr: 3292 } as const;
export const vigieOf = (locale: keyof typeof PORTS): string => `http://127.0.0.1:${PORTS[locale]}`;
export const VIGIE = vigieOf("en");
export const ADMIN = `Basic ${btoa("admin:admin")}`;

/** Write key of a project: any name will do, there is nothing to protect here. */
export const keyOf = (project: string, env = "prod"): string => `${project}-${env}`;
const PROJECTS = [
  ["shop", "prod"],
  ["shop", "dev"],
  ["blog", "prod"],
  ["app", "prod"],
  ["outage", "prod"],
  ["trap", "prod"],
] as const;

export interface Server {
  url: string;
  stop: () => Promise<void>;
}

/** Runs Vigie and resolves once it answers. */
export async function startVigie(port: number, locale: "en" | "fr" = "en"): Promise<Server> {
  const child: ChildProcess = spawn(process.execPath, [join(import.meta.dirname, "serve.ts")], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PORT: String(port),
      CLICKHOUSE_URL: CLICKHOUSE,
      CLICKHOUSE_USER: "vigie",
      CLICKHOUSE_PASSWORD: "vigie",
      CLICKHOUSE_READER_PASSWORD: "reader-of-the-browser-tests",
      ADMIN_USER: "admin",
      ADMIN_PASSWORD: "admin",
      VIGIE_LOCALE: locale,
      VIGIE_TITLE: "",
      VIGIE_KEYS: PROJECTS.map(([p, e]) => `${p}:${e}:${hashKey(keyOf(p, e))}`).join(","),
      VIGIE_TOKENS: hashKey(TOKEN),
      VIGIE_CLIENT_HEADER: "X-Visitor",
    },
  });
  let said = "";
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk: Buffer) => (said += chunk.toString()));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i === 150) {
      child.kill("SIGKILL");
      throw new Error(`Vigie did not start:\n${said}`);
    }
    // Something else may listen there: ours says so itself.
    if (said.includes("vigie on :")) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  return {
    url,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      // At once, connections included: an outage does not say goodbye.
      child.kill("SIGKILL");
      await once(child, "exit");
    },
  };
}

export interface Shop extends Server {
  /** The next batch is stored, but the browser is told that it was not. */
  loseNextAnswer: () => void;
}

/** The application of `app/`, with the relay its README describes. */
export async function startShop(vigieUrl: string, project: string): Promise<Shop> {
  const vigie = createVigie({ release: RELEASE, endpoint: vigieUrl, key: keyOf(project) });
  await vigie.sourceMaps(join(WORK, "maps"));
  let lose = false;
  const files = join(WORK, "app");
  const server = createServer((req, res) => {
    const answer = async (): Promise<void> => {
      const { pathname } = new URL(req.url ?? "/", "http://shop.test");
      if (pathname === "/api/vigie") {
        const status = await vigie.relay(await text(req), "visitor");
        res.writeHead(lose && status === 202 ? 503 : status).end();
        if (status === 202) lose = false;
        return;
      }
      const name = pathname.startsWith("/assets/") ? pathname : "index.html";
      const type = name.endsWith(".js") ? "text/javascript" : "text/html";
      res.writeHead(200, { "Content-Type": type }).end(await readFile(join(files, name)));
    };
    answer().catch(() => res.writeHead(500).end());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/?project=${project}`,
    loseNextAnswer: () => (lose = true),
    async stop() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

/** Asks Vigie, as the pages do. */
export async function ask<Row>(sql: string): Promise<Row[]> {
  const res = await fetch(`${VIGIE}/api/query`, {
    method: "POST",
    headers: { Authorization: ADMIN, "Content-Type": "application/json" },
    body: JSON.stringify({ sql, params: {} }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as Row[];
}
