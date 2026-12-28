import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { Component } from "react";
import { cn } from "cn";
import type { Result } from "./context.ts";
import { useVigie } from "./context.ts";
import { navigate } from "./location.ts";
import { Skeleton } from "./ui/skeleton.tsx";

/** A link of the dashboard: opened here on a plain click, and like any link otherwise. */
export function Link({
  to,
  className,
  children,
  current,
  ...rest
}: Omit<ComponentProps<"a">, "href" | "onClick"> & {
  to: string;
  current?: boolean;
}) {
  const open = (e: MouseEvent): void => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a
      href={to}
      onClick={open}
      className={cn("rounded-sm", className)}
      {...rest}
      aria-current={current ? "page" : undefined}
    >
      {children}
    </a>
  );
}

/** What stands before the rows, without any, or when the query failed. */
export function Rows<Row>({
  result: { rows, error },
  empty,
  small,
  children,
}: {
  result: Result<Row>;
  empty?: ReactNode;
  small?: boolean | undefined;
  children: (rows: Row[]) => ReactNode;
}) {
  const { messages } = useVigie();
  if (!rows && !error)
    return (
      <div role="status">
        <span className="sr-only">{messages.loading}</span>
        <Skeleton className={small ? "h-9 w-24" : "h-36 w-full"} />
      </div>
    );
  if (!rows)
    return (
      <div role="alert" className="text-sm">
        <p className="font-medium text-destructive">{messages.queryFailed}</p>
        <pre className="mt-2 rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{error}</pre>
      </div>
    );
  return (
    <>
      {error && <p className="mb-3 text-sm text-warn">{messages.stale}</p>}
      {rows.length ? (
        children(rows)
      ) : (
        <div className={cn("text-sm text-muted-foreground", !small && "py-10 text-center")}>
          {empty ?? messages.empty}
        </div>
      )}
    </>
  );
}

export function Figure({ label, value, alert }: { label: string; value: ReactNode; alert?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={cn("nums text-xl leading-7 font-semibold break-words", alert && "text-destructive")}>
        {value}
      </dd>
    </div>
  );
}

/** Data of a signal. Always text: it may come from anybody's browser. */
export function Data({ json }: { json: string }) {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(json) as Record<string, unknown>;
  } catch {
    // Shown as nothing.
  }
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs">
      {Object.entries(data).map(([key, value]) => (
        <span key={key} className="min-w-0 break-words">
          <span className="text-muted-foreground">{key}</span>{" "}
          {typeof value === "string" ? value : JSON.stringify(value)}
        </span>
      ))}
    </span>
  );
}

/** Keeps a component that throws from taking the page with it. */
export class Guard extends Component<{ message: string; children: ReactNode }, { error: string }> {
  override state = { error: "" };
  static getDerivedStateFromError(e: unknown): { error: string } {
    return { error: String(e) };
  }
  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="py-8 text-center text-sm">
        {this.props.message}
        <pre className="mt-2 font-mono text-xs whitespace-pre-wrap text-destructive">{this.state.error}</pre>
      </div>
    );
  }
}
