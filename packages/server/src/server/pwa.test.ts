import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PublicConfig } from "../config.ts";
import { createApp } from "./app.ts";
import { ICONS, PAPER } from "./pwa.ts";

const signedIn = { Authorization: `Basic ${btoa("a:b")}` };
let pages: string;
beforeAll(async () => {
  pages = await mkdtemp(join(tmpdir(), "vigie-"));
  for (const name of ["index.html", ...ICONS]) await writeFile(join(pages, name), name);
});
afterAll(() => rm(pages, { recursive: true }));

const appOf = (config: PublicConfig = { title: "Ma Vigie", locale: "fr" }) =>
  createApp({
    writer: { insert: async () => {}, ping: async () => true, query: async () => [], run: async () => {} },
    reader: { query: async () => [] },
    keys: new Map(),
    config,
    admin: { user: "a", password: "b" },
    staticDir: pages,
    log: () => {},
  });

it.each(["icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"])(
  "gives %s without a password",
  async (name) => {
    const res = await appOf().request(`/${name}`);
    expect([res.status, await res.text()]).toEqual([200, name]);
  },
);

it.each([
  "/manifest.webmanifest",
  "/sw.js",
  "/",
  "/index.html",
  "/p/shop/events",
  "/api/config",
  "/api/widgets",
  "/icon-192.png/../index.html",
  "/icon-192.png/x",
])("keeps %s behind the password", async (path) => {
  expect((await appOf().request(path)).status).toBe(401);
});

it("describes the instance to whoever installs it", async () => {
  const res = await appOf().request("/manifest.webmanifest", { headers: signedIn });
  expect(res.headers.get("content-type")).toContain("application/manifest+json");
  expect(await res.json()).toMatchObject({
    name: "Ma Vigie",
    short_name: "Ma Vigie",
    lang: "fr",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: PAPER.light,
    background_color: PAPER.light,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
});

it("ships icons of the size the manifest says", async () => {
  const sizeOf = async (name: string): Promise<number[]> => {
    const png = await readFile(`${import.meta.dirname}/../../icons/${name}`);
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };
  expect(await sizeOf("icon-192.png")).toEqual([192, 192]);
  expect(await sizeOf("icon-512.png")).toEqual([512, 512]);
  expect(await sizeOf("icon-maskable-512.png")).toEqual([512, 512]);
  expect(await sizeOf("apple-touch-icon.png")).toEqual([180, 180]);
});

it("takes the colours of the page", async () => {
  const styles = await readFile(`${import.meta.dirname}/../../styles.css`, "utf8");
  expect(styles).toContain(`--background: light-dark(${PAPER.light}, ${PAPER.dark});`);
});

it("asks again for what a new version of the server may change", async () => {
  const cached = async (path: string) =>
    (await appOf().request(path, { headers: signedIn })).headers.get("cache-control");
  for (const path of ["/", "/p/shop/events?period=7d", "/index.html", "/manifest.webmanifest", "/sw.js"])
    expect(await cached(path), path).toBe("no-cache");
});

/** Runs the service worker as a browser would, and answers a request the way it does: undefined, it stays out. */
async function worker(online: boolean, network: () => Promise<Response>, locale: "en" | "fr" = "fr") {
  const res = await appOf({ title: "Ma Vigie", locale }).request("/sw.js", { headers: signedIn });
  expect(res.headers.get("content-type")).toContain("javascript");
  const listeners = new Map<string, (event: object) => void>();
  const caches = new Proxy(
    {},
    {
      get: () => {
        throw new Error("a cache was opened");
      },
    },
  );
  const fetch = vi.fn(network);
  runInNewContext(await res.text(), {
    self: {
      addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    navigator: { onLine: online },
    caches,
    fetch,
    Response,
    URL,
  });
  for (const type of ["install", "activate"]) listeners.get(type)?.({ waitUntil: () => {} });
  const ask = (path: string, mode = "navigate"): Promise<Response> | undefined => {
    let answer: Promise<Response> | undefined;
    listeners.get("fetch")?.({
      request: { url: `https://vigie.test${path}`, mode, method: "GET" },
      respondWith: (given: Promise<Response>) => (answer = given),
    });
    return answer;
  };
  return { ask, fetch };
}
const down = () => Promise.reject(new TypeError("Failed to fetch"));

it.each([
  ["fr", "Pas de connexion", "Réessayer"],
  ["en", "No connection", "Try again"],
] as const)("says in %s that there is no connection", async (locale, title, retry) => {
  const { ask } = await worker(false, down, locale);
  const res = await ask("/p/shop/events?period=7d");
  expect(res?.headers.get("content-type")).toContain("text/html");
  const html = (await res?.text()) ?? "";
  expect(html).toContain(`<html lang="${locale}">`);
  expect(html).toContain(title);
  expect(html).toMatch(new RegExp(`<button[^>]*>${retry}</button>`));
});

it("lets a server on the same machine answer without a network", async () => {
  const { ask } = await worker(false, async () => new Response("the page"));
  expect(await (await ask("/"))?.text()).toBe("the page");
});

it("never stands between the browser and the server, nor keeps an answer", async () => {
  const online = await worker(true, down);
  // The browser itself asks for the password.
  expect(online.ask("/")).toBeUndefined();
  const offline = await worker(false, down);
  for (const [path, mode] of [
    ["/api/query", "cors"],
    ["/api/config", "navigate"],
    ["/ingest/v1", "cors"],
    ["/w/0b0e3c1e-5a3a-4c7e-9a53-0f3f5a1f2b3c", "navigate"],
    ["/w/0b0e3c1e-5a3a-4c7e-9a53-0f3f5a1f2b3c/data", "cors"],
    ["/assets/index.js", "no-cors"],
  ] as const)
    expect(offline.ask(path, mode), path).toBeUndefined();
  expect(offline.fetch).not.toHaveBeenCalled();
});
