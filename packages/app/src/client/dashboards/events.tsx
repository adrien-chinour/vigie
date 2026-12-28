import { List } from "../charts.tsx";
import { useVigie } from "../context.ts";
import { defineDashboard, select } from "../define.ts";
import { Grid, Panel, Table, TimeSeries } from "../panels.tsx";
import { Data, Link } from "../parts.tsx";
import { bucket, filters, sql } from "../sql.ts";

interface Event {
  name: string;
  count: number;
  sessions: number;
  last_received: number;
}
interface Occurrence {
  t: number;
  session: string;
  data: string;
}

export default defineDashboard({
  title: (m) => m.events,
  project: "*",
  order: 10,
  variables: {
    event: select(
      (m) => m.event,
      sql`SELECT name FROM signals WHERE kind = 'event' AND ${filters} GROUP BY name ORDER BY name LIMIT 500`,
      (m) => m.allEvents,
    ),
  },
  render: ({ event }) => <Events event={event} />,
});

function Events({ event }: { event: string }) {
  const { messages, format, scope, link } = useVigie();
  return (
    <Grid cols={7}>
      <Table
        title={messages.events}
        span={3}
        query={sql<Event>`
          SELECT name, count() AS count,
            uniqExactIf(session, session != '') AS sessions,
            toUnixTimestamp64Milli(max(received_at)) AS last_received
          FROM signals
          WHERE kind = 'event' AND ${filters}
          GROUP BY name
          ORDER BY count DESC
          LIMIT 500`}
        highlight={(e) => e.name === event}
        columns={{
          name: {
            label: messages.name,
            render: (e) => (
              <Link
                to={link({ vars: e.name === event ? {} : { event: e.name } })}
                className="font-mono text-xs hover:underline"
                current={e.name === event}
              >
                {e.name}
              </Link>
            ),
          },
          count: { label: messages.total },
          sessions: { label: messages.sessions },
          last_received: { label: messages.last, render: (e) => format.ago(e.last_received, scope.until) },
        }}
      />
      <Grid span={4} cols={1}>
        <TimeSeries
          title={event || messages.allEvents}
          labels={{ count: messages.occurrences }}
          query={sql<{ t: number; count: number }>`
            SELECT ${bucket} AS t, count() AS count
            FROM signals
            WHERE kind = 'event' ${event ? sql`AND name = ${event}` : sql``} AND ${filters}
            GROUP BY t
            ORDER BY t`}
        />
        {event ? (
          <Detail event={event} />
        ) : (
          <p className="col-span-2 px-1 text-sm text-muted-foreground lg:col-span-1">{messages.pickEvent}</p>
        )}
      </Grid>
    </Grid>
  );
}

function Detail({ event }: { event: string }) {
  const { messages, format, link } = useVigie();
  return (
    <>
      <Panel
        title={messages.data}
        empty={messages.noData}
        query={sql<{ key: string; value: string; count: number }>`
          SELECT field.1 AS key, trim(BOTH '"' FROM field.2) AS value, count() AS count
          FROM signals
          ARRAY JOIN JSONExtractKeysAndValuesRaw(toJSONString(data)) AS field
          WHERE kind = 'event' AND name = ${event} AND ${filters}
          GROUP BY key, value
          ORDER BY key, count DESC, value
          LIMIT 8 BY key`}
      >
        {(rows) => (
          <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {[...new Set(rows.map((r) => r.key))].map((key) => (
              <div key={key} className="min-w-0">
                <h3 className="mb-1.5 font-mono text-xs text-muted-foreground">{key}</h3>
                <List
                  items={rows.filter((r) => r.key === key).map((r) => ({ label: r.value, value: r.count }))}
                  unit={format.count}
                />
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Panel
        title={messages.latest}
        actions={
          <Link
            to={link({ dashboard: "sessions", vars: { event } })}
            className="text-sm text-primary hover:underline"
          >
            {messages.concerned}
          </Link>
        }
        query={sql<Occurrence>`
          SELECT toUnixTimestamp64Milli(time) AS t, session, toJSONString(data) AS data
          FROM signals
          WHERE kind = 'event' AND name = ${event} AND ${filters}
          ORDER BY received_at DESC
          LIMIT 50`}
      >
        {(rows) => (
          <ul className="divide-y">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
                {r.session ? (
                  <Link
                    to={link({ session: r.session })}
                    className="nums shrink-0 text-primary hover:underline"
                  >
                    {format.moment(r.t)}
                  </Link>
                ) : (
                  <span className="nums shrink-0">{format.moment(r.t)}</span>
                )}
                <Data json={r.data} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
