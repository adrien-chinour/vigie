import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Cells, Steps } from "./charts.tsx";
import type { Vigie } from "./context.ts";
import { createLink, VigieContext } from "./context.ts";
import { createFormat } from "./format.ts";
import { parse } from "./location.ts";
import { MESSAGES } from "./messages.ts";
import { pointsOf, scaleOf } from "./panels.tsx";
import { Data } from "./parts.tsx";
import { SignalList } from "./signals.tsx";
import { TooltipProvider } from "./ui/tooltip.tsx";

const view = parse(new URL("http://x/p/shop/events?period=7d&release=1&var-event=paid"));
const vigie: Vigie = {
  config: { title: "Vigie", locale: "en" },
  messages: MESSAGES.en,
  format: createFormat("en"),
  view,
  scope: { project: "shop", env: "prod", release: "", since: 0, until: 1, step: 1 },
  link: createLink(view),
};
const draw = (node: ReactNode): string =>
  renderToStaticMarkup(
    <VigieContext value={vigie}>
      <TooltipProvider>{node}</TooltipProvider>
    </VigieContext>,
  );
const text = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const unit = (n: number): string => `${n}u`;

it("links elsewhere without the variables of the dashboard left", () => {
  const { link } = vigie;
  expect(link({ release: "2" })).toBe("/p/shop/events?period=7d&release=2&var-event=paid");
  expect(link({ dashboard: "sessions" })).toBe("/p/shop/sessions?period=7d&release=1");
  expect(link({ session: "s1" })).toBe("/p/shop/session/s1?period=7d&release=1");
  expect(link({ project: "other" })).toBe("/p/other?period=7d");
  expect(link({ project: "" })).toBe("/?period=7d");
});

it("says what each step of a funnel keeps and loses", () => {
  const items = [
    { label: "Seen", value: 200 },
    { label: "Tried", value: 100 },
    { label: "Paid", value: 20 },
  ];
  expect(text(draw(<Steps items={items} unit={unit} />))).toBe(
    "Seen 200u 100% Tried 50% lost 100u 50% Paid 80% lost 20u 10%",
  );
});

it("counts nothing as zero, and leaves a hole for a missing measure", () => {
  const rows = [{ t: 0, p95: 10 }];
  expect(pointsOf(rows, [0, 1], ["p95"], 0)).toEqual([
    { t: 0, p95: 10 },
    { t: 1, p95: 0 },
  ]);
  expect(pointsOf(rows, [0, 1], ["p95"], null)[1]).toEqual({ t: 1, p95: null });
});

it("fills the cells a heatmap lacks", () => {
  const cells = [
    { x: "Mon", y: "8 h", value: 2 },
    { x: "Tue", y: "9 h", value: 4 },
  ];
  expect(text(draw(<Cells cells={cells} unit={unit} />))).toContain("8 h 2u 0u 9 h 0u 4u");
});

it("shows what a browser sent as text only", () => {
  expect(draw(<Data json={'{"a":"<img src=x>","b":{"c":1}}'} />)).toContain("&lt;img src=x&gt;");
  expect(text(draw(<Data json="{" />))).toBe("");
});

it("links a log line to its session, and says a long silence inside one", () => {
  const row = {
    session: "s1",
    source: "server",
    kind: "log",
    name: "saved",
    level: "info",
    value: null,
    message: "",
    stack: "",
    release: "1",
    data: "{}",
  } as const;
  const rows = [
    { ...row, t: 0 },
    { ...row, t: 600_000 },
  ];
  expect(draw(<SignalList rows={rows} />)).toContain('href="/p/shop/session/s1?period=7d&amp;release=1"');
  expect(text(draw(<SignalList rows={rows} start={0} />))).toContain("10 min without a signal");
});

it("keeps the places of a scale that nobody reached", () => {
  expect(
    scaleOf([
      [4, 1],
      [1, 7],
    ]),
  ).toEqual([
    { t: 1, value: 7 },
    { t: 2, value: 0 },
    { t: 3, value: 0 },
    { t: 4, value: 1 },
  ]);
  expect(
    scaleOf([
      [0.5, 2],
      [1.5, 3],
    ]),
  ).toHaveLength(2);
});
