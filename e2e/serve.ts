/** Vigie, in a process that the tests can kill, with a database of its own. */
import { join } from "node:path";
import { start } from "../packages/server/src/server/start.ts";

await start(
  {},
  {
    migrations: join(import.meta.dirname, "../packages/server/migrations"),
    pages: join(import.meta.dirname, ".work/instance/dist/public"),
    port: Number(process.env.PORT),
    hostname: "127.0.0.1",
    database: "vigie_e2e",
  },
);
