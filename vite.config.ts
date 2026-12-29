import { defineConfig } from "vite-plus";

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
    // The integration tests need the ClickHouse of compose.yaml.
    include:
      mode === "integration"
        ? ["packages/*/src/**/*.int.test.ts"]
        : ["packages/*/src/**/!(*.int).test.{ts,tsx}", "scripts/**/*.test.ts"],
  },
}));
