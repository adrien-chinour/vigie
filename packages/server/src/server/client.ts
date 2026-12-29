import { isIPv6 } from "node:net";
import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";

/** One home, or one server, holds a whole /64 of IPv6 addresses: they count as one. */
function homeOf(address: string): string {
  const [plain = ""] = address.split("%");
  if (!isIPv6(plain)) return address;
  // Written in one way only: lower case, no useless zero, IPv4 in hexadecimal.
  const [head = "", tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split("::");
  const groups = (text = ""): string[] => (text ? text.split(":") : []);
  const [first, last] = [groups(head), groups(tail)];
  const all = [...first, ...Array<string>(8 - first.length - last.length).fill("0"), ...last];
  if (all.slice(0, 6).join(":") !== "0:0:0:0:0:ffff") return `${all.slice(0, 4).join(":")}::/64`;
  return all
    .slice(6)
    .map((group) => parseInt(group, 16))
    .flatMap((n) => [n >> 8, n & 255])
    .join(".");
}

/**
 * Who asks, to count the attempts apart. A header is only worth what the proxy in front makes of it: `trusted` is the one
 * it sets for sure. By default, the last address of `X-Forwarded-For`, which the nearest proxy adds, those before being
 * the visitor's word; without a proxy, the address of the connection.
 */
export function clientOf(c: Context, trusted?: string): string {
  const said = trusted && c.req.header(trusted);
  const added = c.req.header("x-forwarded-for")?.split(",").at(-1);
  const { incoming } = (c.env ?? {}) as Partial<HttpBindings>;
  return homeOf((said || added || incoming?.socket.remoteAddress || "").trim());
}
