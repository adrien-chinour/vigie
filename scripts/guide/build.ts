/** The online documentation: `pnpm guide <folder>` turns docs/guide/ into the pages served under /docs/. */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Tokens } from "marked";
import { Marked, Renderer } from "marked";

/** In the order of the menu. The first one is what /docs/ opens. */
export const PAGES = [
  "commencer",
  "architecture",
  "sdk-navigateur",
  "sdk-node",
  "tableaux-de-bord",
  "interroger",
  "commande",
  "widgets",
  "exploiter",
  "vie-privee",
] as const;

const SOURCE = join(import.meta.dirname, "../../docs/guide");
const REPOSITORY = "https://github.com/adrien-chinour/vigie";

export interface Source {
  slug: string;
  text: string;
}
interface Heading {
  id: string;
  title: string;
}
interface Page extends Source {
  file: string;
  title: string;
  description: string;
  headings: Heading[];
}

const escape = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Without accents nor the number of a step, which changes when one is added. */
const idOf = (title: string): string =>
  title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/^\d+\. /, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** What a reader sees of a piece of Markdown, without its marks. */
const plain = (text: string): string => text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");

function outline({ slug, text }: Source, position: number): Page {
  const tokens = new Marked().lexer(text);
  const headings = tokens
    .filter((t): t is Tokens.Heading => t.type === "heading" && t.depth === 2)
    .map((t) => ({ id: idOf(plain(t.text)), title: plain(t.text) }));
  const twice = headings.find((h, i) => headings.findIndex((other) => other.id === h.id) !== i);
  if (twice) throw new Error(`${slug}.md: two headings give "#${twice.id}"`);
  const title = tokens.find((t): t is Tokens.Heading => t.type === "heading" && t.depth === 1);
  if (!title) throw new Error(`${slug}.md: no title`);
  const start = tokens.find((t): t is Tokens.Paragraph => t.type === "paragraph");
  return {
    slug,
    text,
    file: position ? `${slug}.html` : "index.html",
    title: plain(title.text),
    description: plain(start?.text ?? "").replace(/\s+/g, " "),
    headings,
  };
}

function body(page: Page, pages: Page[]): string {
  const address = (href: string): string => {
    if (/^https?:/.test(href)) return href;
    const [name, id] = href.split("#") as [string, string?];
    const target = name ? pages.find((p) => `${p.slug}.md` === name) : page;
    if (!target || (id !== undefined && !target.headings.some((h) => h.id === id)))
      throw new Error(`${page.slug}.md: nothing at "${href}"`);
    return `${name && addressOf(target)}${id === undefined ? "" : `#${id}`}`;
  };
  return new Marked({
    async: false,
    renderer: {
      heading({ tokens, depth, text }) {
        const id = depth === 2 ? ` id="${idOf(plain(text))}"` : "";
        return `<h${depth}${id}>${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
      // Code and tables may scroll sideways: a keyboard has to reach them.
      code: ({ text }) => `<pre class="mono" tabindex="0"><code>${escape(text)}\n</code></pre>\n`,
      table(token) {
        return `<div class="table" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>\n`;
      },
      link({ href, tokens }) {
        return `<a href="${escape(address(href))}">${this.parser.parseInline(tokens)}</a>`;
      },
    },
  }).parse(page.text) as string;
}

const addressOf = (page: Page): string => (page.file === "index.html" ? "./" : page.file);

function layout(page: Page, pages: Page[]): string {
  const menu = pages.map(
    (p) =>
      `<li><a href="${addressOf(p)}"${p === page ? ' aria-current="page"' : ""}>${escape(p.title)}</a></li>`,
  );
  const inside = page.headings.map((h) => `<li><a href="#${h.id}">${escape(h.title)}</a></li>`);
  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(page.title)}, documentation de Vigie</title>
    <meta name="description" content="${escape(page.description)}" />
    <link rel="canonical" href="https://adrien-chinour.github.io/vigie/docs/${page.file === "index.html" ? "" : page.file}" />
    <link rel="icon" href="../vigie.svg" type="image/svg+xml" />
    <link rel="preload" href="../sans.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="../style.css" />
    <link rel="stylesheet" href="guide.css" />
    <script type="module" src="copy.js"></script>
  </head>
  <body class="water">
    <a class="skip" href="#contenu">Aller au contenu</a>
    <div class="page">
      <header>
        <a class="name" href="../"><svg class="mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M3 10H9L16 24L23 10H29" /></svg>Vigie</a>
        <nav aria-label="Site"><a href="./">Documentation</a><a href="${REPOSITORY}">Code source</a></nav>
      </header>
      <div class="guide">
        <nav class="menu" aria-label="Pages"><ul>${menu.join("")}</ul></nav>
        <nav class="inside" aria-labelledby="inside"><h2 id="inside">Sur cette page</h2><ul>${inside.join("")}</ul></nav>
        <main id="contenu">
${body(page, pages)}
          <p class="edit"><a href="${REPOSITORY}/blob/main/docs/guide/${page.slug}.md">Voir la source de cette page</a></p>
        </main>
      </div>
    </div>
  </body>
</html>
`;
}

/** The HTML of each page, by file name. */
export function render(all: readonly Source[]): Map<string, string> {
  const pages = all.map(outline);
  return new Map(pages.map((page) => [page.file, layout(page, pages)]));
}

export async function sources(): Promise<Source[]> {
  const known = new Set<string>(PAGES.map((slug) => `${slug}.md`));
  const lost = (await readdir(SOURCE)).filter((file) => !known.has(file));
  if (lost.length) throw new Error(`Not in the menu: ${lost.join(", ")}`);
  return Promise.all(
    PAGES.map(async (slug) => ({ slug, text: await readFile(join(SOURCE, `${slug}.md`), "utf8") })),
  );
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) throw new Error("pnpm guide <folder>");
  const pages = render(await sources());
  await mkdir(out, { recursive: true });
  // A page taken away must not stay online.
  for (const file of await readdir(out)) if (file.endsWith(".html")) await rm(join(out, file));
  for (const [file, html] of pages) await writeFile(join(out, file), html);
  for (const file of ["guide.css", "copy.js"])
    await copyFile(join(import.meta.dirname, file), join(out, file));
  console.log(`${pages.size} page(s) in ${out}`);
}
