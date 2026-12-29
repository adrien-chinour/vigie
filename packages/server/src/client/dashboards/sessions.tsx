import { useVigie } from "../context.ts";
import { defineDashboard, select, toggle } from "../define.ts";
import { Grid, Table } from "../panels.tsx";
import { Link } from "../parts.tsx";
import { filters, sql } from "../sql.ts";

interface Row {
  session: string;
  latest_release: string;
  start: number;
  end: number;
  events: number;
  errors: number;
  browser: string;
  os: string;
  touch: boolean;
}

export default defineDashboard({
  title: (m) => m.sessions,
  project: "*",
  order: 20,
  variables: {
    errors: toggle((m) => m.errorsOnly),
    event: select(
      (m) => m.event,
      sql`SELECT name FROM signals WHERE kind = 'event' AND ${filters} GROUP BY name ORDER BY name LIMIT 500`,
      (m) => m.allEvents,
    ),
  },
  render: (values) => <Sessions {...values} />,
});

const LIMIT = 200;

function Sessions({ errors, event }: { errors: boolean; event: string }) {
  const { messages, format, link } = useVigie();
  return (
    <Grid cols={1}>
      <Table
        title={messages.sessions}
        empty={messages.noSession}
        query={sql<Row>`
          SELECT session, argMax(release, received_at) AS latest_release,
            toUnixTimestamp64Milli(min(time)) AS start,
            toUnixTimestamp64Milli(max(time)) AS end,
            countIf(kind = 'event') AS events, countIf(kind = 'error') AS errors,
            anyIf(data.browser::String, name = 'session_start') AS browser,
            anyIf(data.os::String, name = 'session_start') AS os,
            toBool(countIf(name = 'session_start' AND data.touch::String = 'true') > 0) AS touch
          FROM signals
          WHERE session != '' AND ${filters}
          GROUP BY session
          HAVING true ${errors ? sql`AND errors > 0` : sql``} ${
            event ? sql`AND countIf(kind = 'event' AND name = ${event}) > 0` : sql``
          }
          ORDER BY start DESC
          LIMIT ${LIMIT}`}
        columns={{
          start: {
            label: messages.start,
            right: false,
            render: (s) => (
              <Link to={link({ session: s.session })} className="nums text-primary hover:underline">
                {format.moment(s.start)}
              </Link>
            ),
          },
          errors: {
            label: messages.errors,
            render: (s) => (
              <span className={s.errors ? "font-semibold text-destructive" : undefined}>
                {format.count(s.errors)}
              </span>
            ),
          },
          end: { label: messages.duration, render: (s) => format.duration(s.end - s.start) },
          events: { label: messages.events },
          browser: {
            label: messages.browser,
            render: (s) =>
              [s.browser, s.os, s.touch && messages.touch].filter(Boolean).join(", ") || messages.unknown,
          },
          latest_release: {
            label: messages.release,
            render: (s) => <span className="font-mono text-xs">{s.latest_release}</span>,
          },
        }}
      />
      <p className="col-span-2 px-1 text-sm text-muted-foreground lg:col-span-1">
        {messages.latestOnly(format.count(LIMIT))}
      </p>
    </Grid>
  );
}
