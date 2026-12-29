import { useState } from "react";
import { cn } from "cn";
import type { Kind } from "@adrien-chinour/vigie/protocol";
import { useRows, useVigie } from "./context.ts";
import { Link, Rows } from "./parts.tsx";
import type { SignalRow } from "./signals.tsx";
import { KIND_COLORS, signalColumns, SignalList } from "./signals.tsx";
import { sql } from "./sql.ts";
import { Frame, Stats } from "./panels.tsx";
import { Button } from "./ui/button.tsx";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group.tsx";

const LIMIT = 5000;

/** Everything a session produced, in order, the server's side included. */
export function Session() {
  const { view, messages, format, link } = useVigie();
  const signals = useRows(sql<SignalRow>`
    SELECT ${signalColumns}
    FROM signals
    WHERE project = ${view.project} AND env = ${view.env} AND session = ${view.session}
    ORDER BY time, received_at, seq
    LIMIT ${LIMIT}`);
  const [hidden, setHidden] = useState<Kind[]>([]);
  const kinds = Object.keys(KIND_COLORS) as Kind[];
  return (
    <div className="grid gap-4">
      <Link
        to={link({ dashboard: "sessions" })}
        className="justify-self-start text-sm text-primary hover:underline"
      >
        {messages.allSessions}
      </Link>
      <Rows result={signals} empty={messages.unknownSession}>
        {(rows) => {
          const start = rows[0]!.t;
          const errors = rows.filter((r) => r.kind === "error").length;
          return (
            <>
              <Stats>
                {(
                  [
                    [messages.start, format.moment(start), false],
                    [messages.duration, format.duration(rows.at(-1)!.t - start), false],
                    [messages.signals, format.count(rows.length), false],
                    [messages.errors, format.count(errors), errors > 0],
                    [messages.release, rows[0]!.release, false],
                  ] as const
                ).map(([title, value, bad]) => (
                  <Frame key={title} title={title} small>
                    <p
                      className={cn(
                        "nums truncate text-xl leading-9 font-semibold",
                        bad && "text-destructive",
                      )}
                    >
                      {value}
                    </p>
                  </Frame>
                ))}
              </Stats>
              <Frame
                title={<span className="font-mono text-sm font-normal">{view.session}</span>}
                actions={
                  <>
                    <OwnDevice />
                    <ToggleGroup
                      type="multiple"
                      variant="outline"
                      size="sm"
                      aria-label={messages.shownKinds}
                      className="flex-wrap max-sm:hidden"
                      value={kinds.filter((k) => !hidden.includes(k))}
                      onValueChange={(on) => setHidden(kinds.filter((k) => !on.includes(k)))}
                    >
                      {kinds
                        .filter((kind) => rows.some((r) => r.kind === kind))
                        .map((kind) => (
                          <ToggleGroupItem
                            key={kind}
                            value={kind}
                            className="font-normal data-[state=off]:opacity-50"
                          >
                            <span className={cn("size-2 rounded-full", KIND_COLORS[kind])} aria-hidden />
                            {messages.kinds[kind]}
                          </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                  </>
                }
              >
                <SignalList rows={rows.filter((r) => !hidden.includes(r.kind))} start={start} />
                {rows.length === LIMIT && (
                  <p className="text-sm text-muted-foreground">
                    {messages.firstSignals(format.count(LIMIT))}
                  </p>
                )}
              </Frame>
            </>
          );
        }}
      </Rows>
    </div>
  );
}

/** Marks the device of the session as one's own: it no longer counts in the use of the project. */
function OwnDevice() {
  const { view, messages } = useVigie();
  const { project, env, session } = view;
  const [found] =
    useRows(sql<{ device: string; own: boolean }>`
      SELECT device, toBool(device IN (SELECT device FROM own_devices WHERE project = ${project})) AS own
      FROM signals
      WHERE project = ${project} AND env = ${env} AND session = ${session} AND device != ''
      ORDER BY device LIMIT 1`).rows ?? [];
  /** Since the page was read. */
  const [marked, setMarked] = useState<boolean>();
  const [state, setState] = useState<"" | "sending" | "failed">("");
  if (!found) return null;
  const own = marked ?? found.own;
  const change = async (): Promise<void> => {
    setState("sending");
    const path = [project, found.device].map(encodeURIComponent).join("/");
    const done = await fetch(`/api/devices/${path}`, { method: own ? "DELETE" : "PUT" })
      .then((res) => res.ok)
      .catch(() => false);
    if (done) setMarked(!own);
    setState(done ? "" : "failed");
  };
  return (
    <>
      {state === "failed" && (
        <span role="alert" className="text-xs text-destructive">
          {messages.notMarked}
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        className="font-normal"
        disabled={state === "sending"}
        onClick={() => void change()}
      >
        {own ? messages.notMyDevice : messages.myDevice}
      </Button>
    </>
  );
}
