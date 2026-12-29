import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Server, Shop } from "./stack.ts";
import { ask, startShop, startVigie, VIGIE } from "./stack.ts";

/** Errors of a page, but for a server that does not answer: the browser says that one itself. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text());
  });
  return errors;
}

test("a visit, its event and its error go from an application to the pages of Vigie", async ({ page }) => {
  const shop = await startShop(VIGIE, "app");
  try {
    await page.goto(shop.url);
    await page.getByRole("button", { name: "Order" }).click();
    await page.getByRole("button", { name: "Crash" }).click();
    // Leaving sends what waits.
    await page.goto("about:blank");
    await expect
      .poll(() =>
        ask<{ n: number }>("SELECT count() AS n FROM signals WHERE project = 'app' AND kind = 'error'"),
      )
      .toEqual([{ n: 1 }]);

    await page.goto(`${VIGIE}/p/app/events`);
    for (const name of ["session_start", "page_view", "order_paid"])
      await expect(page.getByRole("link", { name, exact: true })).toBeVisible();

    await page.goto(`${VIGIE}/p/app/errors`);
    await page.getByRole("link", { name: /TypeError The card is missing/ }).click();
    // The build is one line: only the source map knows the file and the line.
    const source = (await readFile(`${import.meta.dirname}/app/payment.ts`, "utf8")).split("\n");
    const line = source.findIndex((l) => l.includes("throw new TypeError")) + 1;
    await expect(page.locator("pre").first()).toContainText(`payment.ts:${line}:`);
    await expect(page.locator("pre").first()).toContainText(`> ${source[line - 1]!.trim()}`);

    await page.goto(`${VIGIE}/p/app/sessions`);
    await page.locator("tbody a").first().click();
    await expect(page).toHaveURL(/\/p\/app\/session\//);
    for (const said of ["session_start", "order_paid", "The card is missing"])
      await expect(page.getByText(said).first()).toBeVisible();
  } finally {
    await shop.stop();
  }
});

test("an application goes on without Vigie, whose return brings each batch once", async ({ page }) => {
  const PORT = 3293;
  let vigie: Server = await startVigie(PORT);
  let shop: Shop | undefined;
  try {
    shop = await startShop(vigie.url, "outage");
    const errors = errorsOf(page);
    await page.clock.install();
    await page.goto(shop.url);
    await vigie.stop();

    await page.getByRole("button", { name: "Order" }).click();
    const refused = page.waitForResponse((r) => r.url().endsWith("/api/vigie") && r.status() === 503);
    await page.clock.fastForward(31_000);
    await refused;
    await page.getByRole("button", { name: "Order" }).click();
    await expect(page.getByText("Orders: 2")).toBeVisible();

    vigie = await startVigie(PORT);
    // The worst case: it is stored, and the browser does not know.
    shop.loseNextAnswer();
    const unsure = page.waitForResponse((r) => r.url().endsWith("/api/vigie") && r.status() === 503);
    await page.clock.fastForward(31_000);
    await unsure;
    const both = Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/vigie") && r.status() === 202),
      page.clock.fastForward(31_000),
    ]);
    await both;
    await expect
      .poll(() =>
        ask<{ name: string; n: number }>(
          "SELECT name, count() AS n FROM signals WHERE project = 'outage' AND kind = 'event' GROUP BY name ORDER BY name",
        ),
      )
      .toEqual([
        { name: "order_paid", n: 2 },
        { name: "page_view", n: 1 },
        { name: "session_start", n: 1 },
      ]);
    expect(errors).toEqual([]);
  } finally {
    await shop?.stop();
    await vigie.stop();
  }
});
