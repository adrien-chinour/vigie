// A drawing of Vigie one can walk through. Every figure is made up here: nothing is asked nor sent.
const app = document.getElementById("app");
const asks = document.getElementById("asks");

/** Name, scale, turn, where it starts, minutes. */
const PERIODS = [
  ["1 h", 0.06, 0, "il y a 1 h", 60],
  ["24 h", 1, 0, "hier à la même heure", 1440],
  ["7 j", 6.4, 5, "il y a 7 jours", 10080],
  ["30 j", 26, 9, "il y a 30 jours", 43200],
];
const PROJECTS = [
  { name: "boutique", last: "il y a 2 min", amp: 42, phase: 0.2, hill: 14, wide: 22, bump: 5, errors: { 17: 3, 18: 1 } },
  { name: "starfall", last: "il y a 4 s", amp: 26, phase: 1.7, hill: 20, wide: 11, bump: 11, errors: { 16: 1, 17: 7, 18: 6, 19: 2 } },
  { name: "blog", last: "il y a 11 min", amp: 12, phase: 3.1, hill: 9, wide: 16, bump: 17, errors: {} },
];
const STARFALL = 1;
const EVENTS = [["session_start", 1], ["undock", 0.88], ["map_open", 0.73], ["salvage", 0.49], ["craft_start", 0.31], ["ship_buy", 0.12]];
const NULL = "Cannot read properties of null (reading 'type')";
const SESSION = [
  ["+0 s", "event", "session_start", "navigateur firefox, version 0.15.0"],
  ["+3 s", "event", "undock", "station Origine"],
  ["+41 s", "event", "map_open", ""],
  ["+2 min", "log", "connexion rétablie", "après 1,2\u00a0s"],
  ["+4 min", "event", "salvage", "épave, 3 pièces"],
  ["+6 min", "event", "storm_relic", "Nébuleuse Cendre"],
  ["+6 min", "red", "TypeError", NULL],
  ["+6 min", "event", "session_end", ""],
];
const LOGS = [
  ["21:04:12", "log", "info", "serveur prêt en 310 ms"],
  ["21:04:09", "log", "info", "sauvegarde écrite, 12 ko"],
  ["21:03:51", "log", "warn", "réponse lente : 1,8 s"],
  ["21:03:44", "red", "error", NULL],
  ["21:03:20", "log", "info", "connexion rétablie"],
  ["21:02:58", "log", "info", "sauvegarde écrite, 12 ko"],
  ["21:02:31", "log", "info", "nouvelle session"],
];
const TITLES = { home: "Vue d’ensemble", errors: "Erreurs", error: "TypeError", session: "Session", events: "Événements", logs: "Logs" };

const state = { view: "home", project: STARFALL, period: 1, event: 0, raw: false };
const sum = (list) => list.reduce((a, b) => a + b, 0);
const fr = (n) => n.toLocaleString("fr-FR");

function measure({ amp, phase, hill, wide, bump, errors }) {
  const [, scale, turn] = PERIODS[state.period];
  const values = Array.from({ length: 24 }, (_, i) => {
    const at = (i + turn * 2) % 24;
    const waves = 0.62 * Math.exp(-((at - hill) ** 2) / wide) + 0.3 * Math.exp(-((at - bump) ** 2) / 5);
    return Math.max(amp * 0.04, amp * (0.12 + waves + 0.045 * Math.sin(i * 2.3 + phase * 5 + turn)));
  });
  const at = values.map((n, i) => [(i / 23) * 1000, 106 - (n / (amp * 1.08)) * 100]);
  let curve = `M${at[0].map((n) => n.toFixed(1)).join(" ")}`;
  for (let i = 1; i < 24; i++) {
    const [[x0, y0], [x1, y1]] = [at[i - 1], at[i]];
    const mid = (x0 + x1) / 2;
    curve += ` C${[mid, y0, mid, y1, x1, y1].map((n) => n.toFixed(1)).join(" ")}`;
  }
  return {
    curve,
    sessions: values.map((n) => Math.round(n * scale)),
    errors: values.map((_, i) => Math.round((errors[(i + turn) % 24] ?? 0) * Math.max(scale > 1 ? scale / 3 : 1, 0.4))),
  };
}

const chart = (curve, height) =>
  `<svg viewBox="0 0 1000 110" preserveAspectRatio="none" style="width:100%;height:${height}px" aria-hidden="true"><path class="under" d="${curve} L1000 110 L0 110Z"/><path class="curve" d="${curve}"/></svg>`;
const signal = ([time, color, name, text]) =>
  `<div class="sig${color === "red" ? " bad" : ""}"><time>${time}</time><em><i style="background:var(--${color})"></i></em><div><b>${name}</b> <span class="dim">${text}</span></div></div>`;
const ends = (middle = "") =>
  `<div class="ends${middle ? " axis" : ""}"><span>${PERIODS[state.period][3]}</span>${middle}<span>maintenant</span></div>`;

const VIEWS = {
  home(data) {
    const rows = PROJECTS.map((p, i) => {
      const { curve, sessions, errors } = data[i];
      const most = Math.max(6, ...errors);
      const bars = errors.map((n) => `<span><i style="height:${(n / most) * 30}px"></i></span>`).join("");
      return `<div class="row"><div><h3>${p.name}</h3><p class="dim" style="font-size:14px">dernier signal ${p.last}</p>
        <div class="fig"><div><span>Sessions</span><b data-sessions>${fr(sum(sessions))}</b></div><div><span>Erreurs</span><b data-errors class="${sum(errors) ? "red" : ""}">${sum(errors)}</b></div></div>
        ${sum(errors) ? `<button type="button" class="link" data-go="errors" data-project="${i}" aria-label="Voir les erreurs de ${p.name}">Voir les erreurs</button>` : ""}</div>
        <div class="plot">${chart(curve, 104)}<div class="bars">${bars}</div><div class="cursor" hidden></div></div></div>`;
    }).join("");
    return `<div class="card">${rows}${ends("<b data-at></b>")}</div>`;
  },
  errors(data) {
    const { errors } = data[state.project];
    const total = sum(errors);
    const first = Math.round(total * 0.7);
    const second = Math.round(total * 0.2);
    const causes = (
      state.project === STARFALL
        ? [
            ["TypeError", NULL, first, "nouvelle", "error"],
            ["NetworkError", "Sauvegarde refusée : délai dépassé", second, "déjà vue", "logs"],
            ["RangeError", "Invalid array length", total - first - second, "déjà vue", "logs"],
          ]
        : [["NetworkError", "Paiement refusé : délai dépassé", total, "déjà vue", "logs"]]
    ).filter(([, , n]) => n > 0);
    const tall = errors.map((n) => `<i style="height:${(n / Math.max(4, ...errors)) * 100}%"></i>`).join("");
    const hits = causes
      .map(
        ([name, message, n, when, go]) =>
          `<button type="button" class="hit" data-go="${go}"><span><b>${name}</b><span class="dim mono">${message}</span></span><span class="n"><b class="red">${fr(n)}</b><span class="dim">fois</span></span><span class="dim">${when}</span></button>`,
      )
      .join("");
    return `<div class="card sums"><div><span>Occurrences</span><b class="red">${fr(total)}</b></div><div><span>Causes</span><b>${causes.length}</b></div><div class="tall" role="img" aria-label="Erreurs dans le temps">${tall}</div></div>
      <div class="card" style="padding-top:16px"><h3 style="padding:0 20px 12px">${total ? "Regroupées par cause" : "Aucune erreur sur la période"}</h3>${hits}</div>`;
  },
  error() {
    const stack = state.raw
      ? `<pre class="mono dim">at …/assets/index-C_peUqK3.js:1:100233
at Array.some (&lt;anonymous&gt;)
at Fa (…/assets/index-C_peUqK3.js:1:100223)</pre>`
      : `<pre class="mono">at <b>src/game/player.ts:351:14</b>
   <mark>(f) =&gt; f.type === "jammer" &amp;&amp; Math.hypot(…</mark>
at <b>src/game/player.ts:350:21</b>
   s.jammed = s.foes.some(
at <b>src/game/sim.ts:205:5</b>
   stepPlayer(s, dt);</pre>`;
    const tab = (name, raw) =>
      `<button type="button" data-raw="${raw}" aria-pressed="${state.raw === raw}" class="${state.raw === raw ? "on" : ""}">${name}</button>`;
    return `<div class="error"><div class="card" style="padding:18px 20px;flex:1.3 1 380px"><p style="font-size:17px;font-weight:600;overflow-wrap:anywhere">${NULL}</p>
      <div class="pill" style="margin:12px 0;width:fit-content;padding:4px;border-radius:99px;background:var(--soft)">${tab("Dans votre code", false)}${tab("Telle que reçue", true)}</div>${stack}
      <button type="button" class="link" style="margin-top:12px" data-go="session">Voir toute la visite</button></div>
      <div class="card" style="padding:18px 12px 12px;flex:1 1 300px"><h3 style="padding:0 8px 8px">Ce qui a mené là</h3>${SESSION.slice(3, 7).map(signal).join("")}</div></div>`;
  },
  session: () => `<div class="card" style="padding:12px 16px">${SESSION.map(signal).join("")}</div>`,
  logs: () =>
    `<div class="card" style="padding:12px 16px">${LOGS.filter(([, color]) => state.project === STARFALL || color !== "red").map(signal).join("")}</div>`,
  events(data) {
    const [name, part] = EVENTS[state.event];
    const { curve } = measure({ ...PROJECTS[STARFALL], amp: 26 * part, hill: 20 - state.event, bump: 11 - state.event * 1.5, phase: 1.7 + state.event });
    const all = sum(data[STARFALL].sessions);
    const bars = EVENTS.map(
      ([event, share], i) =>
        `<button type="button" class="bar" data-event="${i}" aria-pressed="${i === state.event}"><span><span style="width:${share * 100}%">${event}</span></span><b>${fr(Math.round(all * share))}</b></button>`,
    ).join("");
    return `<div class="card" style="padding:16px 20px"><h3>${name} dans le temps</h3><div style="margin-top:10px;border-bottom:1px solid var(--dim)">${chart(curve, 150)}</div>${ends()}</div>
      <div class="card" style="padding:16px 20px"><h3>Les plus fréquents</h3>${bars}</div>`;
  },
};

let data = [];
function draw() {
  data = PROJECTS.map(measure);
  const { view, project } = state;
  const inside = view !== "home";
  // The button that was used stays under the keyboard, although it is drawn again.
  const used = app.contains(document.activeElement) ? { ...document.activeElement.dataset } : undefined;
  const periods = PERIODS.map(
    ([name], i) => `<button type="button" data-period="${i}" aria-pressed="${i === state.period}" class="${i === state.period ? "on" : ""}">${name}</button>`,
  ).join("");
  const pages = [["Erreurs", "errors"], ...(project === STARFALL ? [["Sessions", "session"], ["Événements", "events"]] : []), ["Logs", "logs"]];
  const dock = inside
    ? `<strong>${PROJECTS[project].name}</strong>${pages
        .map(([name, go]) => {
          const on = go === view || (go === "errors" && view === "error");
          return `<button type="button" data-go="${go}" class="${on ? "on" : ""}"${on ? ' aria-current="page"' : ""}>${name}</button>`;
        })
        .join("")}`
    : PROJECTS.map(
        ({ name }, i) =>
          `<button type="button" data-go="errors" data-project="${i}">${name}<svg viewBox="0 0 1000 110" preserveAspectRatio="none" width="54" height="16" aria-hidden="true"><path class="curve" d="${data[i].curve}"/></svg></button>`,
      ).join("");
  app.innerHTML = `<div class="head"><h2>${TITLES[view]}</h2><div class="glass pill" role="group" aria-label="Période">${periods}</div></div>
    <div class="body">${VIEWS[view](data)}</div>
    <div class="dock"><nav class="glass pill" aria-label="Menu de l’interface simulée"><button type="button" data-go="home" data-home aria-label="Vue d’ensemble" class="${inside ? "" : "on"}" style="padding:0 8px"><svg class="mark" viewBox="0 0 32 32" width="24" height="24" aria-hidden="true"><path d="M3 10H9L16 24L23 10H29"/></svg>${inside ? "" : '<span style="padding-right:6px">Vigie</span>'}</button>${dock}</nav></div>`;
  for (const ask of asks.children) {
    const on = ask.dataset.view === view || (ask.dataset.view === "errors" && view === "error");
    ask.classList.toggle("on", on);
    ask.setAttribute("aria-pressed", String(on));
  }
  if (!used) return;
  const same = [...app.querySelectorAll("button")].find((b) => JSON.stringify(b.dataset) === JSON.stringify(used));
  (same ?? app.querySelector(".dock .on") ?? app.querySelector("[data-home]")).focus({ preventScroll: true });
}

app.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  const { go, project, period, event, raw } = button.dataset;
  if (go) Object.assign(state, { view: go, raw: false, project: go === "home" ? STARFALL : Number(project ?? state.project) });
  if (period) state.period = Number(period);
  if (event) state.event = Number(event);
  if (raw) state.raw = raw === "true";
  draw();
});
asks.addEventListener("click", (e) => {
  const ask = e.target.closest("button");
  if (!ask) return;
  Object.assign(state, { view: ask.dataset.view, project: STARFALL, raw: false });
  draw();
});

/** One moment, read on every project at once. */
function point(at) {
  const minutes = PERIODS[state.period][4];
  const ago = at === undefined ? 0 : Math.round(((23 - at) / 23) * minutes);
  const said = ago < 120 ? `il y a ${ago} min` : ago < 2880 ? `il y a ${Math.round(ago / 60)} h` : `il y a ${Math.round(ago / 1440)} jours`;
  app.querySelector("[data-at]").textContent = at === undefined ? "" : said;
  app.querySelectorAll(".row").forEach((row, i) => {
    const cursor = row.querySelector(".cursor");
    cursor.hidden = at === undefined;
    cursor.style.left = `${(((at ?? 0) + 0.5) / 24) * 100}%`;
    const read = (list) => (at === undefined ? sum(list) : list[at]);
    const errors = read(data[i].errors);
    row.querySelector("[data-sessions]").textContent = fr(read(data[i].sessions));
    row.querySelector("[data-errors]").textContent = fr(errors);
    row.querySelector("[data-errors]").classList.toggle("red", errors > 0);
  });
}
app.addEventListener("pointermove", (e) => {
  const plot = e.target.closest(".plot");
  if (!plot) return;
  const { left, width } = plot.getBoundingClientRect();
  point(Math.min(23, Math.max(0, Math.floor(((e.clientX - left) / width) * 24))));
});
app.addEventListener("pointerleave", () => state.view === "home" && point());

draw();
