import { defineConfig } from "vite-plus";

const UNIT = "{packages/*/src,scripts}/**/!(*.int).test.{ts,tsx}";
/** They need the ClickHouse of compose.yaml. */
const INTEGRATION = "packages/*/src/**/*.int.test.ts";

export default defineConfig(({ mode }) => ({
  fmt: {
    ignorePatterns: ["docs/**", "**/*.md", "**/dist/**", "**/types/**", "**/.vigie/**"],
    printWidth: 110,
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["**/dist/**", "**/types/**", "**/.vigie/**"],
    // shadcn/ui, kept as it comes so that it can be updated.
    overrides: [
      { files: ["**/client/ui/*.tsx"], rules: { "typescript/restrict-template-expressions": "off" } },
    ],
  },
  test: {
    environment: "node",
    // The queries are only worth what the database answers: coverage counts both.
    include: mode === "coverage" ? [UNIT, INTEGRATION] : [mode === "integration" ? INTEGRATION : UNIT],
    coverage: {
      enabled: mode === "coverage",
      provider: "v8",
      include: ["packages/*/src/**/*.{ts,tsx}"],
      // shadcn/ui, kept as it comes.
      exclude: ["**/*.test.*", "packages/server/src/client/ui/**"],
      reporter: ["text", "json-summary"],
      // The rest of the client is shown only: `pnpm test:e2e` is what tries it.
      thresholds: Object.fromEntries(
        ["packages/sdk/src/**", "packages/cli/src/**", "packages/server/src/server/**"].map((part) => [
          part,
          { lines: 80 },
        ]),
      ),
    },
  },
}));
