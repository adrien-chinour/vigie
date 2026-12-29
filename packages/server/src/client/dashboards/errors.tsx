import { useRows, useVigie } from "../context.ts";
import { defineDashboard, text, toggle } from "../define.ts";
import { BarList, Grid, Panel, Stat, Stats, Table, TimeSeries } from "../panels.tsx";
import { Data, Link } from "../parts.tsx";
import type { Sql } from "../sql.ts";
import { bucket, filters, history, sql } from "../sql.ts";
import { browsersOf, errorGroups, occurrences } from "../../questions.ts";

export default defineDashboard({
  title: (m) => m.errors,
  project: "*",
  everyone: true,
  order: 30,
  variables: { search: text((m) => m.filterErrors), new: toggle((m) => m.newOnly) },
  render: (values) => <Errors search={values.search} fresh={values.new} />,
});

function Errors({ search, fresh }: { search: string; fresh: boolean }) {
  // Not a choice of the header: one comes to an error from the list, or by its address.
  const { error } = useVigie().view.vars;
  return error ? <One fingerprint={error} /> : <All search={search} fresh={fresh} />;
}

function All({ search, fresh }: { search: string; fresh: boolean }) {
  const { messages, format, scope, link } = useVigie();
  const errors = sql<never>`FROM signals WHERE kind = 'error' AND ${filters}`;
  return (
    <Grid cols={1}>
      <Stats>
        <Stat title={messages.occurrences} better="down" query={sql`SELECT count() AS errors ${errors}`} />
        <Stat
          title={messages.distinctErrors}
          better="down"
          query={sql`SELECT uniqExact(fingerprint) AS groups ${errors}`}
        />
        <Stat
          title={messages.sessionsHit}
          better="down"
          unit="percent"
          query={sql`
            SELECT uniqExactIf(session, kind = 'error') / uniqExact(session) AS share
            FROM signals WHERE session != '' AND ${filters}`}
        />
      </Stats>
      <TimeSeries
        title={messages.overTime}
        labels={{ errors: messages.errors }}
        tone="destructive"
        query={sql<{
          t: number;
          errors: number;
        }>`SELECT ${bucket} AS t, count() AS errors ${errors} GROUP BY t`}
      />
      <Table
        title={messages.errors}
        empty={messages.noError}
        query={errorGroups({ search, fresh })}
        columns={{
          said: {
            label: messages.error,
            render: (e) => (
              <Link
                to={link({ vars: { error: e.fingerprint } })}
                className="block max-w-2xl min-w-52 whitespace-normal hover:underline"
              >
                <span className="font-medium text-destructive">{e.error}</span>{" "}
                <span className="line-clamp-2 break-words">{e.said}</span>
              </Link>
            ),
          },
          count: { label: messages.total },
          sessions: { label: messages.sessions },
          releases: {
            label: messages.release,
            render: (e) => (
              <span className="font-mono text-xs">
                {e.releases.slice(-2).join(", ")}
                {e.releases.length > 2 && ` +${e.releases.length - 2}`}
              </span>
            ),
          },
          born: {
            label: messages.firstSeen,
            render: (e) => (
              <span className={e.is_new ? "font-medium text-destructive" : undefined}>
                {format.moment(e.born)}
                {e.is_new && ` (${messages.isNew})`}
              </span>
            ),
          },
          latest: { label: messages.lastSeen, render: (e) => format.ago(e.latest, scope.until) },
        }}
      />
    </Grid>
  );
}

function One({ fingerprint }: { fingerprint: string }) {
  const { messages, format, link } = useVigie();
  const these = (columns: Sql<never>): Sql<{ n: number }> => sql`
    SELECT ${columns} AS n FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${filters}`;
  const latest = occurrences(fingerprint, 50);
  return (
    <Grid cols={2}>
      <Link
        to={link({ vars: {} })}
        className="col-span-2 justify-self-start px-1 text-sm text-primary hover:underline"
      >
        {messages.allErrors}
      </Link>
      <Panel title={messages.latestOne} span={2} query={latest}>
        {([last]) => (
          <div className="grid gap-3">
            <p className="text-lg break-words">
              <Named fingerprint={fingerprint} /> {last!.message}
            </p>
            {last!.stack ? (
              <pre className="overflow-x-auto rounded-lg bg-muted p-4 font-mono text-xs leading-relaxed">
                {last!.stack}
              </pre>
            ) : (
              <p className="text-sm text-muted-foreground">{messages.noStack}</p>
            )}
          </div>
        )}
      </Panel>
      <Stats>
        <Stat title={messages.occurrences} better="down" query={these(sql`count()`)} />
        <Stat
          title={messages.sessions}
          better="down"
          query={these(sql`uniqExactIf(session, session != '')`)}
        />
        <Stat title={messages.devices} better="down" query={these(sql`uniqExactIf(device, device != '')`)} />
        <Stat
          title={messages.firstSeen}
          unit={format.moment}
          query={sql<{ t: number; release: string }>`
            SELECT toUnixTimestamp64Milli(min(received_at)) AS t, argMin(release, received_at) AS release
            FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${history}`}
          note={(r) => `${messages.release} ${r.release}`}
        />
      </Stats>
      <TimeSeries
        title={messages.overTime}
        span={2}
        labels={{ errors: messages.occurrences }}
        tone="destructive"
        query={sql<{ t: number; errors: number }>`
          SELECT ${bucket} AS t, count() AS errors
          FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${filters} GROUP BY t`}
      />
      <BarList
        title={messages.release}
        query={sql`
          SELECT release, count() AS errors
          FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${filters}
          GROUP BY release ORDER BY errors DESC LIMIT 12`}
      />
      <BarList title={messages.browser} query={browsersOf(fingerprint)} />
      <Table
        title={messages.latest}
        span={2}
        query={latest}
        columns={{
          t: {
            label: messages.date,
            right: false,
            render: (o) =>
              o.session ? (
                <Link to={link({ session: o.session })} className="nums text-primary hover:underline">
                  {format.moment(o.t)}
                </Link>
              ) : (
                format.moment(o.t)
              ),
          },
          release: {
            label: messages.release,
            render: (o) => <span className="font-mono text-xs">{o.release}</span>,
          },
          message: {
            label: messages.message,
            render: (o) => <span className="line-clamp-2 min-w-52 whitespace-normal">{o.message}</span>,
          },
          data: { label: messages.data, render: (o) => <Data json={o.data} /> },
        }}
      />
    </Grid>
  );
}

function Named({ fingerprint }: { fingerprint: string }) {
  const { rows } = useRows(sql<{ name: string }>`
    SELECT any(name) AS name FROM signals WHERE kind = 'error' AND fingerprint = ${fingerprint} AND ${history}`);
  return <span className="font-semibold text-destructive">{rows?.[0]?.name}</span>;
}
