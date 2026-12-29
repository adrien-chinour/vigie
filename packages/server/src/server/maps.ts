import { SourceMap } from "node:module";
import { cut } from "@adrien-chinour/vigie/protocol";
import type { ClickHouse } from "./clickhouse.ts";

/** Maps kept parsed: the one of a large application takes tens of megabytes. */
const PARSED = 3;
/** Files looked for and not found, for a minute: their map may be on its way. */
const MISSING = 200;
const MISSING_FOR = 60_000;
/** Frames shown with their line of code. */
const WITH_CODE = 5;
const CODE = 160;

/** Frames translated in a stack: a browser gives ten of them, sometimes fifty. */
const FRAMES = 50;

/** What a batch may cost, all its stacks together. Past it the lines stay as they came. */
export class Budget {
  frames = 500;
  /** Maps asked of the database: those kept parsed cost nothing. */
  loads = 10;
}

export const FILE = /^[A-Za-z0-9._-]{1,120}\.js$/;
type Payload = ConstructorParameters<typeof SourceMap>[0];

/** Throws when the text is not a source map. */
export function parseMap(text: string): Payload {
  const map = JSON.parse(text) as Partial<Payload> | null;
  if (map?.version !== 3 || typeof map.mappings !== "string" || !Array.isArray(map.sources))
    throw new SyntaxError("not a source map");
  return map as Payload;
}

/** `../../node_modules/.pnpm/three@1/node_modules/three/src/a.js` is `node_modules/three/src/a.js`. */
const tidy = (source: string): string =>
  source.replace(/^.*\/(?=node_modules\/)/, "").replace(/^(?:\.\.?\/)+/, "");

/** A name of the source: the build shortens the others, which then say nothing. */
const known = (name = ""): string => {
  const last = name.replace(/ \[as .*$/, "").replace(/^.*[./]/, "");
  return /^[A-Za-z_$][\w$]{3,}$/.test(last) ? last : "";
};

interface Frame {
  name: string;
  file: string;
  line: number;
  column: number;
}
function frameOf(text: string): Frame | undefined {
  // Chrome: "at name (url:1:2)"; Firefox and Safari: "name@url:1:2".
  const [, name, url, line, column] =
    /^\s*at (?:async )?(?:(.+?) \()?(https?:\/\/[^\s)]+?):(\d+):(\d+)\)?$/.exec(text) ??
    /^(.*?)@(https?:\/\/\S+?):(\d+):(\d+)$/.exec(text) ??
    [];
  const file = url?.replace(/[?#].*$/, "").replace(/^.*\//, "") ?? "";
  return FILE.test(file)
    ? { name: known(name), file, line: Number(line), column: Number(column) }
    : undefined;
}

/** Turns the stacks of a built application into those of its sources. */
export class Maps {
  private readonly db: Pick<ClickHouse, "insert" | "query">;
  private readonly now: () => number;
  /** The most recently used last. */
  private readonly parsed = new Map<string, Promise<SourceMap | undefined>>();
  private readonly missing = new Map<string, number>();

  constructor(db: Pick<ClickHouse, "insert" | "query">, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  async keep(project: string, release: string, file: string, map: string): Promise<void> {
    // No token: sent again, a map replaces the previous one, and starts its time again.
    await this.db.insert("maps", [{ project, release, file, map }], "");
    const key = [project, release, file].join("\n");
    this.parsed.delete(key);
    this.missing.delete(key);
  }

  private find(
    project: string,
    release: string,
    file: string,
    budget: Budget,
  ): Promise<SourceMap | undefined> {
    const key = [project, release, file].join("\n");
    if (this.now() - (this.missing.get(key) ?? -MISSING_FOR) < MISSING_FOR) return Promise.resolve(undefined);
    let found = this.parsed.get(key);
    if (!found) {
      if (!budget.loads) return Promise.resolve(undefined);
      budget.loads--;
      found = this.load(key, project, release, file);
    }
    this.parsed.delete(key);
    this.parsed.set(key, found);
    if (this.parsed.size > PARSED) this.parsed.delete(this.parsed.keys().next().value!);
    return found;
  }

  private async load(
    key: string,
    project: string,
    release: string,
    file: string,
  ): Promise<SourceMap | undefined> {
    try {
      const [row] = await this.db.query<{ map: string }>(
        `SELECT map FROM maps WHERE project = {project:String} AND release = {release:String} AND file = {file:String}
         ORDER BY at DESC LIMIT 1`,
        { project, release, file },
      );
      if (row) return new SourceMap(parseMap(row.map));
    } catch (e) {
      this.parsed.delete(key);
      throw e;
    }
    this.parsed.delete(key);
    if (this.missing.size >= MISSING) this.missing.clear();
    this.missing.set(key, this.now());
    return undefined;
  }

  /** The stack, each line replaced when its map is known, with the code it points to. */
  async read(project: string, release: string, stack: string, budget = new Budget()): Promise<string> {
    const lines: string[] = [];
    let frames = 0;
    let shown = 0;
    for (const line of stack.split("\n")) {
      const frame = frames < FRAMES && budget.frames ? frameOf(line) : undefined;
      if (frame) {
        frames++;
        budget.frames--;
      }
      const map = frame && (await this.find(project, release, frame.file, budget));
      const origin = map?.findEntry(frame!.line - 1, frame!.column - 1);
      if (!origin || !("originalSource" in origin) || !origin.originalSource) {
        lines.push(line);
        continue;
      }
      const { originalSource, originalLine, originalColumn } = origin;
      const source = tidy(originalSource);
      const place = `${source}:${originalLine + 1}:${originalColumn + 1}`;
      lines.push(`    at ${frame!.name ? `${frame!.name} (${place})` : place}`);
      if (source.startsWith("node_modules/") || shown >= WITH_CODE) continue;
      const { sources, sourcesContent } = map!.payload;
      const code = sourcesContent?.[sources.indexOf(originalSource)]?.split("\n")[originalLine]?.trim();
      if (!code) continue;
      lines.push(`        > ${cut(code, CODE)}`);
      shown++;
    }
    return lines.join("\n");
  }
}
