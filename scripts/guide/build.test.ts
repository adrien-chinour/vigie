import { expect, it } from "vitest";
import { PAGES, render, sources } from "./build.ts";

const site = (first: string, second = "# Second\n\n## Deep part\n"): Map<string, string> =>
  render([
    { slug: "first", text: first },
    { slug: "second", text: second },
  ]);

it("makes a page that reads without JavaScript, with its menu and what it holds", () => {
  const html = site("# Première page\n\nUn début.\n\n## 1. Créer la clé\n\nPuis `<b>`.\n").get("index.html")!;
  expect(html).toContain("<title>Première page, documentation de Vigie</title>");
  expect(html).toContain('<meta name="description" content="Un début." />');
  expect(html).toContain('<a href="./" aria-current="page">Première page</a>');
  expect(html).toContain('<a href="second.html">Second</a>');
  // The number of a step may change, not the address given to someone.
  expect(html).toContain('<a href="#creer-la-cle">1. Créer la clé</a>');
  expect(html).toContain('<h2 id="creer-la-cle">1. Créer la clé</h2>');
  expect(html).toContain("<code>&lt;b&gt;</code>");
});

it("keeps code as written, reachable with a keyboard", () => {
  const html = site('# A\n\nx\n\n```sh\ncurl "$base" > <file>\n```\n').get("index.html")!;
  expect(html).toContain(
    '<pre class="mono" tabindex="0"><code>curl &quot;$base&quot; &gt; &lt;file&gt;\n</code></pre>',
  );
});

it("lets a wide table scroll by itself, with a keyboard too", () => {
  const html = site("# A\n\nx\n\n| Nom | Rôle |\n|---|---|\n| `a` | b |\n").get("index.html")!;
  expect(html).toMatch(
    /<div class="table" tabindex="0"><table>[^]*<td><code>a<\/code><\/td>[^]*<\/table>\s*<\/div>/,
  );
});

it("links the pages as they are published, and refuses a link to nothing", () => {
  const to = (link: string) => () => site(`# A\n\n[b](${link})\n`);
  expect(to("second.md#deep-part")().get("index.html")).toContain('<a href="second.html#deep-part">b</a>');
  expect(to("https://example.test")().get("index.html")).toContain('<a href="https://example.test">b</a>');
  expect(to("third.md")).toThrow('first.md: nothing at "third.md"');
  expect(to("second.md#gone")).toThrow('first.md: nothing at "second.md#gone"');
  expect(to("#gone")).toThrow('first.md: nothing at "#gone"');
});

it("refuses two headings at the same address", () => {
  expect(() => site("# A\n\n## Clé\n\n## cle\n")).toThrow('first.md: two headings give "#cle"');
});

it("publishes every page of the folder", async () => {
  const pages = await sources();
  expect(pages.map((p) => p.slug)).toEqual([...PAGES]);
  expect(render(pages).size).toBe(PAGES.length);
});
