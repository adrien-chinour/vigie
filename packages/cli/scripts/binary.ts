/**
 * Makes the executables of `vigie`, in dist/bin, from the bundle of `vp pack`: `node scripts/binary.ts [target…]`,
 * this machine only without a target, `all` for every one.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { arch, platform } from "node:os";
import { resolve } from "node:path";

const TARGETS: Record<string, string> = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
};
/** All it may do: reach Vigie, read the file to import, keep the access. It runs no program. */
const ALLOWED = [
  "--allow-net",
  "--allow-read",
  "--allow-write",
  "--allow-env=VIGIE_URL,VIGIE_TOKEN,VIGIE_USER,VIGIE_PASSWORD,XDG_CONFIG_HOME,HOME,USERPROFILE",
];

const home = resolve(import.meta.dirname, "..");
const out = resolve(home, "dist/bin");
const deno = createRequire(import.meta.url).resolve("deno/bin.cjs");
const asked = process.argv.slice(2);
const names = asked.includes("all")
  ? Object.keys(TARGETS)
  : asked.length
    ? asked
    : [`${platform()}-${arch()}`];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of names) {
  const target = TARGETS[name];
  if (!target) throw new Error(`unknown target "${name}": ${Object.keys(TARGETS).join(", ")}`);
  const file = resolve(out, `vigie-${name}${name.startsWith("win32") ? ".exe" : ""}`);
  execFileSync(
    process.execPath,
    [deno, "compile", "--quiet", "--no-config", "--no-check", "--no-prompt", ...ALLOWED].concat([
      "--target",
      target,
      "--output",
      file,
      resolve(home, "dist/main.mjs"),
    ]),
    { stdio: "inherit" },
  );
}
const sums = readdirSync(out).map(
  (file) =>
    `${createHash("sha256")
      .update(readFileSync(resolve(out, file)))
      .digest("hex")}  ${file}`,
);
writeFileSync(resolve(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
console.log(sums.join("\n"));
