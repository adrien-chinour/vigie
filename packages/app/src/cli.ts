#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { InlineConfig } from "vite";
import type { Config } from "./config.ts";
import { findAccess, keepAccess, query } from "./access.ts";
import { importFile } from "./import.ts";
import { read, READ_COMMANDS, READ_USAGE, UsageError } from "./read.ts";
import { hashKey, parseKeys } from "./server/ingest.ts";
import { start } from "./server/start.ts";

const USAGE = `${READ_USAGE}

From the folder of an instance:
  vigie dev                  dashboards refreshed as you write them
  vigie build                everything to run, in dist/ (node dist/server.js)
  vigie key <project> <env>  a write key, and its line for VIGIE_KEYS
  vigie token                a token for vigie login, and its line for VIGIE_TOKENS
  vigie import <project> <env> <file.jsonl> [--resume]
                             a history kept elsewhere, sent to VIGIE_URL (http://localhost:3100)`;

const NAME = "@adrien-chinour/vigie-app";
const instance = process.cwd();
const home = resolve(import.meta.dirname, "..");
const migrations = resolve(home, "migrations");
/** Entry points written by us, from what the instance holds. */
const work = resolve(instance, ".vigie");
/** Pages of the instance that need no password. */
const about = resolve(instance, "about");
const configFile = resolve(instance, "vigie.config.ts");

async function prepare(): Promise<Config> {
  const found = existsSync(configFile);
  const { default: config = {} } = found
    ? ((await import(pathToFileURL(configFile).href)) as { default?: Config })
    : {};
  const theme = config.theme && resolve(instance, config.theme);
  if (theme && !existsSync(theme)) throw new Error(`theme not found: ${theme}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(resolve(work, "public"), { recursive: true });
  await cp(resolve(home, "favicon.svg"), resolve(work, "public/favicon.svg"));
  const own = resolve(instance, "public");
  if (existsSync(own)) await cp(own, resolve(work, "public"), { recursive: true });
  const files: Record<string, string> = {
    "index.html": `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <meta name="color-scheme" content="light dark" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <title>Vigie</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.ts"></script>
  </body>
</html>
`,
    "main.ts": `import { mount } from "${NAME}/mount";
import "./styles.css";

void mount(
  import.meta.glob(["../dashboards/**/*.{ts,tsx}", "!**/*.test.*"], { eager: true }),
  "../dashboards/",
);
`,
    "styles.css": `@import "${NAME}/styles.css";
${theme ? `@import ${JSON.stringify(theme)};\n` : ""}@source "../dashboards";
`,
    "server.ts": `import { start } from "${NAME}/server";
${found ? `import config from "../vigie.config.ts";` : "const config = {};"}

const dir = import.meta.dirname;
await start(config, {
  migrations: \`\${dir}/migrations\`,
  pages: \`\${dir}/public\`,
${existsSync(about) ? '  about: dir + "/about",\n' : ""}  port: Number(process.env.PORT ?? 3000),
});
`,
  };
  for (const [name, content] of Object.entries(files)) await writeFile(resolve(work, name), content);
  return config;
}

async function pages(): Promise<InlineConfig> {
  const [{ default: react }, { default: tailwindcss }] = await Promise.all([
    import("@vitejs/plugin-react"),
    import("@tailwindcss/vite"),
  ]);
  return {
    configFile: false,
    root: work,
    plugins: [react(), tailwindcss()],
    resolve: { dedupe: ["react", "react-dom"], alias: { "@": instance } },
  };
}

async function dev(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { ADMIN_USER = "admin", ADMIN_PASSWORD = "admin", PORT = "3100" } = process.env;
  Object.assign(process.env, { ADMIN_USER, ADMIN_PASSWORD });
  const config = await prepare();
  const port = await start(config, { migrations, about, port: 0, hostname: "127.0.0.1" });
  const target = `http://127.0.0.1:${port}`;
  const { createServer } = await import("vite");
  const server = await createServer({
    ...(await pages()),
    server: {
      port: Number(PORT),
      strictPort: true,
      fs: { allow: [instance, home] },
      proxy: {
        "/api/health": target,
        // On one's own machine the password is given for us. Vite answers this machine only.
        "/api": {
          target,
          headers: { Authorization: `Basic ${btoa(`${ADMIN_USER}:${ADMIN_PASSWORD}`)}` },
        },
        "/ingest": target,
        "/about": target,
      },
    },
  });
  await server.listen();
  server.printUrls();
}

async function build(): Promise<void> {
  await prepare();
  const { build: run } = await import("vite");
  const out = resolve(instance, "dist");
  await rm(out, { recursive: true, force: true });
  await run({
    ...(await pages()),
    // Fonts stay files: the content policy refuses data: ones.
    build: { outDir: resolve(out, "public"), emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
  });
  // One file with all it needs: nothing to install where it runs.
  await run({
    configFile: false,
    root: work,
    publicDir: false,
    logLevel: "warn",
    ssr: { noExternal: true },
    build: {
      ssr: "server.ts",
      outDir: out,
      emptyOutDir: false,
      target: "node24",
      rollupOptions: { output: { format: "es", entryFileNames: "server.js" } },
    },
  });
  if (existsSync(about)) await cp(about, resolve(out, "about"), { recursive: true });
  await cp(migrations, resolve(out, "migrations"), { recursive: true });
  await writeFile(resolve(out, "package.json"), '{ "type": "module" }\n');
}

function key(project = "", env = ""): void {
  const secret = randomBytes(24).toString("base64url");
  const line = `${project}:${env}:${hashKey(secret)}`;
  parseKeys(line);
  console.log(`VIGIE_KEY=${secret}\nVIGIE_KEYS+=${line}`);
}

function token(): void {
  const secret = randomBytes(24).toString("base64url");
  console.log(`token: ${secret}\nVIGIE_TOKENS+=${hashKey(secret)}`);
}

async function login(url = ""): Promise<void> {
  if (!URL.canParse(url)) throw new UsageError("vigie login <url> expected");
  if (process.stdin.isTTY) console.error("Paste the token, then Enter and Ctrl+D:");
  let secret = "";
  for await (const chunk of process.stdin) secret += String(chunk);
  secret = secret.trim();
  await query({ url, authorization: `Bearer ${secret}` }, { sql: "SELECT 1", params: {} });
  console.log(`${url} answers; kept in ${await keepAccess(url, secret)}`);
}

async function ask(args: string[]): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const access = await findAccess();
  console.log(await read(args, (asked) => query(access, asked)));
}

async function load(options: string[]): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const [project, env, file] = options.filter((o) => !o.startsWith("--"));
  if (!project || !env || !file) throw new UsageError("vigie import <project> <env> <file.jsonl> expected");
  const { ADMIN_USER = "admin", ADMIN_PASSWORD = "admin", PORT = "3100" } = process.env;
  const refused = await importFile({
    project,
    env,
    file,
    url: process.env.VIGIE_URL ?? `http://localhost:${PORT}`,
    user: ADMIN_USER,
    password: ADMIN_PASSWORD,
    resume: options.includes("--resume"),
  });
  if (refused) process.exitCode = 1;
}

async function run([command = "", ...args]: string[]): Promise<void> {
  if (command === "dev") await dev();
  else if (command === "build") await build();
  else if (command === "key") key(...args);
  else if (command === "token") token();
  else if (command === "login") await login(...args);
  else if (command === "import") await load(args);
  else if (READ_COMMANDS.includes(command)) await ask([command, ...args]);
  else if (["help", "--help", "-h"].includes(command)) console.log(USAGE);
  else throw new UsageError(command ? `unknown command "${command}"` : "a command is expected");
}

try {
  await run(process.argv.slice(2));
} catch (e) {
  // A stack helps with a failure of ours, not with a wrong word or a server that is away.
  if (e instanceof UsageError) console.error(`${e.message}\n\n${USAGE}`);
  else
    console.error(
      ["dev", "build"].includes(process.argv[2] ?? "")
        ? e
        : `vigie: ${e instanceof Error ? e.message : String(e)}`,
    );
  process.exitCode = 1;
}
