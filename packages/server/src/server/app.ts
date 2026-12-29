import { timingSafeEqual } from "node:crypto";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import { ID, InvalidBatch, LIMITS, parseBatch, RELEASE } from "@adrien-chinour/vigie/protocol";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { secureHeaders } from "hono/secure-headers";
import type { PublicConfig } from "../config.ts";
import type { Widget } from "../widget.ts";
import type { ClickHouse, Value } from "./clickhouse.ts";
import { ClickHouseError, isValue } from "./clickhouse.ts";
import type { Key } from "./ingest.ts";
import { importToken, isKey, readImport } from "./import.ts";
import { hashKey, isName, toRows } from "./ingest.ts";
import { FILE, Maps, parseMap } from "./maps.ts";
import { ICONS, manifest, serviceWorker } from "./pwa.ts";
import { page, PAGE_SCRIPT, promptOf } from "./widget-page.ts";
import type { Kept } from "./widgets.ts";
import { isSpec, UUID, Widgets, WIDGETS } from "./widgets.ts";

export interface AppOptions {
  writer: Pick<ClickHouse, "insert" | "ping" | "query" | "run">;
  reader: Pick<ClickHouse, "query">;
  keys: Map<string, Key>;
  config: PublicConfig;
  /** Access to the dashboards. Without it they answer 404. */
  admin?: { user: string; password: string } | undefined;
  /** Hashes of the tokens of the command: they run queries, and nothing else. */
  tokens?: ReadonlySet<string>;
  staticDir?: string | undefined;
  now?: () => number;
  log?: (message: string) => void;
}

/** A source map, compressed then not. */
const MAP_BYTES = 16 * 1024 * 1024;
const MAP_TEXT = 64 * 1024 * 1024;

/** Wrong passwords accepted per address and per window. */
const ATTEMPTS = 10;
const ATTEMPT_WINDOW = 600_000;

const same = (a: string, b: string): boolean =>
  timingSafeEqual(Buffer.from(hashKey(a), "hex"), Buffer.from(hashKey(b), "hex"));

/** Cloudflare's header first, then the proxy chain. */
const clientOf = (c: Context): string =>
  c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "";

/** The address Vigie was reached at, in front of the proxy. */
const originOf = (c: Context): string => {
  const { protocol, host } = new URL(c.req.url);
  const outside = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  return `${outside === "https" ? "https:" : protocol}//${host}`;
};

function isQuery(x: unknown): x is { sql: string; params: Record<string, { value: Value }> } {
  if (typeof x !== "object" || x === null || !("sql" in x) || !("params" in x)) return false;
  const { sql, params } = x;
  if (typeof sql !== "string" || typeof params !== "object" || params === null) return false;
  return Object.entries(params).every(
    ([name, p]: [string, unknown]) =>
      /^\w+$/.test(name) && typeof p === "object" && p !== null && "value" in p && isValue(p.value),
  );
}

export function createApp(options: AppOptions): Hono {
  const {
    writer,
    reader,
    keys,
    config,
    admin,
    tokens = new Set(),
    now = Date.now,
    log = console.error,
  } = options;
  const maps = new Maps(writer, now);
  const widgets = new Widgets(writer, reader, now, log);
  /** Goes before `bodyLimit`, which keeps in memory a body that does not tell its length. */
  const withKey = createMiddleware<{ Variables: { key: Key } }>(async (c, next) => {
    const [, secret] = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "") ?? [];
    const key = secret ? keys.get(hashKey(secret)) : undefined;
    if (!key) return c.json({ error: "unknown key" }, 401);
    c.set("key", key);
    await next();
  });
  const app = new Hono();
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // The charts write their colours in a <style>.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    }),
  );

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/health/ready", async (c) => {
    const ok = await writer.ping();
    return c.json({ ok }, ok ? 200 : 503);
  });

  app.post("/ingest/v1", withKey, bodyLimit({ maxSize: LIMITS.bytes }), async (c) => {
    const key = c.get("key");
    let batch;
    try {
      batch = parseBatch(JSON.parse(await c.req.text()));
    } catch (e) {
      if (!(e instanceof InvalidBatch) && !(e instanceof SyntaxError)) throw e;
      return c.json({ error: `invalid batch: ${e instanceof InvalidBatch ? e.message : "not JSON"}` }, 400);
    }
    for (const signal of batch.signals)
      if (signal.kind === "error" && signal.stack && batch.source === "browser")
        try {
          signal.stack = await maps.read(key.project, batch.release, signal.stack);
        } catch (e) {
          // An error with the stack of the build is better than none.
          log(`stack left as it is: ${String(e)}`);
        }
    if (batch.signals.length)
      try {
        await writer.insert("signals", toRows(batch, key, now()), `${key.project}:${key.env}:${batch.id}`);
      } catch (e) {
        log(`insertion failed: ${String(e)}`);
        return c.json({ error: "try again" }, 503);
      }
    return c.json({ accepted: batch.signals.length }, 202);
  });

  // Sent by the server of an application, which alone holds its key: a build needs no secret.
  app.post("/ingest/v1/maps", withKey, bodyLimit({ maxSize: MAP_BYTES }), async (c) => {
    const key = c.get("key");
    const { release = "", file = "" } = c.req.query();
    if (!RELEASE.test(release) || !FILE.test(file))
      return c.json({ error: "release and file expected" }, 400);
    let map: string;
    try {
      const raw = await promisify(gunzip)(await c.req.arrayBuffer(), { maxOutputLength: MAP_TEXT });
      map = raw.toString("utf8");
      parseMap(map);
    } catch {
      return c.json({ error: "a source map, compressed with gzip, expected" }, 400);
    }
    try {
      await maps.keep(key.project, release, file, map);
    } catch (e) {
      log(`source map not kept: ${String(e)}`);
      return c.json({ error: "try again" }, 503);
    }
    return c.json({ accepted: file }, 202);
  });

  // A widget has no password to give: its address is the secret, and opens the few figures chosen for it.
  app.get("/w/page.js", (c) => c.body(PAGE_SCRIPT, 200, { "Content-Type": "text/javascript" }));
  app.get("/w/:id/data", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Access-Control-Allow-Origin", "*");
    const { id } = c.req.param();
    const widget = UUID.test(id) ? await widgets.find(id) : undefined;
    if (!widget) return c.json({ error: "no such widget" }, 404);
    const data = await widgets.read(widget);
    if (data.panels.every((p) => "error" in p))
      return c.json({ error: "the figures are not there yet" }, 502);
    return c.json({ ...data, link: originOf(c) + widget.spec.path });
  });
  app.get("/w/:id", async (c) => {
    c.header("Cache-Control", "no-store");
    const { id } = c.req.param();
    const widget = UUID.test(id) ? await widgets.find(id) : undefined;
    return c.html(
      page(
        widget && { title: widget.spec.title, prompt: promptOf(widget, originOf(c), config.locale) },
        config.locale,
      ),
      widget ? 200 : 404,
    );
  });

  const files = (path?: string): ReturnType<typeof serveStatic> =>
    serveStatic({
      root: options.staticDir ?? "",
      ...(path ? { path } : {}),
      // Only the names of assets/ change with their content: a browser asks for the others again.
      onFound: (_, c) => {
        if (!c.req.path.startsWith("/assets/")) c.header("Cache-Control", "no-cache");
      },
    });
  if (options.staticDir) for (const name of ICONS) app.get(`/${name}`, files(name));

  let failures = { since: 0, counts: new Map<string, number>() };
  app.use(async (c, next) => {
    if (!admin && !tokens.size) return c.notFound();
    if (now() - failures.since > ATTEMPT_WINDOW) failures = { since: now(), counts: new Map() };
    const client = clientOf(c);
    const failed = failures.counts.get(client) ?? 0;
    if (failed >= ATTEMPTS) return c.text("Too many attempts", 429);
    const [, token] = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "") ?? [];
    if (token) {
      if (!tokens.has(hashKey(token))) {
        failures.counts.set(client, failed + 1);
        return c.json({ error: "unknown token" }, 401);
      }
      if (c.req.path !== "/api/query") return c.json({ error: "a token only runs queries" }, 403);
      return next();
    }
    if (!admin) return c.notFound();
    const [, encoded] = /^Basic (.+)$/.exec(c.req.header("authorization") ?? "") ?? [];
    const given = encoded ? Buffer.from(encoded, "base64").toString("utf8") : "";
    if (!same(given, `${admin.user}:${admin.password}`)) {
      // A browser asks once without credentials: not an attempt.
      if (encoded) failures.counts.set(client, failed + 1);
      return c.text("Unauthorized", 401, { "WWW-Authenticate": 'Basic realm="Vigie", charset="UTF-8"' });
    }
    await next();
  });

  app.get("/api/config", (c) => c.json(config));
  app.get("/manifest.webmanifest", (c) =>
    c.body(JSON.stringify(manifest(config)), 200, {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "no-cache",
    }),
  );
  app.get("/sw.js", (c) =>
    c.body(serviceWorker(config), 200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" }),
  );

  // The SQL comes from the browser of whoever is signed in. What it may do is set by the reader's account: read the
  // signals, within limits. The JSON type keeps other sites from posting here with the password a browser remembers.
  app.post("/api/query", bodyLimit({ maxSize: 100_000 }), async (c) => {
    c.header("Cache-Control", "no-store");
    if (!c.req.header("content-type")?.startsWith("application/json"))
      return c.json({ error: "JSON expected" }, 415);
    const asked: unknown = await c.req.json().catch(() => undefined);
    if (!isQuery(asked)) return c.json({ error: "invalid query" }, 400);
    const params = Object.fromEntries(Object.entries(asked.params).map(([name, p]) => [name, p.value]));
    try {
      return c.json(await reader.query(asked.sql, params));
    } catch (e) {
      if (e instanceof ClickHouseError) return c.json({ error: e.message }, 400);
      log(`query failed: ${String(e)}`);
      return c.json({ error: "the database does not answer" }, 502);
    }
  });

  const shown = ({ id, at, spec }: Kept, c: Context): Widget => ({
    id,
    at,
    title: spec.title,
    project: spec.project,
    period: spec.period,
    url: `${originOf(c)}/w/${id}`,
    prompt: promptOf({ id, at, spec }, originOf(c), config.locale),
  });
  app.get("/api/widgets", async (c) => c.json((await widgets.all()).map((w) => shown(w, c))));
  app.post("/api/widgets", bodyLimit({ maxSize: 100_000 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json"))
      return c.json({ error: "JSON expected" }, 415);
    const asked: unknown = await c.req.json().catch(() => undefined);
    if (!isSpec(asked)) return c.json({ error: "invalid widget" }, 400);
    if ((await widgets.all()).length >= WIDGETS)
      return c.json({ error: `${WIDGETS} widgets at most: delete one` }, 409);
    return c.json(shown(await widgets.add(asked), c), 201);
  });
  app.delete("/api/widgets/:id", async (c) => {
    const { id } = c.req.param();
    if (!UUID.test(id)) return c.json({ error: "no such widget" }, 404);
    await widgets.remove(id);
    return c.body(null, 204);
  });

  // One's own devices, left out of the use. Another site cannot send these methods without being asked first.
  app.on(["PUT", "DELETE"], "/api/devices/:project/:device", async (c) => {
    const { project, device } = c.req.param();
    if (!isName(project) || !ID.test(device)) return c.json({ error: "invalid project or device" }, 400);
    try {
      if (c.req.method === "PUT") await writer.insert("own_devices", [{ project, device }], "");
      else
        await writer.run(
          "DELETE FROM own_devices WHERE project = {project:String} AND device = {device:String}",
          { project, device },
        );
    } catch (e) {
      log(`device not marked: ${String(e)}`);
      return c.json({ error: "try again" }, 503);
    }
    return c.body(null, 204);
  });

  // A history kept elsewhere, with its dates. Only for whoever is signed in: a write key cannot choose when a signal
  // was received. The type keeps other sites from posting here, as above.
  app.post("/api/import/:project/:env", bodyLimit({ maxSize: 8 * 1024 * 1024 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/x-ndjson"))
      return c.json({ error: "application/x-ndjson expected" }, 415);
    const key = c.req.param();
    if (!isKey(key)) return c.json({ error: "invalid project or environment" }, 400);
    const text = await c.req.text();
    const { rows, refused } = readImport(text, key, now());
    if (rows.length)
      try {
        await writer.insert("signals", rows, importToken(text, key));
      } catch (e) {
        log(`import failed: ${String(e)}`);
        return c.json({ error: "try again" }, 503);
      }
    return c.json({ accepted: rows.length, refused });
  });
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  if (options.staticDir) {
    app.use(files());
    app.get("*", files("index.html"));
  }
  return app;
}
