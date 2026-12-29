import { useState } from "react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "cn";
import { useRows, useVigie } from "./context.ts";
import type { Variable } from "./define.ts";
import type { Period } from "./location.ts";
import { navigate, PERIODS } from "./location.ts";
import { read } from "./messages.ts";
import { Button } from "./ui/button.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./ui/command.tsx";
import { Input } from "./ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";

const unique = (names: readonly string[]): string[] => [...new Set(names.filter(Boolean))];

/** Past this many options, one types to find. */
const SHORT = 8;
/** On the glass, a choice has no frame of its own. */
const BARE =
  "h-9 max-w-56 shrink-0 rounded-full border-transparent bg-transparent px-3 shadow-none hover:bg-foreground/6 dark:bg-transparent dark:hover:bg-foreground/6";
/** The library keeps "" for itself. */
const ALL = "\u0000all";

export function Choice({
  label,
  value,
  options,
  all,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  /** Name of the empty choice; none without it. */
  all?: string;
  onChange: (value: string) => void;
}) {
  const { messages } = useVigie();
  const [open, setOpen] = useState(false);
  // The current value stays listed even when the period no longer has it.
  const listed = unique([...(options.includes(value) ? [] : [value]), ...options]);
  if (listed.length <= SHORT)
    return (
      <Select value={value || ALL} onValueChange={(next) => onChange(next === ALL ? "" : next)}>
        <SelectTrigger aria-label={label} className={BARE}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {all !== undefined && <SelectItem value={ALL}>{all}</SelectItem>}
          {listed.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  const pick = (next: string): void => {
    setOpen(false);
    onChange(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          className={cn(BARE, "font-normal")}
        >
          <span className="truncate">{value || all}</span>
          <ChevronsUpDownIcon className="ml-auto text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="end">
        <Command>
          <CommandInput placeholder={label} />
          <CommandList>
            <CommandEmpty>{messages.noResult}</CommandEmpty>
            <CommandGroup>
              {[...(all === undefined ? [] : [""]), ...listed].map((o) => (
                <CommandItem key={o || ALL} value={o || all || ""} onSelect={() => pick(o)}>
                  <span className="truncate">{o || all}</span>
                  <CheckIcon className={cn("ml-auto", o !== value && "opacity-0")} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function PeriodChoice() {
  const { messages, view, link } = useVigie();
  const go = (p: string): void => {
    if (p) navigate(link({ period: p as Period }));
  };
  const periods = Object.keys(PERIODS) as Period[];
  return (
    <>
      <div role="group" aria-label={messages.period} className="flex max-md:hidden">
        {periods.map((p) => {
          const on = p === view.period;
          return (
            <button
              key={p}
              type="button"
              aria-pressed={on}
              title={messages.periods[p]}
              onClick={() => go(p)}
              className={cn(
                "nums relative h-9 rounded-full px-3 text-sm whitespace-nowrap transition-colors",
                on ? "font-semibold" : "text-foreground/75 hover:text-foreground",
              )}
            >
              {on && (
                <motion.span layoutId="period" className="lens absolute inset-0 rounded-full" aria-hidden />
              )}
              <span className="relative">{messages.shortPeriods[p]}</span>
            </button>
          );
        })}
      </div>
      <Select value={view.period} onValueChange={go}>
        <SelectTrigger aria-label={messages.period} className={cn(BARE, "md:hidden")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {periods.map((p) => (
            <SelectItem key={p} value={p}>
              {messages.periods[p]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

export const Check = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) => (
  <label className="flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full px-3 text-sm whitespace-nowrap hover:bg-foreground/6">
    <Checkbox checked={checked} onCheckedChange={(on) => onChange(on === true)} className="bg-card" />
    {label}
  </label>
);

/** What the viewer chooses for a variable of the dashboard. */
export function Control({ name, variable: v }: { name: string; variable: Variable }) {
  const { messages, view, link } = useVigie();
  const label = read(v.label, messages);
  const value = view.vars[name] ?? "";
  const set = (next: string | undefined): void => {
    const { [name]: _, ...others } = view.vars;
    navigate(link({ vars: next === undefined ? others : { ...others, [name]: next } }));
  };
  const query = v.kind === "select" && "parts" in v.options ? v.options : undefined;
  const found = useRows(query).rows;
  if (v.kind === "toggle")
    return <Check label={label} checked={name in view.vars} onChange={(on) => set(on ? "" : undefined)} />;
  if (v.kind === "text")
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const typed = new FormData(e.currentTarget).get("value");
          set(typeof typed === "string" && typed ? typed : undefined);
        }}
      >
        <Input
          key={value}
          name="value"
          type="search"
          aria-label={label}
          placeholder={label}
          defaultValue={value}
          className={cn(BARE, "w-44")}
        />
      </form>
    );
  return (
    <Choice
      label={label}
      value={value}
      all={v.all ? read(v.all, messages) : `${label} : ${messages.all}`}
      options={
        "parts" in v.options ? (found ?? []).map((r) => String(Object.values(r as object)[0])) : v.options
      }
      onChange={(next) => set(next || undefined)}
    />
  );
}
