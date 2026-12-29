import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importFile } from "./import.ts";

let folder: string;
let asked: { path: string; authorization: string | null; body: string }[];
/** What Vigie answers: how many signals it already holds, then the refusals of each piece. */
let held: number;
let refused: { line: number; reason: string }[];
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "vigie-"));
  asked = [];
  held = 0;
  refused = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    const body = init.body as string;
    asked.push({ path: url.pathname, authorization: new Headers(init.headers).get("authorization"), body });
    if (url.pathname === "/api/query") return Response.json([{ n: held }]);
    return Response.json({ accepted: body.split("\n").length - refused.length, refused });
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(folder, { recursive: true });
});

const line = (at: number): string => JSON.stringify({ t: at, received_at: at, kind: "event", name: "sale" });
async function run(lines: string[], resume = false): Promise<{ refused: number; said: string[] }> {
  const file = join(folder, "history.jsonl");
  await writeFile(file, lines.join("\n"));
  const said: string[] = [];
  const options = { project: "shop", env: "prod", url: "http://vigie.test", user: "a", password: "b" };
  return { refused: await importFile({ ...options, file, resume, log: (m) => said.push(m) }), said };
}
const pieces = () => asked.filter((a) => a.path !== "/api/query");

it("sends a long history in pieces, whole and in order", async () => {
  const lines = Array.from({ length: 5001 }, (_, i) => line(1000 + i));
  expect(await run(lines)).toEqual({ refused: 0, said: ["5001 signals imported, 0 refused"] });
  expect(pieces().map((p) => [p.path, p.body.split("\n").length])).toEqual([
    ["/api/import/shop/prod", 5000],
    ["/api/import/shop/prod", 1],
  ]);
  expect(
    pieces()
      .map((p) => p.body)
      .join("\n"),
  ).toBe(lines.join("\n"));
  expect(asked.every((a) => a.authorization === `Basic ${btoa("a:b")}`)).toBe(true);
});

it("asks first whether that time is empty, and stops when it is not", async () => {
  held = 12;
  await expect(run([line(3000), line(1000), line(2000)])).rejects.toThrow(
    /already holds 12 signals.*--resume/,
  );
  expect(JSON.parse(asked[0]!.body)).toMatchObject({
    params: { project: { value: "shop" }, first: { value: 1000 }, last: { value: 3000 } },
  });
  expect(pieces()).toHaveLength(0);
  // Told to go on, it does not even ask.
  asked = [];
  await run([line(1000)], true);
  expect(asked.map((a) => a.path)).toEqual(["/api/import/shop/prod"]);
});

it("reads the dates of a file written with spaces, as PostgreSQL does", async () => {
  held = 1;
  await expect(run(['{"received_at" : 3000, "t" : 3000}'])).rejects.toThrow(/already holds 1 signals/);
});

it("numbers the refused lines as in the file, whatever the piece", async () => {
  refused = [{ line: 1, reason: "no name" }];
  const { refused: count, said } = await run(Array.from({ length: 5001 }, () => line(1000)));
  expect(count).toBe(2);
  expect(said).toEqual([
    "line 1 refused: no name",
    "line 5001 refused: no name",
    "4999 signals imported, 2 refused",
  ]);
});

it("refuses a file without dates, and passes on a refusal of the server", async () => {
  await expect(run(['{"name":"sale"}'])).rejects.toThrow(/no signal with a received_at/);
  vi.stubGlobal("fetch", async () => new Response("Unauthorized", { status: 401 }));
  await expect(run([line(1000)])).rejects.toThrow("HTTP 401 Unauthorized");
});
