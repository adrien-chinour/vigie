// The journal of the visit: what Vigie would record of this page. Nothing here is sent anywhere.
const start = performance.now();
const list = document.querySelector("#lignes");
const last = document.querySelector("#derniere");
const ships = document.querySelector("#navires");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const KEPT = 80;

function sail(kind) {
  const route = document.querySelector("#route-blog");
  const next = document.querySelector("#route-base");
  if (calm.matches || document.hidden || !ships || !route || !next) return;
  const ship = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  ship.setAttribute("r", "5");
  ship.setAttribute("class", kind);
  ships.append(ship);
  const began = performance.now();
  const move = (now) => {
    const leg = (now - began) / 1100;
    if (leg >= 2) return ship.remove();
    const path = leg < 1 ? route : next;
    const at = path.getPointAtLength(path.getTotalLength() * (leg % 1));
    ship.setAttribute("cx", at.x);
    ship.setAttribute("cy", at.y);
    requestAnimationFrame(move);
  };
  requestAnimationFrame(move);
}

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
};
function record(kind, name, data = {}, stack = "") {
  const seconds = Math.round((performance.now() - start) / 1000);
  const time = seconds < 100 ? `+${seconds} s` : `+${Math.round(seconds / 60)} min`;
  const item = make("li", kind, "");
  const what = make("span", "", "");
  what.append(`${kind} `, make("strong", "", name));
  const details = make("span", "donnees", "");
  for (const [key, value] of Object.entries(data)) details.append(`${key} `, make("b", "", value), " ");
  what.append(details);
  if (stack) what.append(make("span", "pile", stack));
  item.append(make("time", "", time), what);
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  list.append(item);
  if (list.children.length > KEPT) list.firstElementChild.remove();
  if (atEnd) list.scrollTop = list.scrollHeight;
  last.textContent = `${time} ${name}`;
  last.className = kind;
  sail(kind);
}

const family = (rules) => rules.find(([pattern]) => pattern.test(navigator.userAgent))?.[1] ?? "other";
record("event", "session_start", {
  browser: family([
    [/Edg\//, "edge"],
    [/Firefox\/|FxiOS/, "firefox"],
    [/Chrome\/|CriOS/, "chrome"],
    [/Safari\//, "safari"],
  ]),
  os: family([
    [/Android/, "android"],
    [/iPhone|iPad/, "ios"],
    [/Windows/, "windows"],
    [/Mac OS X/, "macos"],
    [/Linux|CrOS/, "linux"],
  ]),
  touch: matchMedia("(pointer: coarse)").matches,
  w: innerWidth,
  h: innerHeight,
});

try {
  new PerformanceObserver((entries, observer) => {
    const [entry] = entries.getEntries().slice(-1);
    observer.disconnect();
    record("metric", "web_vital_lcp", { value: `${Math.round(entry.startTime)} ms` });
  }).observe({ type: "largest-contentful-paint", buffered: true });
} catch {
  // Not measured by every browser.
}

const seen = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      record("event", "section_read", { section: target.dataset.section });
    }
  },
  { rootMargin: "-45% 0px -45% 0px" },
);
for (const section of document.querySelectorAll("[data-section]")) seen.observe(section);

document.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (link) record("event", "link_followed", { to: new URL(link.href).host || "ici" });
});
document.addEventListener("copy", () =>
  record("event", "text_copied", { length: String(getSelection()).length }),
);
document.addEventListener("visibilitychange", () =>
  record("event", document.hidden ? "page_hidden" : "page_shown"),
);

addEventListener("error", (event) => {
  if (!event.error) return;
  const stack = (event.error.stack ?? "")
    .split("\n")
    .filter((line) => line.includes("journal.js"))
    .map((line) => line.trim().replace(/https?:\/\/[^)\s]*\//, ""))
    .join("\n");
  record("error", event.error.name, { message: event.error.message }, stack);
});

function hoist(flag) {
  return flag.colours.length;
}
document.querySelector("#panne").addEventListener("click", function breakThisPage() {
  hoist({});
});

const toggle = document.querySelector("#replier");
toggle.addEventListener("click", () => {
  const open = toggle.getAttribute("aria-expanded") !== "true";
  toggle.setAttribute("aria-expanded", String(open));
  list.scrollTop = list.scrollHeight;
});
