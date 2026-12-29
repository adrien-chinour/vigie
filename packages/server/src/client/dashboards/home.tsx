import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, ReferenceLine, XAxis, YAxis } from "recharts";
import type { ReactNode } from "react";
import { cn } from "cn";
import { useRows, useVigie } from "../context.ts";
import { defineDashboard } from "../define.ts";
import { slices } from "../format.ts";
import { useTimeLabel } from "../panels.tsx";
import { Link, Rows } from "../parts.tsx";
import { bucket, filters, others, sql } from "../sql.ts";
import { ChartContainer } from "../ui/chart.tsx";

interface Counts {
  sessions: number;
  devices: number;
  events: number;
  errors: number;
}
interface Project extends Counts {
  project: string;
  env: string;
  last_received: number;
  latest_release: string;
  own_errors: number;
}
interface Slice extends Counts {
  project: string;
  env: string;
  t: number;
}

/** The use is that of others; an error counts whoever meets it. */
const counts = sql<never>`
    uniqExactIf(session, session != '' AND ${others}) AS sessions,
    uniqExactIf(device, device != '' AND ${others}) AS devices,
    countIf(kind = 'event' AND ${others}) AS events,
    countIf(kind = 'error') AS errors`;

const projects = sql<Project>`
  SELECT project, env, ${counts},
    toUnixTimestamp64Milli(max(received_at)) AS last_received,
    argMax(release, received_at) AS latest_release,
    countIf(kind = 'error' AND NOT (${others})) AS own_errors
  FROM signals
  WHERE ${filters}
  GROUP BY project, env
  ORDER BY project, env`;

const activity = sql<Slice>`
  SELECT project, env, ${bucket} AS t, ${counts}
  FROM signals
  WHERE ${filters}
  GROUP BY project, env, t
  ORDER BY project, env, t`;

const EMPTY: Counts = { sessions: 0, devices: 0, events: 0, errors: 0 };

export default defineDashboard({
  title: (m) => m.home,
  order: 0,
  everyone: true,
  render: () => <Home />,
});

/**
 * Every project on the same horizon: what lives rises above the line, errors sink under it, and time is shared, so
 * that a trouble common to several projects lines up. Pointing at a moment reads it on every project at once.
 */
function Home() {
  const { messages, scope } = useVigie();
  const label = useTimeLabel();
  const found = useRows(projects);
  const active = useRows(activity).rows ?? [];
  const times = slices(scope.since, scope.until, scope.step);
  const [at, setAt] = useState<number | null>(null);
  return (
    <Rows result={found} empty={messages.noSignal}>
      {(rows) => (
        <div className="overflow-hidden rounded-xl border bg-card/80" onPointerLeave={() => setAt(null)}>
          <div className="divide-y">
            {rows.map((p) => (
              <Horizon
                key={`${p.project}:${p.env}`}
                project={p}
                at={at}
                onPoint={setAt}
                points={times.map(
                  (t) =>
                    active.find((a) => a.t === t && a.project === p.project && a.env === p.env) ?? {
                      ...EMPTY,
                      t,
                    },
                )}
              />
            ))}
          </div>
          <div className="nums grid border-t px-4 py-2.5 text-xs text-muted-foreground sm:px-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-8">
            <p className="flex items-center gap-4 max-lg:hidden">
              <Key color="bg-event">{messages.activeSessions}</Key>
              <Key color="bg-destructive">{messages.errors}</Key>
            </p>
            <p className="flex justify-between" aria-live="polite">
              <span>{label(times[0]!)}</span>
              {at !== null && <b className="font-semibold text-foreground">{label(at)}</b>}
              <span>{label(times.at(-1)!)}</span>
            </p>
          </div>
        </div>
      )}
    </Rows>
  );
}

const Key = ({ color, children }: { color: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <span className={cn("size-2 rounded-[2px]", color)} aria-hidden />
    {children}
  </span>
);

function Horizon({
  project: p,
  points,
  at,
  onPoint,
}: {
  project: Project;
  points: (Counts & { t: number })[];
  at: number | null;
  onPoint: (t: number | null) => void;
}) {
  const { messages, format, scope, link } = useVigie();
  const shown = (at !== null && points.find((s) => s.t === at)) || p;
  const { project, env } = p;
  const on = {
    data: points,
    margin: { top: 4, right: 0, bottom: 0, left: 0 },
    onMouseMove: ({ activeLabel }: { activeLabel?: string | number | undefined }) =>
      onPoint(activeLabel === undefined ? null : Number(activeLabel)),
  };
  // Bars and areas place a slice differently: both reserve the same room on each side.
  const axes = (
    <>
      <XAxis dataKey="t" hide scale="band" />
      {at !== null && <ReferenceLine x={at} stroke="var(--muted-foreground)" strokeDasharray="2 3" />}
    </>
  );
  const figures: [string, string, boolean][] = [
    [messages.sessions, format.count(shown.sessions), false],
    [messages.devices, format.count(shown.devices), false],
    [messages.events, format.count(shown.events), false],
    [messages.errors, format.count(shown.errors), shown.errors > 0],
  ];
  return (
    <article className="grid gap-4 p-4 sm:px-5 lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-8">
      <div className="min-w-0">
        <h2 className="truncate text-lg font-semibold">
          <Link to={link({ project, env })} className="hover:underline">
            {project}
          </Link>
        </h2>
        <p className="truncate text-sm text-muted-foreground">
          {env === "prod" ? "" : `${env}, `}
          {messages.lastSignal} {format.ago(p.last_received, scope.until)}
        </p>
        <dl className="mt-4 grid grid-cols-4 gap-3 lg:grid-cols-2 lg:gap-y-2">
          {figures.map(([name, value, bad]) => (
            <div key={name} className="min-w-0">
              <dt className="truncate text-xs text-muted-foreground">{name}</dt>
              <dd className={cn("nums text-xl leading-7 font-semibold", bad && "text-destructive")}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        {p.errors > 0 && (
          <Link
            to={link({ project, env, dashboard: "sessions", mine: p.own_errors > 0, vars: { errors: "" } })}
            className="mt-3 inline-block text-sm text-primary hover:underline"
          >
            {messages.sessionsWithError}
          </Link>
        )}
      </div>
      <div
        className="min-w-0 self-end"
        role="img"
        aria-label={`${project} : ${format.count(p.sessions)} ${messages.sessions}, ${format.count(p.errors)} ${messages.errors}`}
      >
        <ChartContainer config={{}} className="aspect-auto h-28 w-full">
          <AreaChart {...on}>
            {axes}
            <YAxis hide />
            <Area
              dataKey="sessions"
              type="monotone"
              stroke="var(--event)"
              strokeWidth={2}
              fill="var(--event)"
              fillOpacity={0.16}
              isAnimationActive={false}
              activeDot={false}
            />
          </AreaChart>
        </ChartContainer>
        <ChartContainer config={{}} className="aspect-auto h-10 w-full border-t border-foreground/60">
          <BarChart {...on} margin={{ ...on.margin, top: 0 }}>
            {axes}
            <YAxis hide reversed domain={[0, (max: number) => Math.max(4, max)]} />
            <Bar
              dataKey="errors"
              fill="var(--destructive)"
              radius={[4, 4, 0, 0]}
              maxBarSize={14}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
      </div>
    </article>
  );
}
