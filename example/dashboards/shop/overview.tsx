import { bucket, defineDashboard, filters, Grid, sql, Stat, TimeSeries } from "@vigie/dashboards";

/** A page to start from: rename the folder after your project, and ask your own questions. */
export default defineDashboard({
  title: "Overview",
  project: "shop",
  render: () => {
    const visits = sql<never>`FROM signals WHERE name = 'session_start' AND ${filters}`;
    return (
      <Grid cols={3}>
        <Stat title="Visits" query={sql`SELECT count() AS visits ${visits}`} />
        <TimeSeries
          title="Visits over time"
          span={2}
          query={sql<{
            t: number;
            visits: number;
          }>`SELECT ${bucket} AS t, count() AS visits ${visits} GROUP BY t ORDER BY t`}
        />
      </Grid>
    );
  },
});
