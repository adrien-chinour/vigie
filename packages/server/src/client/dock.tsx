import type { ReactNode, RefObject } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronsUpDownIcon, MonitorIcon, MoonIcon, SearchIcon, SunIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "cn";
import { Spark } from "./charts.tsx";
import { useScopedQuery, useVigie } from "./context.ts";
import type { Dashboard } from "./define.ts";
import { slices } from "./format.ts";
import { navigate } from "./location.ts";
import { read } from "./messages.ts";
import { Link } from "./parts.tsx";
import type { Registry } from "./registry.ts";
import { others, period, sql } from "./sql.ts";
import { applyTheme, readTheme, THEMES } from "./theme.ts";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./ui/command.tsx";

const HOUR = 3_600_000;
const ITEM =
  "relative flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm whitespace-nowrap outline-offset-0";

/**
 * The way around: one piece of glass floating over the page. Above the projects it holds them; inside one, that
 * project comes first and its dashboards follow. It unfolds itself to reach any other place.
 */
export function Dock({
  registry,
  dashboard,
  projects,
}: {
  registry: Registry;
  dashboard: Dashboard | undefined;
  projects: readonly string[];
}) {
  const { config, messages, view, link } = useVigie();
  const { project } = view;
  const day = useLastDay();
  const [open, setOpen] = useState(false);
  const glass = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const size = useSize(content);
  const list = registry.list(project);
  const home = registry.find("", "");

  const toggle = (next: boolean): void => {
    if (next) opener.current = document.activeElement as HTMLElement | null;
    // The keyboard goes back where it was.
    else opener.current?.focus();
    setOpen(next);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "Escape") setOpen(false);
    };
    const press = (e: PointerEvent): void => {
      if (!glass.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("keydown", key);
    addEventListener("pointerdown", press);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("pointerdown", press);
    };
  }, []);

  // On a narrow screen the dashboards scroll inside the dock: the current one comes into view.
  const current = view.session ? "sessions" : (list.find((e) => e.dashboard === dashboard)?.slug ?? "");
  useEffect(() => {
    const timer = setTimeout(
      () =>
        content.current
          ?.querySelector("[aria-current]")
          ?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }),
      250,
    );
    return () => clearTimeout(timer);
  }, [project, current]);

  const places = project
    ? list.map((e) => ({
        id: `${project}/${e.slug}`,
        to: link({ dashboard: e.slug }),
        on: e.slug === current,
        name: read(e.dashboard.title, messages),
        day: undefined,
      }))
    : [
        ...list
          .filter((e) => e.dashboard !== home)
          .map((e) => ({
            id: `/${e.slug}`,
            to: link({ project: "", dashboard: e.slug }),
            on: e.dashboard === dashboard,
            name: read(e.dashboard.title, messages),
            day: undefined,
          })),
        ...projects.map((name) => ({
          id: name,
          to: link({ project: name, dashboard: "" }),
          on: false,
          name,
          day: day(name),
        })),
      ];

  return (
    <nav
      aria-label={messages.dashboards}
      className="pointer-events-none fixed right-(--safe-right) bottom-[max(0.75rem,calc(var(--safe-bottom)+0.25rem))] left-(--safe-left) z-40 flex justify-center sm:bottom-[max(1.25rem,calc(var(--safe-bottom)+0.25rem))]"
    >
      <motion.div
        ref={glass}
        className="glass pointer-events-auto flex items-end justify-center overflow-hidden"
        style={{ borderRadius: 28 }}
        initial={false}
        animate={size ?? {}}
      >
        <div
          ref={content}
          className="w-max max-w-[calc(100vw-1.5rem-var(--safe-left)-var(--safe-right))] shrink-0 p-1.5"
        >
          {open && (
            <motion.div
              initial={{ opacity: 0, filter: "blur(6px)" }}
              animate={{ opacity: 1, filter: "blur(0px)" }}
              className="w-[min(calc(100vw-2.25rem-var(--safe-left)-var(--safe-right)),40rem)] pb-1.5"
            >
              <Finder registry={registry} projects={projects} day={day} close={() => toggle(false)} />
            </motion.div>
          )}
          <div className="flex items-center">
            <Link
              to={link({ project: "" })}
              className={cn(ITEM, "px-2")}
              aria-label={messages.home}
              title={messages.home}
              current={!project && dashboard === home}
            >
              {!project && dashboard === home && <Lens />}
              <img src="/favicon.svg" alt="" className="relative size-7" />
              {!project && <span className="relative pr-2 font-semibold max-sm:hidden">{config.title}</span>}
            </Link>
            <AnimatePresence mode="popLayout" initial={false}>
              {project && (
                // The name chosen among the projects glides here: it is the same element for the eye.
                <motion.div
                  key={project}
                  layout="position"
                  layoutId={`project ${project}`}
                  className="shrink-0"
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggle(!open)}
                    className={cn(ITEM, "font-semibold hover:bg-foreground/6")}
                  >
                    {project}
                    <Spark values={day(project)} className="max-sm:hidden" />
                    <ChevronsUpDownIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="flex -my-1.5 min-w-0 flex-1 items-center overflow-x-auto py-1.5 [scrollbar-width:none]">
              <AnimatePresence mode="popLayout" initial={false}>
                {places.map((p, i) => (
                  <motion.div
                    key={p.id}
                    layout="position"
                    {...(p.day ? { layoutId: `project ${p.name}` } : {})}
                    initial={{ opacity: 0, scale: 0.85, filter: "blur(4px)" }}
                    animate={{
                      opacity: 1,
                      scale: 1,
                      filter: "blur(0px)",
                      transition: { type: "spring", bounce: 0.2, duration: 0.45, delay: i * 0.03 },
                    }}
                    exit={{ opacity: 0, scale: 0.85, filter: "blur(4px)", transition: { duration: 0.12 } }}
                    className="shrink-0"
                  >
                    <Link
                      to={p.to}
                      current={p.on}
                      className={cn(
                        ITEM,
                        "transition-colors",
                        p.on ? "text-foreground" : "text-foreground/75 hover:text-foreground",
                      )}
                    >
                      {p.on && <Lens />}
                      <span className="relative">{p.name}</span>
                      {p.day && <Spark values={p.day} />}
                    </Link>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
            <div className="flex shrink-0 items-center">
              <Round
                label={messages.search}
                title={`${messages.search} (Ctrl K)`}
                onClick={() => toggle(!open)}
              >
                <SearchIcon />
              </Round>
              <Appearance />
            </div>
          </div>
        </div>
      </motion.div>
    </nav>
  );
}

/** Marks the place one is at, and slides to the next. */
const Lens = () => <motion.span layoutId="lens" className="lens absolute inset-0 rounded-full" aria-hidden />;

function Round({
  label,
  title,
  onClick,
  children,
}: {
  label: string;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className="grid size-10 place-items-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/6 hover:text-foreground [&_svg]:size-4.5"
    >
      {children}
    </button>
  );
}

/** Size of an element, followed as it changes: its frame is animated to it. */
function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } | undefined {
  const [size, setSize] = useState<{ width: number; height: number }>();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = (): void => setSize({ width: element.offsetWidth, height: element.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Sessions of each hour of the last day, by project. */
function useLastDay(): (project: string) => number[] {
  const { scope } = useVigie();
  const day = { ...scope, since: scope.until - 24 * HOUR, step: 3600 };
  const { rows } = useScopedQuery(
    sql<{ project: string; t: number; sessions: number }>`
      SELECT project, toUnixTimestamp(toStartOfHour(received_at)) * 1000 AS t, uniq(session) AS sessions
      FROM signals WHERE env = 'prod' AND ${period} AND ${others} GROUP BY project, t`,
    day,
  );
  const times = slices(day.since, day.until, day.step);
  return (project) => times.map((t) => rows?.find((r) => r.project === project && r.t === t)?.sessions ?? 0);
}

/** Every dashboard of every project, found by typing. */
function Finder({
  registry,
  projects,
  day,
  close,
}: {
  registry: Registry;
  projects: readonly string[];
  day: (project: string) => number[];
  close: () => void;
}) {
  const { messages, link, view } = useVigie();
  return (
    <Command
      label={messages.search}
      className="bg-transparent p-0"
      // Opens on the place one is at.
      defaultValue={`${view.project} ${read(registry.find(view.project, view.slug)?.title ?? "", messages)}`}
    >
      <CommandList className="max-h-[min(60dvh,26rem)] sm:[&_[cmdk-list-sizer]]:grid sm:[&_[cmdk-list-sizer]]:grid-cols-2">
        <CommandEmpty className="col-span-full">{messages.noResult}</CommandEmpty>
        {[...projects, ""].map((project) => (
          <CommandGroup
            key={project}
            className="p-2"
            heading={
              <span className="flex items-center justify-between text-sm font-semibold text-foreground">
                {project || messages.projects}
                {project && (
                  <span title={messages.now24}>
                    <Spark values={day(project)} />
                  </span>
                )}
              </span>
            }
          >
            {registry.list(project).map((e) => {
              const title = read(e.dashboard.title, messages);
              return (
                <CommandItem
                  key={e.slug}
                  value={`${project} ${title}`}
                  className="h-9 rounded-full px-3 data-[selected=true]:bg-foreground/8"
                  onSelect={() => {
                    close();
                    // The variables of the current dashboard would not mean anything elsewhere.
                    navigate(link({ project, dashboard: e.slug, vars: {} }));
                  }}
                >
                  {title}
                  {project === view.project && e.slug === view.slug && <span className="sr-only">✓</span>}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandInput autoFocus placeholder={messages.search} />
    </Command>
  );
}

const ICONS = { system: MonitorIcon, light: SunIcon, dark: MoonIcon };

/** System, light, dark, and round again. */
function Appearance() {
  const { messages } = useVigie();
  const [theme, setTheme] = useState(readTheme);
  const Icon = ICONS[theme];
  const label = `${messages.theme} : ${messages.themes[theme]}`;
  return (
    <Round
      label={label}
      title={label}
      onClick={() => {
        const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
        setTheme(next);
        applyTheme(next);
      }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={theme}
          initial={{ opacity: 0, rotate: -70, scale: 0.6 }}
          animate={{ opacity: 1, rotate: 0, scale: 1 }}
          exit={{ opacity: 0, rotate: 70, scale: 0.6 }}
        >
          <Icon />
        </motion.span>
      </AnimatePresence>
    </Round>
  );
}
