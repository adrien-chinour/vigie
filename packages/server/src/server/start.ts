import { serve } from "@hono/node-server";
import type { Config } from "../config.ts";
import { publicConfig } from "../config.ts";
import { createApp } from "./app.ts";
import { ClickHouse, createReader, migrate } from "./clickhouse.ts";
import { parseKeys, parseTokens } from "./ingest.ts";

export interface StartOptions {
  migrations: string;
  /** Built pages. Without them only the API answers. */
  pages?: string;
  port: number;
  hostname?: string;
  /** The browser tests have their own, next to that of whoever develops. */
  database?: string;
}

/** Runs Vigie, set by the environment. Resolves with the port once it listens. */
export async function start(config: Config, options: StartOptions): Promise<number> {
  const { env } = process;
  const required = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`${name} is missing`);
    return value;
  };
  const database = {
    url: required("CLICKHOUSE_URL"),
    user: required("CLICKHOUSE_USER"),
    password: required("CLICKHOUSE_PASSWORD"),
    database: options.database ?? "vigie",
  };
  const applied = await migrate(database, options.migrations);
  if (applied.length) console.log(`migrations applied: ${applied.join(", ")}`);
  const reader = await createReader(database, required("CLICKHOUSE_READER_PASSWORD"));

  const { ADMIN_USER: user, ADMIN_PASSWORD: password } = env;
  const keys = parseKeys(env.VIGIE_KEYS ?? "");
  const app = createApp({
    writer: new ClickHouse(database),
    reader: new ClickHouse(reader),
    keys,
    config: publicConfig(config, env),
    tokens: parseTokens(env.VIGIE_TOKENS ?? ""),
    admin: user && password ? { user, password } : undefined,
    clientHeader: env.VIGIE_CLIENT_HEADER,
    staticDir: options.pages,
  });
  return new Promise((resolve) => {
    const { port, hostname } = options;
    const server = serve({ fetch: app.fetch, port, ...(hostname ? { hostname } : {}) }, (address) => {
      console.log(`vigie on :${address.port}, ${keys.size} write keys`);
      resolve(address.port);
    });
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5000).unref();
      });
  });
}
