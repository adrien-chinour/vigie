import { createHash } from "node:crypto";
import type { Batch, Signal } from "@adrien-chinour/vigie/protocol";

export interface Key {
  project: string;
  env: string;
}

const NAME = /^[a-z][a-z0-9-]{1,31}$/;
export const isName = (text: string): boolean => NAME.test(text);

export const hashKey = (key: string): string => createHash("sha256").update(key).digest("hex");

/** Reads `project:env:sha256,…`. Keys are never kept in clear: the hash is enough to recognise one. */
export function parseKeys(text: string): Map<string, Key> {
  const keys = new Map<string, Key>();
  for (const line of text.split(",").map((l) => l.trim())) {
    if (!line) continue;
    const [project = "", env = "", hash = ""] = line.split(":");
    if (!NAME.test(project) || !NAME.test(env) || !/^[0-9a-f]{64}$/.test(hash))
      throw new Error(`VIGIE_KEYS: malformed entry for "${project}:${env}"`);
    keys.set(hash, { project, env });
  }
  return keys;
}

/** Reads `sha256,…`: the tokens that may read, and nothing else. */
export function parseTokens(text: string): Set<string> {
  const hashes = text
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  if (hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) throw new Error("VIGIE_TOKENS: malformed entry");
  return new Set(hashes);
}

/** Error message without what changes from one occurrence to the next. */
export function signature(message: string): string {
  return message
    .replace(/https?:\/\/[^\s)'"]+/g, "<url>")
    .replace(/-[A-Za-z0-9_-]{8}\.js\b/g, "-<hash>.js")
    .replace(/\b[0-9a-f]{8,}\b/gi, "<hex>")
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** First function of the stack that belongs to the project, without its line: a release must not split a group. */
export function firstFrame(stack: string): string {
  for (const line of stack.split("\n")) {
    if (line.includes("node_modules") || line.includes("node:")) continue;
    // Chrome and Node: "at name (file:1:2)"; Firefox and Safari: "name@file:1:2".
    const [, name, file] =
      /^\s*at (?:async )?(?:(.+?) \()?(.+?):\d+:\d+\)?$/.exec(line) ??
      /^(.*?)@(.+?):\d+:\d+$/.exec(line) ??
      [];
    if (file) return `${name ?? ""}@${signature(file.replace(/^.*\//, ""))}`;
  }
  return "";
}

export const fingerprint = (name: string, message: string, stack: string): string =>
  createHash("sha256")
    .update([name, signature(message), firstFrame(stack)].join("\n"))
    .digest("hex")
    .slice(0, 16);

/** Gaps smaller than this are the travel time, not a wrong clock. */
const CLOCK_GAP = 5_000;
/** A signal older than this waited on a device that was asleep: its order in the session still counts. */
const OLDEST = 7 * 86_400_000;

export function toRows(batch: Batch, key: Key, now: number): object[] {
  const gap = now - batch.sentAt;
  const shift = Math.abs(gap) > CLOCK_GAP ? gap : 0;
  const received_at = new Date(now).toISOString();
  return batch.signals.map((s: Signal, seq) => ({
    ...key,
    release: batch.release,
    source: batch.source,
    kind: s.kind,
    name: s.name,
    time: new Date(Math.min(now, Math.max(now - OLDEST, s.t + shift))).toISOString(),
    received_at,
    // Several signals share a millisecond: their rank keeps the order.
    seq,
    device: batch.device ?? "",
    session: s.session ?? batch.session ?? "",
    subject: batch.subject ?? "",
    trace: s.trace ?? "",
    level: s.level ?? "",
    value: s.value ?? null,
    message: s.message ?? "",
    stack: s.stack ?? "",
    fingerprint: s.kind === "error" ? fingerprint(s.name, s.message ?? "", s.stack ?? "") : "",
    data: s.data ?? {},
  }));
}
