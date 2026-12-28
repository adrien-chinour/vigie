import { cn } from "cn";
import type { Kind } from "@adrien-chinour/vigie/protocol";
import { useVigie } from "./context.ts";
import { Data, Link } from "./parts.tsx";
import type { SignalRow } from "../questions.ts";

export { signalColumns } from "../questions.ts";
export type { SignalRow } from "../questions.ts";

export const KIND_COLORS: Record<Kind, string> = {
  event: "bg-event",
  error: "bg-destructive",
  log: "bg-log",
  metric: "bg-metric",
  span: "bg-span",
};
/** Silences longer than this are said: the visitor was away. */
const PAUSE = 5 * 60_000;

/** `start`: times are counted from it, and silences said. Without it, each line gives its date and its session. */
export function SignalList({ rows, start }: { rows: readonly SignalRow[]; start?: number }) {
  const { messages, format } = useVigie();
  return (
    <ol>
      {rows.map((s, i) => {
        const gap = start !== undefined && i ? s.t - rows[i - 1]!.t : 0;
        return (
          <li key={i}>
            {gap > PAUSE && (
              <p className="my-1 ml-24 rounded-md bg-muted px-4 py-1.5 text-xs text-muted-foreground">
                {messages.silence(format.duration(gap))}
              </p>
            )}
            <Line signal={s} start={start} />
          </li>
        );
      })}
    </ol>
  );
}

function Line({ signal: s, start }: { signal: SignalRow; start: number | undefined }) {
  const { messages, format, link } = useVigie();
  const bad = s.kind === "error" || s.level === "error";
  const date = start === undefined ? format.moment(s.t) : `+${format.duration(s.t - start)}`;
  return (
    <div className="grid grid-cols-[4.5rem_0.5rem_minmax(0,1fr)] gap-x-3 text-sm sm:grid-cols-[6rem_0.5rem_minmax(0,1fr)]">
      <time
        className="nums py-2 text-right text-xs leading-5 text-muted-foreground"
        title={format.clock(s.t)}
        dateTime={new Date(s.t).toISOString()}
      >
        {start === undefined && s.session ? (
          <Link to={link({ session: s.session })} className="text-primary hover:underline">
            {date}
          </Link>
        ) : (
          date
        )}
      </time>
      {/* The thread of time runs through the dots. */}
      <span className="relative flex justify-center before:absolute before:inset-y-0 before:w-px before:bg-border">
        <span
          className={cn("relative mt-3.25 size-2 rounded-full ring-2 ring-card", KIND_COLORS[s.kind])}
          title={messages.kinds[s.kind]}
        />
      </span>
      <div className={cn("min-w-0 rounded-md px-2 py-2 leading-5", bad && "bg-destructive/8")}>
        <span className="sr-only">{messages.kinds[s.kind]}</span>
        <div className="flex flex-wrap items-baseline gap-x-3">
          {s.level && (
            <span
              className={cn(
                "font-mono text-xs text-muted-foreground",
                s.level === "warn" && "text-warn",
                s.level === "error" && "text-destructive",
              )}
            >
              {s.level}
            </span>
          )}
          <span className={cn("font-medium break-words", bad && "text-destructive")}>{s.name}</span>
          {s.value !== null && (
            <span className="nums">
              {s.kind === "span" ? format.duration(s.value) : format.count(s.value)}
            </span>
          )}
          {s.message && <span className="min-w-0 break-words">{s.message}</span>}
          {s.source === "server" && <span className="text-xs text-muted-foreground">{messages.server}</span>}
          <Data json={s.data} />
        </div>
        {s.stack && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-muted-foreground">{messages.stack}</summary>
            <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{s.stack}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
