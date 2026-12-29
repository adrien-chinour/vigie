import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { motion, MotionConfig } from "motion/react";
import type { PublicConfig } from "../config.ts";
import { useConnection } from "./connection.ts";
import type { Vigie } from "./context.ts";
import { createLink, useRows, useScopedQuery, useVigie, VigieContext } from "./context.ts";
import { Check, Choice, Control, PeriodChoice } from "./controls.tsx";
import type { Dashboard, Values, Variables } from "./define.ts";
import { valuesOf } from "./define.ts";
import { Dock } from "./dock.tsx";
import { createFormat } from "./format.ts";
import { navigate, parse, PERIODS, useAddress } from "./location.ts";
import type { Messages } from "./messages.ts";
import { MESSAGES, read } from "./messages.ts";
import { Guard, Link } from "./parts.tsx";
import type { Registry } from "./registry.ts";
import { Session } from "./session.tsx";
import { Shares, SharedContext } from "./share.ts";
import { period, sql } from "./sql.ts";
import { Button } from "./ui/button.tsx";
import { TooltipProvider } from "./ui/tooltip.tsx";
import { WidgetButton } from "./widgets.tsx";

const YEAR = 365 * 86_400_000;

export function App({ config, registry }: { config: PublicConfig; registry: Registry }) {
  const address = useAddress();
  const now = useNow();
  const { retry } = useConnection();
  const vigie = useMemo((): Vigie => {
    const view = parse(new URL(address));
    const { ms, step } = PERIODS[view.period];
    const { project, env, release } = view;
    const mine = view.mine || !!registry.find(project, view.slug)?.everyone;
    return {
      config,
      messages: MESSAGES[config.locale],
      format: createFormat(config.locale),
      view,
      scope: { project, env, release, since: now - ms, until: now, step, mine },
      link: createLink(view),
    };
  }, [address, now, config, registry]);
  const { view, messages } = vigie;
  const dashboard = view.session ? undefined : registry.find(view.project, view.slug);
  const title = view.session ? messages.session : dashboard && read(dashboard.title, messages);
  useEffect(() => {
    document.title = [title, view.project, config.title].filter(Boolean).join(" · ");
  }, [title, view.project, config.title]);
  // Rather than figures that would pass for those of now.
  if (retry) return <Offline messages={messages} retry={retry} />;
  return (
    <VigieContext value={vigie}>
      <TooltipProvider delayDuration={200}>
        <MotionConfig reducedMotion="user" transition={{ type: "spring", bounce: 0.18, duration: 0.5 }}>
          <Page registry={registry} dashboard={dashboard} title={title}>
            {/* A dashboard starts afresh when left: its hooks belong to it alone. */}
            <Guard key={`${view.project}/${view.session || view.slug}`} message={messages.crashed}>
              {view.session ? (
                <Session />
              ) : dashboard ? (
                <Render dashboard={dashboard} values={valuesOf(dashboard.variables, view.vars)} />
              ) : (
                <div className="py-16 text-center text-sm">
                  <p className="mb-3">{messages.notFound}</p>
                  <Link to={vigie.link({ project: "" })} className="text-primary hover:underline">
                    {messages.backHome}
                  </Link>
                </div>
              )}
            </Guard>
          </Page>
        </MotionConfig>
      </TooltipProvider>
    </VigieContext>
  );
}

const Offline = ({ messages, retry }: { messages: Messages; retry: () => void }): ReactNode => (
  <main
    role="alert"
    className="grid min-h-dvh place-content-center justify-items-center gap-3 p-6 text-center"
  >
    <h1 className="text-2xl font-semibold">{messages.offline}</h1>
    <p className="mb-3 text-muted-foreground">{messages.offlineLead}</p>
    <Button className="h-11 rounded-full px-6 text-base" onClick={retry}>
      {messages.retry}
    </Button>
  </main>
);

/** Makes `render` a component of its own. */
const Render = ({ dashboard, values }: { dashboard: Dashboard; values: Values<Variables> }): ReactNode =>
  dashboard.render(values);

/** Every project ever seen, with its environments: one that went silent stays within reach. */
function useSeen(): { project: string; env: string }[] {
  const { scope } = useVigie();
  return (
    useScopedQuery(
      sql<{ project: string; env: string }>`
        SELECT project, env FROM signals WHERE ${period} GROUP BY project, env ORDER BY project, env`,
      { ...scope, since: scope.until - YEAR },
    ).rows ?? []
  );
}

function Page({
  registry,
  dashboard,
  title,
  children,
}: {
  registry: Registry;
  dashboard: Dashboard | undefined;
  title: string | undefined;
  children: ReactNode;
}) {
  const { messages, view, link } = useVigie();
  const seen = useSeen();
  const { project } = view;
  const [shares] = useState(() => new Shares());
  const envs = [...new Set([...seen.filter((p) => p.project === project).map((p) => p.env), view.env])];
  const releases = useRows(
    project && !view.session
      ? sql<{ release: string }>`
          SELECT release FROM signals
          WHERE project = ${project} AND env = ${view.env} AND ${period}
          GROUP BY release ORDER BY min(received_at) DESC LIMIT 50`
      : undefined,
  ).rows;
  // Asked again when one comes back from a session, where a device is marked.
  const own = useRows(
    project && !view.session && !dashboard?.everyone
      ? sql`SELECT device FROM own_devices WHERE project = ${project} LIMIT 1`
      : undefined,
  ).rows;
  return (
    <>
      <Dock
        registry={registry}
        dashboard={dashboard}
        projects={[...new Set([...seen.map((p) => p.project), project])].filter(Boolean)}
      />
      {/* The bottom margin lets the end of the page rise above the dock. */}
      <main className="mx-auto flex w-full max-w-[96rem] flex-col pt-[calc(1.25rem+var(--safe-top))] pr-[max(0.75rem,var(--safe-right))] pb-[calc(7rem+var(--safe-bottom))] pl-[max(0.75rem,var(--safe-left))] sm:pt-[calc(1.75rem+var(--safe-top))] sm:pr-[max(1.5rem,var(--safe-right))] sm:pl-[max(1.5rem,var(--safe-left))]">
        <h1 className="mb-4 flex min-h-12 items-center px-1 text-3xl font-semibold">{title}</h1>
        {!view.session && (
          <div className="glass sticky top-[calc(0.75rem+var(--safe-top))] z-30 mb-5 flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-full p-1 [scrollbar-width:none] lg:-mt-16 lg:self-end">
            {Object.entries(dashboard?.variables ?? {}).map(([name, variable]) => (
              <Control key={`${project}/${view.slug}/${name}`} name={name} variable={variable} />
            ))}
            {project && envs.length > 1 && (
              <Choice
                label={messages.environment}
                value={view.env}
                options={envs}
                onChange={(env) => navigate(link({ env, release: "" }))}
              />
            )}
            {project && (
              <Choice
                label={messages.release}
                value={view.release}
                all={messages.allReleases}
                options={(releases ?? []).map((r) => r.release)}
                onChange={(release) => navigate(link({ release }))}
              />
            )}
            {!!own?.length && (
              <Check
                label={messages.withMine}
                checked={view.mine}
                onChange={(mine) => navigate(link({ mine }))}
              />
            )}
            <PeriodChoice />
            {dashboard && <WidgetButton shares={shares} title={title ?? ""} />}
          </div>
        )}
        {/* Each place appears on its own: the one before leaves at once, not to make one wait. */}
        <motion.div
          key={`${project}/${view.session || view.slug}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
        >
          <SharedContext value={shares}>{children}</SharedContext>
        </motion.div>
      </main>
    </>
  );
}

/** Current time, moved every 30 s while the page is looked at: every query follows it. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const move = (): void => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = setInterval(move, 30_000);
    document.addEventListener("visibilitychange", move);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", move);
    };
  }, []);
  return now;
}
