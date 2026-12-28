import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { PublicConfig } from "../config.ts";
import { App } from "./app.tsx";
import audience from "./dashboards/audience.tsx";
import errors from "./dashboards/errors.tsx";
import events from "./dashboards/events.tsx";
import home from "./dashboards/home.tsx";
import logs from "./dashboards/logs.tsx";
import performance from "./dashboards/performance.tsx";
import sessions from "./dashboards/sessions.tsx";
import { Registry } from "./registry.ts";
import { applyTheme, paintBar, readTheme } from "./theme.ts";

/** Draws Vigie with the dashboards of an instance: modules by path. Called by the page that the CLI generates. */
export async function mount(modules: Record<string, unknown>, folder: string): Promise<void> {
  applyTheme(readTheme());
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintBar);
  // Only an https address, or this machine, may have one.
  if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
  const own = Object.fromEntries(
    Object.entries(modules).map(([path, module]) => [path.slice(folder.length), module]),
  );
  let config: PublicConfig = { title: "Vigie", locale: "en" };
  try {
    const res = await fetch("/api/config");
    if (res.ok) config = (await res.json()) as PublicConfig;
  } catch {
    // The panels will say that nothing answers.
  }
  document.documentElement.lang = config.locale;
  createRoot(document.querySelector("#root")!).render(
    <StrictMode>
      <App
        config={config}
        registry={new Registry({ home, audience, events, sessions, errors, performance, logs }, own)}
      />
    </StrictMode>,
  );
}
