import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

interface Refused {
  line: number;
  reason: string;
}

export interface ImportOptions {
  project: string;
  env: string;
  file: string;
  /** Address of Vigie. */
  url: string;
  user: string;
  password: string;
  /** Goes on although the database already holds signals of that time. */
  resume: boolean;
  log?: (message: string) => void;
}

const LINES = 5000;
const BYTES = 4_000_000;

const linesOf = (file: string): AsyncIterable<string> =>
  createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });

/** Sends a file of signals to a running Vigie, in pieces. Resolves with the number of lines refused. */
export async function importFile(options: ImportOptions): Promise<number> {
  const { project, env, file, url, user, password, resume, log = console.log } = options;
  const post = async <T>(path: string, type: string, body: string): Promise<T> => {
    const res = await fetch(new URL(path, url), {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
        "Content-Type": type,
      },
      body,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  };

  let first = Infinity;
  let last = 0;
  for await (const line of linesOf(file)) {
    const [, at] = /"received_at"\s*:\s*(\d+)/.exec(line) ?? [];
    if (!at) continue;
    first = Math.min(first, Number(at));
    last = Math.max(last, Number(at));
  }
  if (!last) throw new Error(`${file}: no signal with a received_at`);
  if (!resume) {
    const [held] = await post<{ n: number }[]>(
      "/api/query",
      "application/json",
      JSON.stringify({
        sql: `SELECT count() AS n FROM signals WHERE project = {project:String} AND env = {env:String}
          AND received_at BETWEEN fromUnixTimestamp64Milli({first:Int64}) AND fromUnixTimestamp64Milli({last:Int64})`,
        params: {
          project: { value: project },
          env: { value: env },
          first: { value: first },
          last: { value: last },
        },
      }),
    );
    if (held?.n)
      throw new Error(
        `${project}:${env} already holds ${held.n} signals between ${new Date(first).toISOString()} and ` +
          `${new Date(last).toISOString()}: they would count twice. After an interruption, --resume sends the file ` +
          `again and what has just arrived is skipped.`,
      );
  }

  let accepted = 0;
  let refused = 0;
  let read = 0;
  let piece: string[] = [];
  let size = 0;
  const send = async (): Promise<void> => {
    if (!piece.length) return;
    const result = await post<{ accepted: number; refused: Refused[] }>(
      `/api/import/${encodeURIComponent(project)}/${encodeURIComponent(env)}`,
      "application/x-ndjson",
      piece.join("\n"),
    );
    accepted += result.accepted;
    for (const r of result.refused) if (++refused <= 20) log(`line ${read + r.line} refused: ${r.reason}`);
    read += piece.length;
    piece = [];
    size = 0;
  };
  for await (const line of linesOf(file)) {
    piece.push(line);
    size += Buffer.byteLength(line) + 1;
    if (piece.length === LINES || size > BYTES) await send();
  }
  await send();
  log(`${accepted} signals imported, ${refused} refused`);
  return refused;
}
