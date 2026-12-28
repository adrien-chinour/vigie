import { createHash } from "node:crypto";
import type { Batch } from "@adrien-chinour/vigie/protocol";
import { InvalidBatch, parseBatch } from "@adrien-chinour/vigie/protocol";
import type { Key } from "./ingest.ts";
import { isName, toRows } from "./ingest.ts";

export interface Refused {
  /** Counted from 1 within the text. */
  line: number;
  reason: string;
}

/** A place in the database: its names follow the same rule as those of a write key. */
export const isKey = ({ project, env }: Key): boolean => isName(project) && isName(env);

/**
 * Reads signals kept elsewhere, one JSON object per line: a signal of the protocol, plus what its batch would say
 * (`release`, `source`, `device`, `session`, `subject`) and `received_at`, in ms. Each line goes through the same
 * checks as a batch, as if it arrived that day. A refused line does not hold back the others.
 */
export function readImport(text: string, key: Key, now: number): { rows: object[]; refused: Refused[] } {
  const rows: object[] = [];
  const refused: Refused[] = [];
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const batch = parseLine(line, now);
      // The rank keeps the order of the file between signals received together.
      for (const row of toRows(batch, key, batch.sentAt)) rows.push({ ...row, seq: i % 65_536 });
    } catch (e) {
      if (!(e instanceof InvalidBatch) && !(e instanceof SyntaxError)) throw e;
      refused.push({ line: i + 1, reason: e instanceof InvalidBatch ? e.message : "not JSON" });
    }
  });
  return { rows, refused };
}

function parseLine(line: string, now: number): Batch {
  const x: unknown = JSON.parse(line);
  if (typeof x !== "object" || x === null) throw new InvalidBatch("not an object");
  const signal = x as Record<string, unknown>;
  const { received_at: receivedAt, release, source, device, session, subject } = signal;
  if (typeof receivedAt !== "number" || !(receivedAt > 0) || receivedAt > now)
    throw new InvalidBatch("received_at");
  const batch = parseBatch({
    id: "import",
    sentAt: receivedAt,
    release,
    source,
    device,
    session,
    subject,
    signals: [signal],
  });
  if (!batch.signals.length) throw new InvalidBatch("signal");
  return batch;
}

/** The same lines sent twice give the same token: the database drops the copy. */
export const importToken = (text: string, { project, env }: Key): string =>
  `import:${project}:${env}:${createHash("sha256").update(text).digest("hex")}`;
