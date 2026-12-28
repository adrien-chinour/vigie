import { expect, it } from "vitest";
import type { Scope } from "./sql.ts";
import { bucket, compile, filters, period, readable, sql } from "./sql.ts";

const scope: Scope = { project: "demo", env: "prod", release: "", since: 1000, until: 2000, step: 60 };

it("sends values apart from the text, each once", () => {
  const evil = "' OR 1=1 --";
  const query = compile(sql`SELECT ${evil}, ${2}, ${1.5}, ${true}, ${["a", "b"]} WHERE x = ${evil}`, scope);
  expect(query.sql).toBe(
    "SELECT {p0:String}, {p1:Int64}, {p2:Float64}, {p3:Bool}, {p4:Array(String)} WHERE x = {p0:String}",
  );
  expect(query.params.p0).toEqual({ type: "String", value: evil });
});

it("inserts a piece of query, its values included", () => {
  const where = sql<never>`name = ${"death"}`;
  const query = compile(sql`SELECT count() FROM signals WHERE ${where} AND x = ${1}`, scope);
  expect(query.sql).toBe("SELECT count() FROM signals WHERE name = {p0:String} AND x = {p1:Int64}");
});

it("keeps the backslashes of a pattern", () => {
  expect(compile(sql`SELECT match(name, '\\d')`, scope).sql).toBe(String.raw`SELECT match(name, '\\d')`);
});

it("fills what the header chose", () => {
  const values = (q: Parameters<typeof compile>[0], s = scope) =>
    Object.values(compile(q, s).params).map((p) => p.value);
  expect(values(filters)).toEqual(["demo", "prod", 1000, 2000]);
  expect(values(filters, { ...scope, release: "1.0" })).toEqual(["demo", "prod", "1.0", 1000, 2000]);
  expect(values(filters, { ...scope, project: "", release: "1.0" })).toEqual([1000, 2000]);
  expect(values(period)).toEqual([1000, 2000]);
  expect(values(bucket)).toEqual([60]);
});

it("shows a query one can paste elsewhere", () => {
  const query = compile(
    sql`
      SELECT ${"it's"}
      FROM signals
        ${sql``}
        WHERE x IN ${["a"]}`,
    scope,
  );
  expect(readable(query)).toBe("SELECT 'it\\'s'\nFROM signals\n  WHERE x IN ['a']");
});
