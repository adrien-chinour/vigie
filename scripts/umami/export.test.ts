import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readImport } from "../../packages/server/src/server/import.ts";

/** The columns of Umami 3.0.3 the export reads, and those it must leave out. */
const SCHEMA = `
  CREATE TABLE website (website_id uuid, domain varchar(500));
  CREATE TABLE session (session_id uuid, browser varchar(20), os varchar(20), device varchar(20), language varchar(35),
    country char(2), city varchar(50), distinct_id varchar(50));
  CREATE TABLE website_event (event_id uuid DEFAULT gen_random_uuid(), website_id uuid, session_id uuid, visit_id uuid,
    created_at timestamptz, url_path varchar(500), url_query varchar(500), referrer_domain varchar(500),
    page_title varchar(500), event_type int DEFAULT 1, event_name varchar(50), hostname varchar(100));
  CREATE TABLE event_data (website_event_id uuid, data_key varchar(500), string_value varchar(500),
    number_value numeric(19,4), date_value timestamptz, data_type int);`;

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SITE = id(1);
const ada = id(11);
const bob = id(12);

const db = new PGlite();
let sql = "";

/** What psql does with the file: the variable is quoted, and `\g` ends a query. */
async function exported(website: string): Promise<string> {
  const text = sql.replaceAll(":'website'", `'${website}'`).replaceAll("\\g /dev/null", ";");
  try {
    const results = await db.exec(text);
    return results
      .flatMap(({ rows }) => rows as Record<string, unknown>[])
      .flatMap(({ line }) => (typeof line === "string" ? [line] : []))
      .join("\n");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}

interface Row {
  name: string;
  time: string;
  received_at: string;
  device: string;
  session: string;
  data: Record<string, unknown>;
}
async function imported(website = "shop.test"): Promise<Row[]> {
  const { rows, refused } = readImport(await exported(website), { project: "shop", env: "prod" }, Date.now());
  expect(refused).toEqual([]);
  return rows as Row[];
}
const visit = async (session: string): Promise<[string, Record<string, unknown>][]> =>
  (await imported()).filter((r) => r.session === session).map((r) => [r.name, r.data]);

beforeAll(async () => {
  sql = await readFile(join(import.meta.dirname, "export.sql"), "utf8");
  await db.exec(SCHEMA);
  await db.exec(`
    INSERT INTO website VALUES ('${SITE}', 'shop.test'), ('${id(2)}', 'other.test'),
      ('${id(3)}', 'twice.test'), ('${id(4)}', 'twice.test');
    INSERT INTO session VALUES
      ('${ada}', 'edge-chromium', 'Windows 10', 'laptop', 'fr-FR', 'FR', 'Bordeaux', 'ada@example.com'),
      ('${bob}', 'ios', 'iOS', 'mobile', NULL, 'FR', 'Bordeaux', NULL);
    INSERT INTO website_event (event_id, website_id, session_id, visit_id, created_at, url_path, url_query,
      referrer_domain, page_title, event_type, event_name, hostname) VALUES
      ('${id(31)}', '${SITE}', '${ada}', '${id(21)}', '2026-03-01 10:00:00.250Z', '/', 'token=secret', 'google.com', 'Hi Ada', 1, NULL, 'shop.test'),
      ('${id(32)}', '${SITE}', '${ada}', '${id(21)}', '2026-03-01 10:01:00.250Z', '/cart', NULL, 'shop.test', 'Cart', 1, NULL, 'shop.test'),
      ('${id(33)}', '${SITE}', '${ada}', '${id(21)}', '2026-03-01 10:01:30.250Z', '/cart', NULL, NULL, 'Cart', 2, 'order_paid', 'shop.test'),
      ('${id(34)}', '${SITE}', '${bob}', '${id(22)}', '2026-03-02 09:00:00Z', '/', NULL, '192.0.2.7', 'Hi', 1, NULL, 'shop.test'),
      ('${id(35)}', '${SITE}', '${bob}', '${id(23)}', '2026-03-03 09:00:00Z', '/', NULL, 'shop.test', 'Hi', 1, NULL, 'shop.test'),
      ('${id(36)}', '${id(2)}', '${bob}', '${id(24)}', '2026-03-03 09:00:00Z', '/other', NULL, NULL, 'Hi', 1, NULL, 'other.test');
    INSERT INTO event_data VALUES
      ('${id(33)}', 'cart.total', '42.5000', 42.5, NULL, 2),
      ('${id(33)}', 'gift', 'true', NULL, NULL, 3),
      ('${id(33)}', 'note', E'l''été\\n"cité"', NULL, NULL, 1),
      ('${id(33)}', 'received_at', '7.0000', 7, NULL, 2),
      ('${id(33)}', '2nd', 'no', NULL, NULL, 1);`);
}, 30_000);
afterAll(() => db.close());

it("gives a visit as the SDK would have sent it, at its own dates", async () => {
  expect(await visit(id(21))).toEqual([
    [
      "session_start",
      { browser: "edge", os: "windows", lang: "fr-FR", touch: false, referrer: "google.com" },
    ],
    ["page_view", { path: "/" }],
    ["page_view", { path: "/cart" }],
    [
      "order_paid",
      { path: "/cart", cart_total: 42.5, gift: true, note: 'l\'été\n"cité"', received_at: 7, x2nd: "no" },
    ],
    ["session_end", { secs: 90 }],
  ]);
  const [first] = await imported();
  expect(first).toMatchObject({
    device: ada,
    time: "2026-03-01T10:00:00.250Z",
    received_at: "2026-03-01T10:00:00.250Z",
  });
});

it("starts each line with its date, which an event of the application may also have", async () => {
  const lines = (await exported("shop.test")).split("\n");
  expect(lines).toHaveLength(9);
  expect(lines.filter((l) => !/^\{"received_at":\d{13},/.test(l))).toEqual([]);
});

it("gives no duration to a visit of one page, no address and no internal origin", async () => {
  const start = ["session_start", { browser: "safari", os: "ios", touch: true }];
  expect(await visit(id(22))).toEqual([start, ["page_view", { path: "/" }]]);
  expect(await visit(id(23))).toEqual([start, ["page_view", { path: "/" }]]);
});

it("keeps to one site, and leaves out what may name someone", async () => {
  const text = await exported(SITE);
  expect(text).toBe(await exported("shop.test"));
  expect(text).not.toMatch(/other|secret|ada@|Bordeaux|Hi/);
});

it("stops when the site is unknown, or is not the only one of its domain", async () => {
  await expect(exported("unknown.test")).rejects.toThrow("0 sites found, 1 expected");
  await expect(exported("twice.test")).rejects.toThrow("2 sites found, 1 expected");
});
