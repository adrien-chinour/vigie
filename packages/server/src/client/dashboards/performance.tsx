import type { ReactNode } from "react";
import { useVigie } from "../context.ts";
import { defineDashboard } from "../define.ts";
import type { Format } from "../format.ts";
import { Grid, Stat, Stats, Table, TimeSeries } from "../panels.tsx";
import { Link } from "../parts.tsx";
import { bucket, filters, sql } from "../sql.ts";
import type { Verdict, Vital } from "../../questions.ts";
import {
  FEW,
  operations,
  otherMeasures,
  releaseTimes,
  slowest,
  SPAN_DAYS,
  verdictOf,
  VITAL_NAMES,
  VITALS,
  webVitals,
} from "../../questions.ts";

export default defineDashboard({
  title: (m) => m.performance,
  project: "*",
  order: 35,
  render: () => <Performance />,
});

const TONES: Record<Verdict, string> = {
  good: "text-span",
  improve: "text-warn",
  poor: "text-destructive",
  few: "",
};
const writeOf = (name: Vital, format: Format): ((value: number) => string) =>
  name === "web_vital_cls" ? format.score : format.timing;

function Performance() {
  const { messages, format, scope, view, link } = useVigie();
  // Not a choice of the header: one comes to an operation from the list, or by its address.
  const { operation = "" } = view.vars;
  return (
    <Grid cols={1}>
      <Stats>
        {VITAL_NAMES.map((name) => (
          <Stat
            key={name}
            title={VITALS[name].label}
            better="down"
            unit={writeOf(name, format)}
            query={webVitals([name])}
            empty={messages.noVital}
            note={(row) => {
              const verdict = verdictOf(row);
              return (
                <>
                  <span className={`font-medium ${TONES[verdict]}`}>{messages.verdicts[verdict]}</span>
                  {`, ${messages.measures(format.count(row.count))}`}
                </>
              );
            }}
          />
        ))}
      </Stats>
      {scope.until - scope.since > SPAN_DAYS * 86_400_000 && (
        <p className="col-span-2 px-1 text-sm text-muted-foreground lg:col-span-1">
          {messages.spanDays(format.count(SPAN_DAYS))}
        </p>
      )}
      {operation && <One operation={operation} />}
      <Table
        title={messages.operations}
        empty={messages.noOperation}
        query={operations}
        highlight={(o) => o.name === operation}
        columns={{
          name: {
            label: messages.name,
            render: (o) => (
              <Link
                to={link({ vars: o.name === operation ? {} : { operation: o.name } })}
                className="block min-w-40 font-mono text-xs break-all whitespace-normal hover:underline"
                current={o.name === operation}
              >
                {o.name}
              </Link>
            ),
          },
          count: { label: messages.total },
          p50: {
            label: "p50",
            render: (o) => <Judged value={o.p50} count={o.count} write={format.timing} />,
          },
          p95: {
            label: "p95",
            render: (o) => <Judged value={o.p95} count={o.count} write={format.timing} />,
          },
          max: { label: messages.max, render: (o) => format.timing(o.max) },
        }}
      />
      <Table
        title={messages.byRelease}
        empty={messages.noReleaseTimes}
        query={releaseTimes}
        columns={{
          release: {
            label: messages.release,
            render: (r) => <span className="font-mono text-xs">{r.release}</span>,
          },
          lcp: {
            label: "LCP",
            right: true,
            render: (r) => (
              <Judged vital="web_vital_lcp" value={r.lcp} count={r.lcps} write={format.timing} />
            ),
          },
          inp: {
            label: "INP",
            right: true,
            render: (r) => (
              <Judged vital="web_vital_inp" value={r.inp} count={r.inps} write={format.timing} />
            ),
          },
          cls: {
            label: "CLS",
            right: true,
            render: (r) => <Judged vital="web_vital_cls" value={r.cls} count={r.clss} write={format.score} />,
          },
          server: {
            label: messages.server95,
            right: true,
            render: (r) => <Judged value={r.server} count={r.spans} write={format.timing} />,
          },
          latest: { label: messages.last, render: (r) => format.ago(r.latest, scope.until) },
        }}
      />
      <Table
        title={messages.otherMeasures}
        empty={messages.noMeasure}
        query={otherMeasures}
        columns={{
          name: {
            label: messages.name,
            render: (m) => (
              <span className="block min-w-32 font-mono text-xs break-all whitespace-normal">{m.name}</span>
            ),
          },
          count: { label: messages.total },
          p50: {
            label: messages.median,
            render: (m) => <Judged value={m.p50} count={m.count} write={format.score} />,
          },
          p5: { label: "p5", render: (m) => <Judged value={m.p5} count={m.count} write={format.score} /> },
          p95: { label: "p95", render: (m) => <Judged value={m.p95} count={m.count} write={format.score} /> },
        }}
      />
    </Grid>
  );
}

/** A percentile in a table, with what is to be said of it below: too few measures, or the verdict of a Web Vital. */
function Judged({
  vital,
  value,
  count,
  write,
}: {
  vital?: Vital;
  value: number | null;
  count: number;
  write: (value: number) => string;
}): ReactNode {
  const { messages } = useVigie();
  if (value === null || !count) return "—";
  const verdict = vital ? verdictOf({ name: vital, p75: value, count }) : count < FEW ? "few" : undefined;
  return (
    <>
      {write(value)}
      {verdict && (
        <span className={`block text-xs ${TONES[verdict] || "text-muted-foreground"}`}>
          {messages.verdicts[verdict]}
        </span>
      )}
    </>
  );
}

function One({ operation }: { operation: string }) {
  const { messages, format, link } = useVigie();
  return (
    <>
      <Link
        to={link({ vars: {} })}
        className="col-span-2 justify-self-start px-1 text-sm text-primary hover:underline lg:col-span-1"
      >
        {messages.allOperations}
      </Link>
      <TimeSeries
        title={operation}
        empty={messages.operationGone}
        kind="line"
        unit={format.timing}
        query={sql<{ t: number; p50: number; p95: number }>`
          SELECT ${bucket} AS t, quantile(0.5)(value) AS p50, quantile(0.95)(value) AS p95
          FROM signals WHERE kind = 'span' AND name = ${operation} AND ${filters} GROUP BY t`}
      />
      <Table
        title={messages.slowest}
        empty={messages.operationGone}
        query={slowest(operation)}
        columns={{
          t: {
            label: messages.date,
            right: false,
            render: (e) =>
              e.session ? (
                <Link to={link({ session: e.session })} className="nums text-primary hover:underline">
                  {format.moment(e.t)}
                </Link>
              ) : (
                format.moment(e.t)
              ),
          },
          release: {
            label: messages.release,
            render: (e) => <span className="font-mono text-xs">{e.release}</span>,
          },
          value: { label: messages.duration, render: (e) => format.timing(e.value) },
        }}
      />
    </>
  );
}
