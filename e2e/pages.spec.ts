import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { TRAP } from "./setup.ts";
import { PORTS, VIGIE, vigieOf } from "./stack.ts";

/** Waits for every panel to have its answer. */
async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await expect(page.locator("h1")).not.toBeEmpty();
  await expect(page.locator("[data-slot=skeleton]")).toHaveCount(0);
}

/** Every page of a project, read in the menu: a new one is tested without a change here. */
async function pagesOf(page: Page, vigie: string, project: string): Promise<string[]> {
  await open(page, `${vigie}/p/${project}`);
  const links = await page
    .locator(`nav a[href^="/p/${project}"]`)
    .evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
  // Those Vigie comes with, at least.
  expect(links.map((l) => l.split("/")[3]?.split("?")[0])).toEqual(
    expect.arrayContaining(["events", "sessions", "audience", "errors", "performance", "logs"]),
  );
  return ["/", ...links, `/p/${project}/session/session-0`].map((path) => vigie + path);
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test("every page opens with data", async ({ page }) => {
  const errors = errorsOf(page);
  for (const address of await pagesOf(page, VIGIE, "shop")) {
    await open(page, address);
    await expect(page.getByRole("alert"), address).toHaveCount(0);
    await expect(page.locator("main"), address).not.toContainText("Nothing over this period");
  }
  expect(errors).toEqual([]);
});

test("every page opens without data", async ({ page }) => {
  const errors = errorsOf(page);
  for (const address of await pagesOf(page, VIGIE, "nothing")) {
    await open(page, address);
    await expect(page.getByRole("alert"), address).toHaveCount(0);
  }
  // The home page shows every project: only a Vigie that has received nothing leaves it empty.
  await page.route("**/api/query", (route) => route.fulfill({ json: [] }));
  await open(page, VIGIE);
  await expect(page.getByText("No signal over this period")).toBeVisible();
  expect(errors).toEqual([]);
});

test("every page says that a query failed, and stands", async ({ page }) => {
  const addresses = await pagesOf(page, VIGIE, "shop");
  await page.route("**/api/query", (route) =>
    route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"the database is away"}' }),
  );
  const errors = errorsOf(page);
  for (const address of addresses) {
    await open(page, address);
    await expect(page.getByRole("alert").first(), address).toContainText("The query failed");
    await expect(page.getByText("This dashboard failed to render"), address).toHaveCount(0);
  }
  // The browser itself reports each answer 500.
  expect(errors.filter((e) => !e.includes("status of 500"))).toEqual([]);
});

for (const locale of Object.keys(PORTS) as (keyof typeof PORTS)[])
  for (const width of [390, 1440])
    for (const colorScheme of ["light", "dark"] as const)
      test(`no page overflows: ${locale}, ${width} px, ${colorScheme}`, async ({ browser }) => {
        const context = await browser.newContext({
          viewport: { width, height: 900 },
          colorScheme,
          httpCredentials: { username: "admin", password: "admin" },
        });
        const page = await context.newPage();
        for (const address of await pagesOf(page, vigieOf(locale), "shop")) {
          await open(page, address);
          const { wide, dark, lang } = await page.evaluate(() => ({
            wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            // As painted, light text: what the browser asks for proves nothing.
            dark: Number(getComputedStyle(document.body).color.match(/\d+/)?.[0]) > 128,
            lang: document.documentElement.lang,
          }));
          expect({ address, wide, dark, lang }).toEqual({
            address,
            wide: 0,
            dark: colorScheme === "dark",
            lang: locale,
          });
        }
        await context.close();
      });

test("the choices stay in the address, from a page to another and once reloaded", async ({ page }) => {
  await open(page, `${VIGIE}/p/shop/events`);
  await page.getByRole("button", { name: "7 d", exact: true }).click();
  await expect(page).toHaveURL(/period=7d/);
  await page.getByRole("combobox", { name: "Release" }).click();
  await page.getByRole("option", { name: "1.1.0" }).click();
  await expect(page).toHaveURL(/release=1\.1\.0/);

  // Another period keeps the release and what the page itself lets choose.
  await open(page, `${page.url()}&var-event=order_paid`);
  await page.getByRole("button", { name: "30 d", exact: true }).click();
  await expect(page).toHaveURL(/period=30d&release=1\.1\.0&var-event=order_paid$/);
  await page.getByRole("button", { name: "7 d", exact: true }).click();
  await expect(page).toHaveURL(/period=7d&release=1\.1\.0&var-event=order_paid$/);

  const nav = page.getByRole("navigation");
  await nav.getByRole("link", { name: "Logs" }).click();
  await expect(page).toHaveURL(/\/p\/shop\/logs\?period=7d&release=1\.1\.0$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Logs");

  const seen = async (): Promise<object> => ({
    url: page.url(),
    title: await page.locator("h1").innerText(),
    release: await page.getByRole("combobox", { name: "Release" }).innerText(),
    period: await page.getByRole("button", { name: "7 d", exact: true }).getAttribute("aria-pressed"),
    panels: await page.locator("section h2").allInnerTexts(),
  });
  const before = await seen();
  expect(before).toMatchObject({ release: "1.1.0", period: "true" });
  await page.reload();
  await expect(page.locator("section h2").first()).toBeVisible();
  await expect(page.locator("[data-slot=skeleton]")).toHaveCount(0);
  expect(await seen()).toEqual(before);

  await nav.getByRole("button", { name: "shop" }).click();
  await page.getByRole("group", { name: "blog" }).getByRole("option", { name: "Logs" }).click();
  await expect(page).toHaveURL(/\/p\/blog\/logs\?period=7d/);
});

test("what a visitor writes stays text", async ({ page }) => {
  for (const [path, times] of [
    ["events", 1],
    [`events?var-event=${encodeURIComponent(TRAP)}`, 2],
    ["errors", 1],
    ["logs", 1],
    ["session/session-trap", 3],
  ] as const) {
    await open(page, `${VIGIE}/p/trap/${path}`);
    await expect(page.getByText(TRAP).first(), path).toBeVisible();
    expect(await page.getByText(TRAP).count(), path).toBeGreaterThanOrEqual(times);
    await expect(page.locator('img[src="x"]'), path).toHaveCount(0);
    await expect(page, path).not.toHaveTitle("trapped");
  }
});

test("a widget is read without a password until it is deleted", async ({ page, browser }) => {
  await open(page, `${VIGIE}/p/shop/errors`);
  await page.getByRole("button", { name: "Phone widget" }).click();
  await page.getByRole("button", { name: "Create the address" }).click();
  const address = await page.getByRole("link", { name: /Scan/ }).getAttribute("href");
  expect(address).toMatch(/\/w\//);

  const stranger = await browser.newContext({ httpCredentials: undefined });
  const outside = await stranger.newPage();
  expect((await outside.goto(address!))?.status()).toBe(200);
  expect((await stranger.request.get(`${VIGIE}/p/shop/errors`)).status()).toBe(401);

  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("link", { name: /Scan/ })).toHaveCount(0);
  await expect.poll(async () => (await stranger.request.get(address!)).status()).toBe(404);
  await stranger.close();
});

test("one's own device leaves the figures, and comes back on demand", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sessions = page.locator("tbody tr");
  const choice = page.getByRole("checkbox", { name: "With my devices" });
  await open(page, `${VIGIE}/p/own/sessions`);
  await expect(sessions).toHaveCount(3);
  await expect(choice).toHaveCount(0);

  // Nothing tells whose it is.
  await open(page, `${VIGIE}/p/own/session/session-nobody`);
  await expect(page.getByText("order_paid").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /my device/ })).toHaveCount(0);

  await open(page, `${VIGIE}/p/own/session/session-mine`);
  const mark = page.getByRole("button", { name: "This is my device" });
  await expect(mark).toBeInViewport({ ratio: 1 });
  let answer = (): void => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route("**/api/devices/**", async (route) => {
    await held;
    await route.fulfill({ status: 503, json: { error: "try again" } });
  });
  await mark.click();
  await expect(mark).toBeDisabled();
  answer();
  await expect(page.getByRole("alert")).toHaveText("Failed, try again.");
  await expect(mark).toBeEnabled();
  await page.unroute("**/api/devices/**");
  await mark.click();
  await expect(page.getByRole("button", { name: "No longer my device" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Without reloading: the choice appears as soon as there is one to make.
  await page.getByRole("link", { name: "All sessions" }).click();
  await expect(sessions).toHaveCount(2);
  await choice.click();
  await expect(page).toHaveURL(/mine=1/);
  await expect(sessions).toHaveCount(3);
  await page.reload();
  await expect(choice).toBeChecked();
  await expect(sessions).toHaveCount(3);

  for (const complete of ["errors", "logs"]) {
    await open(page, `${VIGIE}/p/own/${complete}`);
    await expect(choice, complete).toHaveCount(0);
  }
  await expect(page.locator("main").getByText("save_retry")).toHaveCount(3);
  await open(page, `${VIGIE}/p/shop/sessions`);
  await expect(choice).toHaveCount(0);

  await open(page, `${VIGIE}/p/own/session/session-mine`);
  await page.getByRole("button", { name: "No longer my device" }).click();
  await expect(mark).toBeVisible();
  await open(page, `${VIGIE}/p/own/sessions`);
  await expect(sessions).toHaveCount(3);
});
