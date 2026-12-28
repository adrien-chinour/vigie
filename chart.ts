/**
 * Draws the sea chart of index.html, between its two marks: node chart.ts
 * Coasts and depths come from a seed, so that the drawing only changes when this file does.
 */
import { readFileSync, writeFileSync } from "node:fs";

const W = 1440;
const H = 640;
let seed = 11;
const random = (): number => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const n = (v: number): string => String(Math.round(v * 10) / 10);

interface Coast {
  x: number;
  y: number;
  r: number;
  waves: [number, number, number][];
}
const coast = (x: number, y: number, r: number, rough: number): Coast => ({
  x,
  y,
  r,
  waves: [2, 3, 5, 7, 11, 17].map((k) => [k, (rough / k ** 0.75) * (0.5 + random()), random() * 6.28]),
});
/** Distance from the centre to the shore, `off` metres of water further, smoother as it goes. */
const reach = (c: Coast, angle: number, off: number): number =>
  c.r *
    (1 + c.waves.reduce((s, [k, a, p]) => s + a * Math.cos(k * angle + p) * Math.exp((-off * k) / 260), 0)) +
  off;
function shape(c: Coast, off: number): string {
  const steps = 120;
  const points = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    const r = reach(c, a, off);
    return [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r] as const;
  });
  const middle = (i: number): string => {
    const [a, b] = [points[i % steps]!, points[(i + 1) % steps]!];
    return `${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`;
  };
  return `M${middle(0)}${points.map((_, i) => `Q${n(points[(i + 1) % steps]![0])} ${n(points[(i + 1) % steps]![1])} ${middle(i + 1)}`).join("")}Z`;
}
const at = (c: Coast, degrees: number, off = 0): [number, number] => {
  const a = (degrees * Math.PI) / 180;
  const r = reach(c, a, off);
  return [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r];
};

const projects = coast(850, 20, 175, 0.2);
const lookout = coast(1130, 372, 30, 0.24);
const store = coast(1425, 640, 165, 0.2);
const lands = [projects, lookout, store];
const banks = [coast(735, 548, 4, 0.3), coast(1330, 270, 3, 0.3)];

const layers = [
  [92, "eau3"],
  [48, "eau2"],
  [18, "eau1"],
] as const;
const water = layers.map(([off, name]) => {
  const d = [...lands, ...(off < 92 ? banks : [])]
    .map((c) => shape(c, off * (banks.includes(c) ? 0.55 : 1)))
    .join("");
  // The line first, the water over it: where two depths meet, their line disappears.
  return `<path class="ligne" d="${d}"/><path class="${name}" d="${d}"/>`;
});

const depth = (x: number, y: number): number =>
  Math.min(
    ...[...lands, ...banks].map(
      (c) => Math.hypot(x - c.x, y - c.y) - reach(c, Math.atan2(y - c.y, x - c.x), 0),
    ),
  );
/** Places kept clear: the text of the page, the names, the compass. */
const clear = (x: number, y: number): boolean =>
  (x < 700 && y < 575) ||
  (x < 810 && y > 290 && y < 520) ||
  (x > 770 && x < 1080 && y > 578) ||
  Math.hypot(x - 1300, y - 118) < 96 ||
  (Math.abs(x - 1130) < 130 && Math.abs(y - 388) < 78) ||
  (x > 1000 && x < 1240 && y > 150 && y < 215);
const soundings: string[] = [];
for (let gy = 26; gy < H; gy += 47)
  for (let gx = 20; gx < W; gx += 61) {
    const x = gx + (random() - 0.5) * 34;
    const y = gy + (random() - 0.5) * 26;
    const d = depth(x, y);
    if (d < 9 || clear(x, y)) continue;
    const metres = d / 6.5 + random() * 3;
    const whole = Math.floor(metres);
    const part = whole < 15 ? `<tspan dy="3" class="dm">${Math.floor((metres % 1) * 10)}</tspan>` : "";
    soundings.push(`<text x="${n(x)}" y="${n(y)}">${whole}${part}</text>`);
  }

const ports = [
  ["boutique", 128, "end", -10, 4],
  ["jeu", 82, "middle", 0, -14],
  ["blog", 38, "start", 10, 4],
] as const;
const target: [number, number] = [lookout.x, lookout.y - 6];
const tracks = ports.map(([name, angle], i) => {
  const [x, y] = at(projects, angle, 2);
  const bend = [120, 74, 26][i]!;
  return `<path class="route" id="route-${name}" d="M${n(x)} ${n(y)}Q${n((x + target[0]) / 2 - bend / 2)} ${n((y + target[1]) / 2 + bend)} ${target.map(n).join(" ")}"/>`;
});
const [sx, sy] = at(store, 222, 3);
tracks.push(
  `<path class="route" id="route-base" d="M${target.map(n).join(" ")}Q${n(target[0] + 165)} ${n(target[1] + 30)} ${n(sx)} ${n(sy)}"/>`,
);
const harbours = ports.map(([name, angle, anchor, dx, dy]) => {
  const [x, y] = at(projects, angle, -5);
  const [tx, ty] = at(projects, angle, -14);
  return `<circle class="port" cx="${n(x)}" cy="${n(y)}" r="4"/><text class="lieu" text-anchor="${anchor === "end" ? "start" : anchor === "start" ? "end" : "middle"}" x="${n(tx - dx * 0.2)}" y="${n(ty + dy - 6)}">${name}</text>`;
});

const arc = (r: number, from: number, to: number): string => {
  const p = (d: number): string =>
    `${n(target[0] + Math.cos((d * Math.PI) / 180) * r)} ${n(target[1] + Math.sin((d * Math.PI) / 180) * r)}`;
  return `M${p(from)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
};
const ray = (d: number, r: number): string =>
  `M${target.map(n).join(" ")}L${n(target[0] + Math.cos((d * Math.PI) / 180) * r)} ${n(target[1] + Math.sin((d * Math.PI) / 180) * r)}`;
const light = `<path class="secteur" d="${[190, 318].map((d) => ray(d, 116)).join("")}"/><path class="feu" d="${arc(108, 190, 318)}"/>
<path class="flamme" d="M${n(target[0])} ${n(target[1])}c10 -22 26 -30 34 -30c-2 12 -14 26 -34 30z"/><path class="etoile" d="M0 -8L2 -2L8 0L2 2L0 8L-2 2L-8 0L-2 -2Z" transform="translate(${target.map(n).join(" ")})"/>`;

const compass = `<g class="rose" transform="translate(1300 118) rotate(-3)"><circle r="78"/><circle r="66"/><path d="${Array.from(
  { length: 72 },
  (_, i) => {
    const a = (i * 5 * Math.PI) / 180;
    const inner = i % 6 === 0 ? 62 : i % 2 === 0 ? 70 : 74;
    return `M${n(Math.sin(a) * inner)} ${n(-Math.cos(a) * inner)}L${n(Math.sin(a) * 78)} ${n(-Math.cos(a) * 78)}`;
  },
).join("")}M0 58V-50M-9 -36L0 -58L9 -36M-14 0H14"/>${[0, 90, 180, 270]
  .map((d) => `<text transform="rotate(${d}) translate(0 -83)">${d === 0 ? "N" : d}</text>`)
  .join("")}</g>`;

const svg = `<svg class="carte" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMaxYMid slice" role="img" aria-label="Carte marine : les routes de trois projets, boutique, jeu et blog, rejoignent le phare de Vigie, puis le mouillage de ClickHouse.">
${water.join("\n")}
<path class="terre" d="${lands.map((c) => shape(c, 0)).join("")}"/>
<g class="sondes">${soundings.join("")}</g>
${compass}
${tracks.join("")}
${light}
${harbours.join("")}
<text class="lieu grand" x="850" y="66" text-anchor="middle">Vos projets</text>
<text class="lieu grand" x="1130" y="432" text-anchor="middle">Vigie</text>
<text class="note phare" x="1130" y="451" text-anchor="middle">feu à éclats, 30 s</text>
<text class="lieu grand" x="1424" y="612" text-anchor="end">ClickHouse</text>
<text class="note" y="176"><tspan x="1016">Les adresses IP</tspan><tspan x="1016" dy="1.15em">restent au port.</tspan></text>
<text class="mer" x="800" y="606">Mer de la Production</text>
<g id="navires"></g>
</svg>`;

const page = new URL("./index.html", import.meta.url);
const html = readFileSync(page, "utf8");
writeFileSync(
  page,
  html.replace(
    /<!-- carte -->[^]*<!-- fin de la carte -->/,
    () => `<!-- carte -->\n${svg}\n<!-- fin de la carte -->`,
  ),
);
