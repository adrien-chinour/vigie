import { expect, it } from "vitest";
import { publicConfig } from "./config.ts";

it("lets the environment win over the file", () => {
  expect(publicConfig({ title: "A", locale: "fr" }, {})).toEqual({ title: "A", locale: "fr" });
  expect(publicConfig({ title: "A" }, { VIGIE_TITLE: "B", VIGIE_LOCALE: "fr" })).toEqual({
    title: "B",
    locale: "fr",
  });
  expect(publicConfig({}, { VIGIE_LOCALE: "xx" })).toEqual({ title: "Vigie", locale: "en" });
});
