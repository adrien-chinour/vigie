import pkg from "../package.json" with { type: "json" };
import { findAccess, keepAccess, query } from "./access.ts";
import { importFile } from "./import.ts";
import { read, READ_COMMANDS, READ_USAGE, UsageError } from "./read.ts";

const USAGE = `${READ_USAGE}
  vigie import <project> <env> <file.jsonl> [--resume]
                                            a history kept elsewhere, sent with its dates (VIGIE_USER,
                                            VIGIE_PASSWORD: the account of the dashboards)
  vigie version

VIGIE_URL and VIGIE_TOKEN win over what vigie login kept.`;

async function login(url = ""): Promise<void> {
  if (!URL.canParse(url)) throw new UsageError("vigie login <url> expected");
  if (process.stdin.isTTY) console.error("Paste the token, then Enter and Ctrl+D:");
  let secret = "";
  for await (const chunk of process.stdin) secret += String(chunk);
  secret = secret.trim();
  await query({ url, authorization: `Bearer ${secret}` }, { sql: "SELECT 1", params: {} });
  console.log(`${url} answers; kept in ${await keepAccess(url, secret)}`);
}

async function load(options: string[]): Promise<void> {
  const [project, env, file] = options.filter((o) => !o.startsWith("--"));
  if (!project || !env || !file) throw new UsageError("vigie import <project> <env> <file.jsonl> expected");
  const { VIGIE_USER = "admin", VIGIE_PASSWORD = "admin" } = process.env;
  const refused = await importFile({
    project,
    env,
    file,
    url: (await findAccess()).url,
    user: VIGIE_USER,
    password: VIGIE_PASSWORD,
    resume: options.includes("--resume"),
  });
  if (refused) process.exitCode = 1;
}

async function run([command = "", ...args]: string[]): Promise<void> {
  if (command === "login") await login(...args);
  else if (command === "import") await load(args);
  else if (["version", "--version", "-v"].includes(command)) console.log(pkg.version);
  else if (["help", "--help", "-h"].includes(command)) console.log(USAGE);
  else if (READ_COMMANDS.includes(command)) {
    const access = await findAccess();
    console.log(await read([command, ...args], (asked) => query(access, asked)));
  } else throw new UsageError(command ? `unknown command "${command}"` : "a command is expected");
}

try {
  await run(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) console.error(`${e.message}\n\n${USAGE}`);
  else console.error(`vigie: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
