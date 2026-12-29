import { LEVELS } from "@adrien-chinour/vigie/protocol";
import { useVigie } from "../context.ts";
import { defineDashboard, select, text } from "../define.ts";
import { Grid, Logs, TimeSeries } from "../panels.tsx";
import { bucket, sql } from "../sql.ts";
import { logLines, logs } from "../../questions.ts";

const LIMIT = 100;

export default defineDashboard({
  title: (m) => m.logs,
  project: "*",
  everyone: true,
  order: 40,
  variables: {
    search: text((m) => m.searchLogs),
    level: select(
      (m) => m.level,
      LEVELS.slice(1),
      (m) => m.allLevels,
    ),
  },
  render: (values) => <Lines {...values} />,
});

function Lines({ search, level }: { search: string; level: string }) {
  const { messages, format } = useVigie();
  return (
    <Grid cols={1}>
      <TimeSeries
        title={messages.overTime}
        height={120}
        kind="bar"
        labels={{ others: messages.others, serious: messages.serious }}
        query={sql<{ t: number; others: number; serious: number }>`
          SELECT ${bucket} AS t, countIf(level NOT IN ('warn', 'error')) AS others,
            countIf(level IN ('warn', 'error')) AS serious ${logs(level, search)} GROUP BY t`}
      />
      <Logs title={messages.logs} empty={messages.noLog} query={logLines(level, search, LIMIT)} />
      <p className="col-span-2 px-1 text-sm text-muted-foreground lg:col-span-1">
        {messages.latestOnly(format.count(LIMIT))}
      </p>
    </Grid>
  );
}
