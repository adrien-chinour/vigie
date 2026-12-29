import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { sources } from "./build.ts";

const root = join(import.meta.dirname, "../..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const codeOf = (path: string): string[] =>
  readdirSync(join(root, path), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
    .map((file) => read(join(path, file)));
const all = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((m) => m[1]!);
const names = (list: string): string[] =>
  list
    .split(",")
    .map((name) => /^\s*(\w+)/.exec(name)?.[1])
    .filter((name) => name !== undefined);

const guide = (await sources()).map((s) => s.text).join("\n");
const withoutBlocks = guide.replace(/^```.*?^```/gms, "");
/** What the prose names between backquotes: an example that happens to use a thing does not explain it. */
const said = all(withoutBlocks, /`([^`]+)`/g);
const missing = (wanted: readonly string[]): string[] =>
  wanted.filter(
    (name) => !said.some((code) => code.startsWith(name) && !/^[\w-]/.test(code.slice(name.length))),
  );

const exported = all(read("packages/server/src/client/index.ts"), /export (?:type )?\{([^}]+)\}/g).flatMap(
  names,
);

/** Set by the system, not by whoever runs Vigie. */
const SYSTEM = new Set(["HOME", "USERPROFILE"]);
const servers = [...codeOf("packages/server/src"), ...codeOf("packages/cli/src")].join("\n");
const variables = [
  ...all(servers, /\benv\.([A-Z][A-Z_]+)/g),
  ...all(servers, /required\("([A-Z_]+)"\)/g),
  ...all(servers, /\{([^{}]+)\} = (?:process\.)?env;/g).flatMap(names),
  ...all(read("install.sh"), /\$\{(VIGIE_[A-Z_]+)/g),
].filter((name) => !SYSTEM.has(name));

const reading = read("packages/cli/src/read.ts");
const command = read("packages/cli/src/main.ts");
const commands = [
  ...all(reading, /^ {2}(\w+): \{\n {4}takes:/gm),
  ...all(command, /command === "(\w+)"/g),
  ...all(command, /\["(\w+)", "--/g),
].map((name) => `vigie ${name}`);
const options = [
  ...all(reading, /([\w-]+)"?: \{ type: "(?:string|boolean)"/g).map((name) => `--${name}`),
  ...all(command, /includes\("(--\w+)"\)/g),
];
const serverCommands = all(read("packages/server/src/main.ts"), /^ {2}(vigie-server \w+) /gm);

it("finds what there is to explain", () => {
  expect(exported).toEqual(expect.arrayContaining(["defineDashboard", "Unit", "SignalRow"]));
  expect(variables).toEqual(
    expect.arrayContaining([
      "CLICKHOUSE_URL",
      "VIGIE_KEYS",
      "VIGIE_LOCALE",
      "PORT",
      "ADMIN_USER",
      "VIGIE_BIN",
    ]),
  );
  expect(commands).toEqual(
    expect.arrayContaining(["vigie errors", "vigie login", "vigie import", "vigie version"]),
  );
  expect(options).toEqual(expect.arrayContaining(["--json", "--limit", "--resume"]));
  expect(serverCommands).toEqual(expect.arrayContaining(["vigie-server key", "vigie-server build"]));
});

it("explains every export of @vigie/dashboards", () => {
  expect(missing(exported)).toEqual([]);
});

it("explains every environment variable", () => {
  expect(missing(variables)).toEqual([]);
});

it("explains every command and its options", () => {
  expect(missing([...commands, ...options, ...serverCommands])).toEqual([]);
});

it("names nothing that does not exist", () => {
  const imported = all(guide, /import (?:type )?\{([^}]+)\} from "@vigie\/dashboards"/g).flatMap(names);
  expect(imported.filter((name) => name !== "type" && !exported.includes(name))).toEqual([]);
  // VIGIE_KEY and VIGIE_URL of a project are names of our choosing, which the examples read themselves.
  const known = new Set([...variables, "VIGIE_KEY"]);
  expect(
    all(guide, /\b((?:VIGIE|CLICKHOUSE|ADMIN)_[A-Z_]*[A-Z])\b/g).filter((name) => !known.has(name)),
  ).toEqual([]);
  const asked = all(guide, /(?:^|`)vigie ([a-z]+)/gm);
  expect(asked.filter((name) => !commands.includes(`vigie ${name}`))).toEqual([]);
});
