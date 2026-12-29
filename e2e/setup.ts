import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "vite";
import { sourceMaps } from "../packages/sdk/src/vite.ts";
import type { Batch, Signal } from "../packages/sdk/src/protocol.ts";
import { ClickHouse } from "../packages/server/src/server/clickhouse.ts";
import { CLICKHOUSE, DATABASE, keyOf, PORTS, ROOT, startVigie, VIGIE, WORK } from "./stack.ts";
import type { Server } from "./stack.ts";

const drop = async (): Promise<void> => {
  const root = new ClickHouse({ url: CLICKHOUSE, user: "vigie", password: "vigie", database: undefined });
  await root.run(`DROP USER IF EXISTS ${DATABASE}_reader`);
  await root.run(`DROP DATABASE IF EXISTS ${DATABASE} SYNC`);
};

/** Builds everything as it is shipped, then runs it. Returns what stops it. */
export default async function setup(): Promise<() => Promise<void>> {
  await rm(WORK, { recursive: true, force: true });
  const instance = join(WORK, "instance");
  await mkdir(instance, { recursive: true });
  await Promise.all([
    promisify(execFile)(process.execPath, [join(ROOT, "packages/server/src/main.ts"), "build"], {
      cwd: instance,
    }),
    build({
      configFile: false,
      logLevel: "warn",
      root: join(import.meta.dirname, "app"),
      build: { outDir: join(WORK, "app"), emptyOutDir: true },
      plugins: [sourceMaps(join(WORK, "maps"))],
    }),
    drop(),
  ]);
  // One after the other: the first creates the tables.
  const servers: Server[] = [];
  const stop = async (): Promise<void> => {
    await Promise.all(servers.map((s) => s.stop()));
    await drop();
  };
  try {
    for (const locale of ["en", "fr"] as const) servers.push(await startVigie(PORTS[locale], locale));
    await seed();
  } catch (e) {
    await stop();
    throw e;
  }
  return stop;
}

/** What a visitor may send to look like a page. */
export const TRAP = `<img src=x onerror="document.title='trapped'">`;

let batches = 0;
async function send(project: string, batch: Partial<Batch>, env = "prod"): Promise<void> {
  const res = await fetch(`${VIGIE}/ingest/v1`, {
    method: "POST",
    headers: { Authorization: `Bearer ${keyOf(project, env)}` },
    body: JSON.stringify({
      id: `seed-${batches++}-aaaa`,
      sentAt: Date.now(),
      source: "browser",
      release: "1.0.0",
      ...batch,
    }),
  });
  if (res.status !== 202) throw new Error(`HTTP ${res.status} ${await res.text()}`);
}

async function seed(): Promise<void> {
  const t = Date.now() - 60_000;
  const visit = (i: number): Signal[] => [
    {
      t,
      kind: "event",
      name: "session_start",
      data: { browser: "firefox", os: "linux", touch: false, w: 800, h: 600, dpr: 1, lang: "fr" },
    },
    { t: t + 1, kind: "event", name: "order_paid", data: { total: i, article: "a-long-name-".repeat(12) } },
    { t: t + 2, kind: "log", name: "save_retry", level: "warn", message: "Trying again ".repeat(20) },
    { t: t + 3, kind: "metric", name: "web_vital_lcp", value: 1200 + i },
    { t: t + 4, kind: "span", name: `GET /articles/${"a-very-long-route/".repeat(6)}`, value: 12 + i },
    {
      t: t + 5,
      kind: "error",
      name: "TypeError",
      message: `Cannot read properties of null, ${"reading_a_very_long_name_".repeat(6)}`,
      stack: "TypeError: x\n    at pay (https://shop.test/assets/index-abc12345.js:12:3)",
    },
  ];
  for (let i = 0; i < 6; i++)
    await send("shop", {
      session: `session-${i}`,
      device: `device-${i % 4}`,
      release: i % 2 ? "1.1.0" : "1.0.0",
      signals: visit(i),
    });
  await send("shop", { session: "session-dev", signals: visit(1) }, "dev");
  await send("blog", { session: "session-blog", device: "device-blog", signals: visit(1) });
  // Two devices, one of which a test marks: nobody else counts on their figures.
  for (const who of ["mine", "other"])
    await send("own", { session: `session-${who}`, device: `device-${who}`, signals: visit(1) });
  await send("own", { session: "session-nobody", signals: visit(1) });
  await send("trap", {
    session: "session-trap",
    signals: [
      { t, kind: "event", name: TRAP, data: { said: TRAP } },
      { t: t + 1, kind: "error", name: "Error", message: TRAP, stack: TRAP },
      { t: t + 2, kind: "log", name: "said", level: "info", message: TRAP },
    ],
  });
}
