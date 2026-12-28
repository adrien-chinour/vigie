/** What makes Vigie installable: its icons, its manifest, and what it says without a network. */
import type { PublicConfig } from "../config.ts";
import { MESSAGES } from "../client/messages.ts";

/** Files of `icons/`, given without a password: a system asks for them outside of the page. */
export const ICONS = [
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "apple-touch-icon.png",
] as const;
/** `--background` of styles.css, by day and by night. */
export const PAPER = { light: "#f5f9fa", dark: "#0c1d29" };

export const manifest = ({ title, locale }: PublicConfig): object => ({
  name: title,
  short_name: title,
  lang: locale,
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  // A manifest holds one colour: the page corrects the bar as soon as it is drawn.
  theme_color: PAPER.light,
  background_color: PAPER.light,
  icons: [
    { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});

const STYLE = `:root{color-scheme:light dark}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-content:center;justify-items:center;gap:.75rem;padding:1.5rem;box-sizing:border-box;text-align:center;font:16px/1.5 system-ui,sans-serif;background:${PAPER.light};color:#0c2433}
h1{font-size:1.5rem;line-height:1.2;margin:0}p{margin:0 0 .75rem;color:#4e6675}button{font:600 1rem system-ui,sans-serif;min-height:2.75rem;padding:0 1.5rem;border:0;border-radius:99px;background:#0a6c94;color:#fff}
button:focus-visible{outline:3px solid #41a9d8;outline-offset:2px}@media(prefers-color-scheme:dark){body{background:${PAPER.dark};color:#e3edf2}p{color:#94acba}}`;

function offlinePage(locale: PublicConfig["locale"]): string {
  const m = MESSAGES[locale];
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${m.offline}</title><style>${STYLE}</style></head><body><h1>${m.offline}</h1><p>${m.offlineLead}</p><button onclick="location.reload()">${m.retry}</button><script>addEventListener("online",()=>location.reload())</script></body></html>`;
}

/**
 * Carries the page it shows without a network, and opens no cache: a figure can never come from it. With a network it
 * stays out of the way, so that the browser itself asks for the password. Without one the server is still tried: it may
 * run on the same machine.
 */
export const serviceWorker = ({ locale }: PublicConfig): string => `const PAGE = ${JSON.stringify(
  offlinePage(locale),
)};
const OTHERS = /^\\/(?:api|ingest|w)\\//;
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (navigator.onLine || request.mode !== "navigate" || OTHERS.test(new URL(request.url).pathname)) return;
  event.respondWith(
    fetch(request).catch(() => new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } })),
  );
});
`;
