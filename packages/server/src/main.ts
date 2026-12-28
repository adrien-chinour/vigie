#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { InlineConfig } from "vite";
import type { Config } from "./config.ts";
import { home, provide } from "./provide.ts";
import { ICONS, PAPER } from "./server/pwa.ts";

const USAGE = `From the folder of an instance:
  vigie-server               runs it as built, or the standard one when the folder holds nothing
  vigie-server dev           runs it with its dashboards refreshed as they are written
  vigie-server build         compiles its dashboards, in dist/
  vigie-server types         writes .vigie/tsconfig.json, for an editor to know what dashboards import
Anywhere:
  vigie-server key <project> <env>  a write key, and its line for VIGIE_KEYS
  vigie-server token                a token for vigie login, and its line for VIGIE_TOKENS`;

class UsageError extends Error {}

const instance = process.cwd();
const migrations = resolve(home, "migrations");
/** Entry points and types written by us, from what the instance holds. */
const work = resolve(instance, ".vigie");
const out = resolve(instance, "dist");
const configFile = resolve(instance, "vigie.config.ts");
const quoted = (path: string): string => JSON.stringify(path);

async function types(): Promise<void> {
  // The image carries declarations; from a checkout the sources do.
  const built = resolve(home, "types");
  const shipped = existsSync(resolve(built, "react"));
  if (shipped) await cp(built, resolve(work, "types"), { recursive: true });
  const at = (name: string, source: string): string[] => [
    shipped ? `./types/${name}.d.ts` : `./${relative(work, resolve(home, source))}`,
  ];
  const paths: Record<string, string[]> = {
    "@vigie/dashboards": at("client/index", "src/client/index.ts"),
    "@vigie/dashboards/ui": at("client/ui", "src/client/ui.ts"),
    "@vigie/dashboards/config": at("config", "src/config.ts"),
    ...(shipped
      ? {
          react: ["./types/react/index.d.ts"],
          "react/*": ["./types/react/*"],
          csstype: ["./types/csstype/index.d.ts"],
        }
      : {
          react: [`./${relative(work, resolve(home, "node_modules/@types/react"))}`],
          "react/*": [`./${relative(work, resolve(home, "node_modules/@types/react"))}/*`],
        }),
  };
  const config = {
    compilerOptions: {
      target: "es2024",
      lib: ["es2024", "dom", "dom.iterable"],
      module: "esnext",
      moduleResolution: "bundler",
      jsx: "react-jsx",
      strict: true,
      noUncheckedIndexedAccess: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      skipLibCheck: true,
      types: [],
      paths,
    },
  };
  await writeFile(resolve(work, "tsconfig.json"), `${JSON.stringify(config, null, 2)}\n`);
}

async function prepare(): Promise<Config> {
  const { runnerImport } = await import("vite");
  const found = existsSync(configFile);
  const { default: config = {} } = found
    ? (await runnerImport<{ default?: Config }>(configFile, { configFile: false, plugins: [provide()] }))
        .module
    : {};
  const theme = config.theme && resolve(instance, config.theme);
  if (theme && !existsSync(theme)) throw new Error(`theme not found: ${theme}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(resolve(work, "public"), { recursive: true });
  // Vite prepares the libraries of the root, which is here, where nothing is installed.
  await mkdir(resolve(work, "node_modules"));
  for (const name of ["react", "react-dom", "recharts"])
    await symlink(resolve(home, "node_modules", name), resolve(work, "node_modules", name));
  await cp(resolve(home, "favicon.svg"), resolve(work, "public/favicon.svg"));
  for (const name of ICONS) await cp(resolve(home, "icons", name), resolve(work, "public", name));
  const own = resolve(instance, "public");
  if (existsSync(own)) await cp(own, resolve(work, "public"), { recursive: true });
  await types();
  const files: Record<string, string> = {
    "index.html": `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="robots" content="noindex" />
    <meta name="color-scheme" content="light dark" />
    <meta name="theme-color" content="${PAPER.light}" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="${PAPER.dark}" media="(prefers-color-scheme: dark)" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />
    <title>Vigie</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.ts"></script>
  </body>
</html>
`,
    "main.ts": `import { mount } from ${quoted(resolve(home, "src/client/mount.tsx"))};
import "./styles.css";

void mount(
  import.meta.glob(["../dashboards/**/*.{ts,tsx}", "!**/*.test.*"], { eager: true }),
  "../dashboards/",
);
`,
    "styles.css": `@import ${quoted(resolve(home, "styles.css"))};
${theme ? `@import ${quoted(theme)};\n` : ""}@source "../dashboards";
`,
    "server.ts": `import { start } from ${quoted(resolve(home, "src/server/start.ts"))};
${found ? `import config from "../vigie.config.ts";` : "const config = {};"}

const dir = import.meta.dirname;
await start(config, {
  migrations: \`\${dir}/migrations\`,
  pages: \`\${dir}/public\`,
  port: Number(process.env.PORT ?? 3000),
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
    cacheDir: resolve(work, "cache"),
    plugins: [provide(), react(), tailwindcss()],
    resolve: { alias: { "@": instance } },
  };
}

async function dev(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { ADMIN_USER = "admin", ADMIN_PASSWORD = "admin", HOST = "127.0.0.1", PORT = "3100" } = process.env;
  Object.assign(process.env, { ADMIN_USER, ADMIN_PASSWORD });
  const config = await prepare();
  const { start } = await import("./server/start.ts");
  const port = await start(config, { migrations, port: 0, hostname: "127.0.0.1" });
  const target = `http://127.0.0.1:${port}`;
  const signedIn = `Basic ${Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString("base64")}`;
  const own = HOST === "127.0.0.1";
  // On one's own machine the password is given for us.
  const asked = own ? { target, headers: { Authorization: signedIn } } : target;
  const base = await pages();
  const { createServer } = await import("vite");
  const server = await createServer({
    ...base,
    plugins: [
      ...(base.plugins ?? []),
      {
        // Seen from other machines, or from a container, the pages ask for the password themselves.
        name: "vigie-password",
        configureServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            // These have their own doors: a password, a token or a key.
            const { url = "" } = req;
            const open = /^\/(?:ingest|api|w)\//.test(url) || ICONS.some((name) => url === `/${name}`);
            if (own || open || req.headers.authorization === signedIn) return next();
            res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Vigie"' }).end();
          });
        },
      },
    ],
    server: {
      host: HOST,
      port: Number(PORT),
      strictPort: true,
      // The sources of Vigie and its libraries, two folders above.
      fs: { allow: [instance, resolve(home, "../..")] },
      proxy: {
        "/api/health": target,
        "/api": asked,
        "/manifest.webmanifest": asked,
        "/sw.js": asked,
        "/ingest": target,
        // Under the address asked for: the page gives it to Claude.
        "/w/": { target },
      },
    },
  });
  await server.listen();
  if (own) server.printUrls();
}

async function build(): Promise<void> {
  await prepare();
  const { build: run } = await import("vite");
  await rm(out, { recursive: true, force: true });
  await run({
    ...(await pages()),
    // Fonts stay files: the content policy refuses data: ones.
    build: { outDir: resolve(out, "public"), emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
  });
  // One file with all it needs.
  await run({
    configFile: false,
    root: work,
    publicDir: false,
    logLevel: "warn",
    plugins: [provide()],
    ssr: { noExternal: true },
    build: {
      ssr: "server.ts",
      outDir: out,
      emptyOutDir: false,
      target: "node24",
      rollupOptions: { output: { format: "es", entryFileNames: "server.js" } },
    },
  });
  await cp(migrations, resolve(out, "migrations"), { recursive: true });
  await writeFile(resolve(out, "package.json"), '{ "type": "module" }\n');
}

async function serve(): Promise<void> {
  const built = resolve(out, "server.js");
  if (!existsSync(built) && ["dashboards", "vigie.config.ts"].some((name) => existsSync(name)))
    throw new UsageError("these dashboards are not compiled: vigie-server build, or vigie-server dev");
  const file = existsSync(built) ? built : resolve(home, "standard/dist/server.js");
  if (!existsSync(file)) throw new UsageError("nothing to run here");
  await import(pathToFileURL(file).href);
}

async function key(project = "", env = ""): Promise<void> {
  const { hashKey, parseKeys } = await import("./server/ingest.ts");
  const secret = randomBytes(24).toString("base64url");
  const line = `${project}:${env}:${hashKey(secret)}`;
  parseKeys(line);
  console.log(`VIGIE_KEY=${secret}\nVIGIE_KEYS+=${line}`);
}

async function token(): Promise<void> {
  const { hashKey } = await import("./server/ingest.ts");
  const secret = randomBytes(24).toString("base64url");
  console.log(`token: ${secret}\nVIGIE_TOKENS+=${hashKey(secret)}`);
}

async function run([command = "serve", ...args]: string[]): Promise<void> {
  if (command === "serve") await serve();
  else if (command === "dev") await dev();
  else if (command === "build") await build();
  else if (command === "types") {
    await mkdir(work, { recursive: true });
    await types();
  } else if (command === "key") await key(...args);
  else if (command === "token") await token();
  else if (["help", "--help", "-h"].includes(command)) console.log(USAGE);
  else throw new UsageError(`unknown command "${command}"`);
}

try {
  await run(process.argv.slice(2));
} catch (e) {
  // A stack helps with a failure of ours, not with a wrong word.
  if (e instanceof UsageError) console.error(`${e.message}\n\n${USAGE}`);
  else console.error(["key", "token"].includes(process.argv[2] ?? "") && e instanceof Error ? e.message : e);
  process.exit(1);
}
