import { expect, it } from "vitest";
import { href, parse } from "./location.ts";

it.each([
  "/",
  "/?period=7d",
  "/d/costs/by-month",
  "/p/shop",
  "/p/shop/events?var-event=order_paid",
  "/p/shop/map/deaths?env=dev&period=30d&release=1.0.0&var-errors=",
  "/p/shop/session/abc123?period=1h",
  "/p/shop/sessions?release=1.0.0&mine=1&var-errors=",
])("reads back the address it wrote: %s", (address) => {
  expect(href(parse(new URL(address, "http://x")))).toBe(address);
});

it("survives an odd address", () => {
  expect(parse(new URL("http://x/p/%E0%A4%A/x?period=toString"))).toMatchObject({ slug: "x", period: "24h" });
});
