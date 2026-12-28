import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it } from "vitest";

const run = (cwd: string, ...args: string[]) =>
  promisify(execFile)(process.execPath, [join(import.meta.dirname, "main.ts"), ...args], { cwd });

let instance: string;
beforeEach(async () => {
  instance = await mkdtemp(join(tmpdir(), "vigie-"));
  await mkdir(join(instance, "dashboards/shop"), { recursive: true });
});
afterEach(() => rm(instance, { recursive: true }));

it("compiles a folder of dashboards that has nothing installed", async () => {
  await writeFile(
    join(instance, "vigie.config.ts"),
    `import { defineConfig } from "@vigie/dashboards/config";
export default defineConfig({ title: "Mine", theme: "./theme.css" });`,
  );
  await writeFile(join(instance, "theme.css"), ":root { --primary: #123456 }");
  await writeFile(
    join(instance, "dashboards/shop/orders.tsx"),
    `import { useState } from "react";
import { Bar } from "recharts";
import { defineDashboard, Grid } from "@vigie/dashboards";
import { Button } from "@vigie/dashboards/ui";
const Mine = () => <Button>{String(useState(1)[0])}{typeof Bar}</Button>;
export default defineDashboard({ title: "Orders of the shop", render: () => <Grid><Mine /></Grid> });`,
  );
  await mkdir(join(instance, "public"));
  await writeFile(join(instance, "public/icon-192.png"), "mine");
  await run(instance, "build");
  const icon = (name: string) => readFile(join(instance, "dist/public", name));
  expect((await icon("icon-192.png")).toString()).toBe("mine");
  expect(await icon("icon-512.png")).toEqual(
    await readFile(join(import.meta.dirname, "../icons/icon-512.png")),
  );
  expect((await readdir(join(instance, "dist"))).sort()).toEqual([
    "migrations",
    "package.json",
    "public",
    "server.js",
  ]);
  expect(await readFile(join(instance, "dist/server.js"), "utf8")).toContain("Mine");
  const assets = join(instance, "dist/public/assets");
  const written = await Promise.all(
    (await readdir(assets)).map((name) => readFile(join(assets, name), "utf8")),
  );
  expect(written.some((text) => text.includes("Orders of the shop"))).toBe(true);
  expect(written.some((text) => text.includes("#123456"))).toBe(true);
}, 60_000);

it("stops on a mistake, and does not serve dashboards nobody compiled", async () => {
  await writeFile(
    join(instance, "dashboards/shop/orders.tsx"),
    `import { Nope } from "@vigie/dashboards";\nexport default Nope;`,
  );
  await expect(run(instance, "build")).rejects.toThrow("Nope");
  await expect(run(instance)).rejects.toThrow("not compiled");
}, 60_000);
