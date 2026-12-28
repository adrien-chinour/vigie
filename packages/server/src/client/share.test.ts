import { expect, it } from "vitest";
import { panelOf } from "./share.ts";
import type { Scope } from "./sql.ts";
import { filters, sql } from "./sql.ts";

const scope: Scope = { project: "demo", env: "prod", release: "", since: 1000, until: 2000, step: 60 };

it("leaves the clock of a query open, and shows a unit at work", () => {
  const panel = panelOf(
    {
      title: "Paid",
      query: sql`SELECT 1 WHERE ${filters}`,
      rows: [{ kind: "a", paid: 1250 }],
      shared: { kind: "names", write: (n) => `${n / 100} €`, name: (n) => n.toUpperCase() },
    },
    scope,
  );
  expect(panel?.sql).toContain("{since:Int64}");
  expect(panel).toMatchObject({
    columns: { kind: "string", paid: "number" },
    example: { value: 1250, text: "12.5 €" },
    names: { a: "A" },
  });
});

it("does not offer a query that took the clock as a value", () => {
  const query = sql`SELECT 1 WHERE at > ${scope.since}`;
  expect(panelOf({ title: "x", query, rows: [], shared: { kind: "value" } }, scope)).toBeUndefined();
});
