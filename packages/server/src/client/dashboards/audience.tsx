import { useRows, useVigie } from "../context.ts";
import { defineDashboard } from "../define.ts";
import { BarList, Frame, Grid, Stat, Stats, TimeSeries } from "../panels.tsx";
import {
  audienceOverTime,
  entryPages,
  exitPages,
  pageViews,
  returning,
  topPages,
  visitDuration,
  visitors,
  visits,
  visitsBy,
} from "../../questions.ts";

export default defineDashboard({
  title: (m) => m.audience,
  project: "*",
  order: 5,
  render: () => <Audience />,
});

function Audience() {
  const { messages, format } = useVigie();
  const seen = useRows(pageViews).rows?.[0]?.views;
  const known = (value: string): string => value || messages.unknown;
  return (
    <Grid cols={6}>
      <Stats>
        <Stat title={messages.visitors} better="up" query={visitors} />
        <Stat
          title={messages.visits}
          better="up"
          query={visits}
          note={(v) => (v.anonymous ? messages.anonymous(format.count(v.anonymous)) : null)}
        />
        <Stat title={messages.pageViews} better="up" query={pageViews} />
        <Stat title={messages.medianVisit} better="up" unit="duration" query={visitDuration} />
        <Stat title={messages.returning} better="up" unit="percent" query={returning} />
      </Stats>
      <TimeSeries
        title={messages.overTime}
        span={6}
        // Nobody is zero, not a hole.
        kind="area"
        labels={{ visitors: messages.visitors, visits: messages.visits }}
        query={audienceOverTime}
      />
      {seen === 0 ? (
        <Frame title={messages.pages} span={6}>
          <p className="max-w-3xl text-sm break-words text-muted-foreground">{messages.noPage}</p>
        </Frame>
      ) : (
        <>
          <BarList title={messages.topPages} span={2} share={false} query={topPages} />
          <BarList title={messages.entryPages} span={2} query={entryPages} />
          <BarList title={messages.exitPages} span={2} query={exitPages} />
        </>
      )}
      <BarList
        title={messages.origins}
        span={2}
        label={(value) => value || messages.direct}
        query={visitsBy("referrer")}
      />
      <BarList title={messages.browser} span={2} label={known} query={visitsBy("browser")} />
      <BarList title={messages.systems} span={2} label={known} query={visitsBy("os")} />
      <BarList title={messages.languages} span={3} label={known} query={visitsBy("lang")} />
      <BarList
        title={messages.screens}
        span={3}
        label={(value) =>
          value === "true" || value === "false" ? messages.touchKinds[value] : messages.unknown
        }
        query={visitsBy("touch")}
      />
    </Grid>
  );
}
