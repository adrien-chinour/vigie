import { isIPv6 } from "node:net";
import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";

/** One home, or one server, holds a whole /64 of IPv6 addresses: they count as one. */
function homeOf(address: string): string {
  // Some proxies add the port, which changes at every connection.
  const [, alone = address] = /^\[(.+)\](?::\d+)?$/.exec(address) ?? /^([\d.]+):\d+$/.exec(address) ?? [];
  const [plain = ""] = alone.split("%");
  if (!isIPv6(plain)) return alone;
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
 * it sets for sure, `X-Forwarded-For` by default. Of a list, the last address counts: the nearest proxy adds it, those
 * before being the visitor's word. Without the header, the address of the connection.
 */
export function clientOf(c: Context, trusted?: string): string {
  const last = (name: string): string | undefined => c.req.header(name)?.split(",").at(-1);
  const said = (trusted && last(trusted)) || last("x-forwarded-for");
  const { incoming } = (c.env ?? {}) as Partial<HttpBindings>;
  return homeOf((said || incoming?.socket.remoteAddress || "").trim());
}
