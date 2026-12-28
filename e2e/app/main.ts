/** The smallest application that uses the SDK. */
import { createVigie } from "../../packages/sdk/src/browser.ts";
import { payWithoutCard } from "./payment.ts";

const vigie = createVigie({
  project: "shop",
  release: "1.0.0",
  endpoint: "/api/vigie",
  route: (url) => url.pathname,
});
const said = document.querySelector("#said")!;
let orders = 0;
document.querySelector("#order")!.addEventListener("click", () => {
  vigie.event("order_paid", { total: 42 });
  said.textContent = `Orders: ${++orders}`;
});
document.querySelector("#crash")!.addEventListener("click", () => payWithoutCard());
