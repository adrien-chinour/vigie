// The two files and their screen. Values change by themselves until someone touches one.
const bench = document.getElementById("bench");
const $ = (id) => document.getElementById(id);
const title = $("title");

const VALUES = {
  cols: ["1", "2"],
  kind: ["area", "bar", "line"],
  what: ["uniq(device) AS joueurs", "uniq(session) AS sessions", "countIf(kind = 'error') AS erreurs"],
  rings: ["true", "false"],
  better: ["up", "down"],
  share: ["true", "false"],
};
const NAMES = {
  cols: "Nombre de colonnes",
  kind: "Forme de la courbe",
  what: "Mesure",
  rings: "Cercles de la carte",
  better: "Sens souhaité",
  share: "Parts en pourcentage",
};
/** Title, column, height, swing and phase of each measure. */
const MEASURES = [
  ["Joueurs par heure", "joueurs", 60, 42, 0.4],
  ["Sessions par heure", "sessions", 78, 50, 0.9],
  ["Erreurs par heure", "erreurs", 14, 16, 2.6],
];
const DEMO = ["kind", "what", "cols", "rings", "kind", "what", "cols", "rings", "kind", "what"];
const state = { cols: 0, kind: 0, what: 0, rings: 0, better: 0, share: 0 };
let file = 0;
let renamed = false;
let timer = 0;

function draw(now) {
  for (const button of bench.querySelectorAll("[data-turn]")) {
    const key = button.dataset.turn;
    const value = VALUES[key][state[key]];
    button.textContent = value;
    button.setAttribute("aria-label", `${NAMES[key]} : ${value}. Changer`);
    button.classList.toggle("now", key === now);
  }
  const [name, column, base, swing, phase] = MEASURES[state.what];
  if (!renamed) title.value = name;
  $("name").textContent = title.value;
  $("column").textContent = column;

  const points = Array.from({ length: 24 }, (_, i) => {
    const hill = Math.exp(-((i - 12 - phase * 2) ** 2) / 24);
    return [12.5 + i * 25, 160 - Math.max(3, base * 0.35 + swing * 1.7 * hill + swing * 0.1 * Math.sin(i * 2.1))];
  });
  const kind = VALUES.kind[state.kind];
  const line = `M${points.map(([x, y]) => `${x} ${y.toFixed(1)}`).join("L")}`;
  const bars = points.map(([x, y]) => `M${x - 8} 160V${y.toFixed(1)}h16V160z`).join("");
  $("time-bars").setAttribute("d", kind === "bar" ? bars : "");
  $("time-area").setAttribute("d", kind === "area" ? `${line}L587.5 160L12.5 160Z` : "");
  $("time-line").setAttribute("d", kind === "bar" ? "" : line);
  $("rings").style.display = state.rings ? "none" : "";

  $("move").style.color = state.better ? "var(--red)" : "var(--green)";
  for (const part of bench.querySelectorAll(".bar small")) part.hidden = state.share === 1;

  $("screen").textContent = file ? "Commandes" : "Joueurs";
  for (const i of [0, 1]) {
    $(`file-${i}`).hidden = $(`screen-${i}`).hidden = i !== file;
    $(`screen-${i}`).classList.toggle("two", state.cols === 1);
    const tab = $(`tab-${i}`);
    tab.setAttribute("aria-selected", String(i === file));
    tab.tabIndex = i === file ? 0 : -1;
  }
  for (const entry of bench.querySelectorAll(".dock button")) {
    const on = Number(entry.dataset.file) === file;
    entry.classList.toggle("on", on);
    entry.setAttribute("aria-pressed", String(on));
  }
}

function turn(key) {
  state[key] = (state[key] + 1) % VALUES[key].length;
  draw(key);
}
const stop = () => clearTimeout(timer);

bench.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  stop();
  if (button.dataset.turn) return turn(button.dataset.turn);
  file = Number(button.dataset.file);
  draw();
});
bench.addEventListener("focusin", (e) => e.target.matches(".source *") && stop());
title.addEventListener("input", () => {
  stop();
  renamed = true;
  draw();
});
bench.querySelector(".tabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  e.preventDefault();
  $(`tab-${1 - file}`).click();
  $(`tab-${file}`).focus();
});

// Always the same drawing: a generator with a fixed seed.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
$("dots").setAttribute(
  "d",
  Array.from({ length: 420 }, () => {
    const angle = random() * 6.283;
    const far = 138 * random() ** 1.7;
    return `M${(Math.cos(angle) * far).toFixed(1)} ${(Math.sin(angle) * far).toFixed(1)}h.1`;
  }).join(""),
);
draw();

if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let n = 0;
  const step = () => {
    if (n === DEMO.length) return draw();
    turn(DEMO[n++]);
    timer = setTimeout(step, 2600);
  };
  timer = setTimeout(step, 2400);
}

// The picture opens in the theme it is shown in.
$("shot").addEventListener("click", (e) => (e.currentTarget.href = e.currentTarget.querySelector("img").currentSrc));
