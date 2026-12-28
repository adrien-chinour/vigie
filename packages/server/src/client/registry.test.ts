import { expect, it } from "vitest";
import { defineDashboard, select, text, toggle, valuesOf } from "./define.ts";
import { Registry } from "./registry.ts";

const make = (title: string, project?: string, order?: number) =>
  defineDashboard({
    title,
    ...(project ? { project } : {}),
    ...(order ? { order } : {}),
    render: () => null,
  });
const builtIn = { home: make("Home"), events: make("Events", "*", 1), sessions: make("Sessions", "*", 2) };
const slugs = (r: Registry, project: string) => r.list(project).map((e) => e.slug);

it("finds the files of an instance, and ignores the parts", () => {
  const registry = new Registry(builtIn, {
    "shop/orders.tsx": { default: make("Orders", "shop") },
    "shop/map.tsx": { Map: () => null },
    "costs.tsx": { default: make("Costs") },
  });
  expect(slugs(registry, "shop")).toEqual(["events", "sessions", "orders"]);
  expect(slugs(registry, "other")).toEqual(["events", "sessions"]);
  expect(slugs(registry, "")).toEqual(["costs", "home"]);
  expect(registry.find("shop", "orders")?.title).toBe("Orders");
  expect(registry.find("other", "orders")).toBeUndefined();
  expect(registry.find("shop", "")?.title).toBe("Events");
});

it("lets a file replace a built-in dashboard, everywhere or for one project", () => {
  const registry = new Registry(builtIn, {
    "sessions.tsx": { default: make("My sessions", "*") },
    "shop/events.tsx": { default: make("Shop events", "shop") },
  });
  expect(registry.find("other", "sessions")?.title).toBe("My sessions");
  expect(registry.find("shop", "events")?.title).toBe("Shop events");
  expect(registry.find("other", "events")?.title).toBe("Events");
});

it("reads the variables from the address, typed", () => {
  const variables = { zone: select("Zone", ["a"]), search: text("Search"), errors: toggle("Errors") };
  expect(valuesOf(variables, { zone: "a", errors: "", other: "x" })).toEqual({
    zone: "a",
    search: "",
    errors: true,
  });
  defineDashboard({
    title: "Types",
    variables,
    render: ({ zone, errors }) => {
      zone.trim();
      // @ts-expect-error -- a toggle is a boolean
      errors.trim();
      return null;
    },
  });
});
