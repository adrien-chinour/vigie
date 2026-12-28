import type { ReactNode } from "react";
import { useState } from "react";
import { CheckIcon, CopyIcon, SmartphoneIcon, Trash2Icon } from "lucide-react";
import { encode } from "uqr";
import type { Widget, WidgetPanel, WidgetSpec } from "../widget.ts";
import { PANELS } from "../widget.ts";
import { useVigie } from "./context.ts";
import type { Shares } from "./share.ts";
import { Button } from "./ui/button.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.tsx";

async function call<T>(method: string, path = "", body?: WidgetSpec): Promise<T> {
  const res = await fetch(`/api/widgets${path}`, {
    method,
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const answer = (res.status === 204 ? undefined : await res.json().catch(() => ({}))) as T;
  if (!res.ok) throw new Error((answer as { error?: string }).error || `HTTP ${res.status}`);
  return answer;
}

/** Gives figures of the dashboard to Claude, which makes a widget of them. */
export function WidgetButton({ shares, title }: { shares: Shares; title: string }) {
  const { messages, scope } = useVigie();
  // What is on screen when it opens: a dashboard goes on refreshing behind.
  const [panels, setPanels] = useState<WidgetPanel[]>();
  return (
    <Dialog open={!!panels} onOpenChange={(open) => setPanels(open ? shares.panels(scope) : undefined)}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={messages.widget}
          title={messages.widget}
          className="size-9 shrink-0 rounded-full hover:bg-foreground/6"
        >
          <SmartphoneIcon />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[min(92dvh,calc(100dvh-2*max(var(--safe-top),var(--safe-bottom))))] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-xl sm:p-6">
        {panels && <Maker panels={panels} title={title} />}
      </DialogContent>
    </Dialog>
  );
}

function Maker({ panels, title }: { panels: WidgetPanel[]; title: string }) {
  const { messages, view, format } = useVigie();
  // A list of rows is often about people: it goes in only when asked for.
  const [chosen, setChosen] = useState(
    () =>
      new Set(
        panels
          .filter((p) => p.kind !== "rows")
          .slice(0, 4)
          .map((p) => panels.indexOf(p)),
      ),
  );
  const [made, setMade] = useState<Widget>();
  const [mine, setMine] = useState<Widget[]>();
  const [asked, setAsked] = useState(false);
  const [error, setError] = useState("");
  const attempt = (work: Promise<void>): void => {
    setError("");
    work.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  if (!asked) {
    setAsked(true);
    attempt(call<Widget[]>("GET").then(setMine));
  }
  const make = async (): Promise<void> => {
    const widget = await call<Widget>("POST", "", {
      title,
      project: view.project,
      period: view.period,
      path: location.pathname + location.search,
      panels: panels.filter((_, i) => chosen.has(i)),
    });
    setMine((all) => [widget, ...(all ?? [])]);
    setMade(widget);
  };
  const remove = async ({ id }: Widget): Promise<void> => {
    await call("DELETE", `/${id}`);
    setMine((all) => all?.filter((w) => w.id !== id));
    setMade(undefined);
  };
  const failed = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );
  if (made)
    return (
      <Made widget={made} onBack={() => setMade(undefined)} onRemove={() => attempt(remove(made))}>
        {failed}
      </Made>
    );
  const others = (mine ?? []).filter((w) => w.project === view.project);
  return (
    <>
      <DialogHeader className="pr-8">
        <DialogTitle className="text-lg">{messages.widget}</DialogTitle>
        <DialogDescription>{panels.length ? messages.widgetIntro : messages.widgetNone}</DialogDescription>
      </DialogHeader>
      {panels.length > 0 && (
        <>
          <div className="-mx-2 grid">
            {panels.map((panel, i) => (
              <label
                key={i}
                className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-foreground/6"
              >
                <Checkbox
                  checked={chosen.has(i)}
                  disabled={!chosen.has(i) && chosen.size >= PANELS}
                  onCheckedChange={(on) =>
                    setChosen((before) => new Set(on ? [...before, i] : [...before].filter((x) => x !== i)))
                  }
                />
                <span className="min-w-0 truncate">{panel.title}</span>
              </label>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{messages.widgetPublic}</p>
          <Button className="h-10" disabled={!chosen.size} onClick={() => attempt(make())}>
            {messages.widgetMake}
          </Button>
        </>
      )}
      {failed}
      {others.length > 0 && (
        <section className="grid gap-1 border-t pt-4">
          <h3 className="font-semibold">{messages.widgetMine}</h3>
          {others.map((widget) => (
            <div key={widget.id} className="flex min-h-10 items-center gap-2">
              <span className="min-w-0 truncate">{widget.title}</span>
              <span className="nums mr-auto shrink-0 text-muted-foreground">
                {messages.shortPeriods[widget.period]}, {format.moment(widget.at)}
              </span>
              <Button variant="outline" size="sm" onClick={() => setMade(widget)}>
                {messages.widgetShow}
              </Button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function Made({
  widget: { title, url, prompt },
  onBack,
  onRemove,
  children,
}: {
  widget: Widget;
  onBack: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { messages } = useVigie();
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard
      .writeText(prompt)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };
  return (
    <>
      <DialogHeader className="pr-8">
        <DialogTitle className="text-lg">{title}</DialogTitle>
        <DialogDescription>{messages.widgetPublic}</DialogDescription>
      </DialogHeader>
      {!url.startsWith("https:") && (
        <p role="alert" className="text-sm text-destructive">
          {messages.widgetLocal}
        </p>
      )}
      <div className="grid justify-items-center gap-3">
        <QrCode text={url} />
        <a href={url} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
          {messages.widgetScan}
        </a>
      </div>
      <div className="flex items-center gap-2">
        <h3 className="mr-auto font-semibold">{messages.widgetPrompt}</h3>
        <Button variant="outline" size="sm" onClick={copy}>
          {copied ? <CheckIcon /> : <CopyIcon />} {copied ? messages.copied : messages.copy}
        </Button>
      </div>
      <pre
        tabIndex={0}
        className="max-h-48 overflow-y-auto rounded-lg bg-muted p-4 font-sans text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
      >
        {prompt}
      </pre>
      {children}
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          {messages.back}
        </Button>
        <Button variant="ghost" className="text-destructive" onClick={onRemove}>
          <Trash2Icon /> {messages.remove}
        </Button>
      </div>
    </>
  );
}

/** Dark on light whatever the theme: many cameras read nothing else. */
function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 3 });
  const path = data.flatMap((line, y) => line.flatMap((on, x) => (on ? `M${x} ${y}h1v1h-1z` : []))).join("");
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className="size-52 rounded-xl border bg-white"
      role="img"
      aria-label={text}
    >
      <path d={path} fill="#0c2230" shapeRendering="crispEdges" />
    </svg>
  );
}
