"use client";
import { CalendarDays, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { inputClass } from "@/components/ui";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "1995-10-05" → "5 October 1995". */
export function readableDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : "";
}

type View = "year" | "month" | "day";

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

type PickerProps = { id: string; value: string; onChange: (iso: string) => void; onBlur?: () => void; invalid?: boolean; describedBy?: string };

/** A date of birth for an adult: years from 18 to 100 years ago. */
export function DobPicker(props: PickerProps) {
  const thisYear = new Date().getFullYear();
  return <DatePicker {...props} fromYear={thisYear - 100} toYear={thisYear - 18} placeholder="Choose your date of birth" />;
}

/**
 * A date picked in three taps: the year, then the month, then the day. Opening it again starts on the chosen month;
 * the header steps back to the month or the year. Days after today can be shut off with noFuture. The value is an
 * ISO date (YYYY-MM-DD).
 */
export function DatePicker({ id, value, onChange, onBlur, invalid, describedBy, fromYear, toYear, placeholder, noFuture, todayButton }: PickerProps & {
  fromYear: number; toYear: number; placeholder: string; noFuture?: boolean; todayButton?: boolean;
}) {
  const years = Array.from({ length: toYear - fromYear + 1 }, (_, i) => toYear - i);
  const today = todayIso();
  const [ty, tm] = today.split("-").map(Number);
  const [vy, vm, vd] = value ? value.split("-").map(Number) : [0, 0, 0];
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("year");
  const [year, setYear] = useState(0);
  const [month, setMonth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const show = () => {
    if (vy) {
      setYear(vy);
      setMonth(vm);
      setView("day");
    } else setView("year");
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    onBlur?.();
    if (refocus) trigger.current?.focus();
  };

  // Each view starts with the chosen (or first) item focused and in sight.
  useEffect(() => {
    if (!open) return;
    const el = grid.current?.querySelector<HTMLButtonElement>("[data-current]") ?? grid.current?.querySelector<HTMLButtonElement>("button");
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
  }, [open, view]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const pickDay = (d: number) => {
    onChange(`${year}-${pad(month)}-${pad(d)}`);
    close();
  };

  const cell = (selected: boolean) => cn(
    "rounded-md py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brand)]",
    selected ? "bg-[var(--brand)] text-[var(--brand-ink)]" : "text-ink hover:bg-surface-2",
  );

  const daysIn = new Date(year, month, 0).getDate();
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7; // Monday first

  return (
    <div ref={box} className="relative" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(); } }}>
      <button ref={trigger} id={id} type="button" onClick={() => (open ? close() : show())}
        aria-haspopup="dialog" aria-expanded={open} aria-invalid={invalid} aria-describedby={describedBy}
        className={cn(inputClass, "flex items-center justify-between gap-2 text-left", invalid && "border-[var(--critical-ink)]")}>
        <span className={value ? "text-ink" : "text-ink-3"}>{value ? readableDate(value) : placeholder}</span>
        <CalendarDays className="size-4 shrink-0 text-ink-3" aria-hidden />
      </button>
      {open && (
        <div role="dialog" aria-label={placeholder}
          className="absolute left-0 z-30 mt-1.5 w-[19rem] max-w-[calc(100vw-2rem)] rounded-lg border border-line-strong bg-surface p-3 shadow-lg">
          <div className="mb-2 flex items-center gap-1 text-sm">
            <button type="button" onClick={() => setView("year")}
              className={cn("rounded px-1.5 py-1 font-semibold hover:bg-surface-2", view === "year" ? "text-ink" : "text-brand")}>
              {view === "year" ? "Choose the year" : year}
            </button>
            {view !== "year" && (
              <>
                <ChevronRight className="size-3.5 text-ink-3" aria-hidden />
                <button type="button" onClick={() => setView("month")}
                  className={cn("rounded px-1.5 py-1 font-semibold hover:bg-surface-2", view === "month" ? "text-ink" : "text-brand")}>
                  {view === "month" ? "Choose the month" : MONTHS[month - 1]}
                </button>
              </>
            )}
            {view === "day" && <><ChevronRight className="size-3.5 text-ink-3" aria-hidden /><span className="px-1.5 font-semibold">Day</span></>}
            {todayButton && (
              <button type="button" onClick={() => { onChange(today); close(); }}
                className="ml-auto rounded px-1.5 py-1 font-semibold text-brand hover:bg-surface-2">Today</button>
            )}
            <button type="button" onClick={() => close()} aria-label="Close" className={cn(!todayButton && "ml-auto", "rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink")}>
              <X className="size-4" aria-hidden />
            </button>
          </div>

          <div ref={grid}>
            {view === "year" && (
              <div className="grid max-h-60 grid-cols-4 gap-1 overflow-y-auto pr-1">
                {years.map((y) => (
                  <button key={y} type="button" data-current={y === (year || vy) ? "" : undefined} className={cell(y === vy)}
                    onClick={() => { setYear(y); setView("month"); }}>{y}</button>
                ))}
              </div>
            )}
            {view === "month" && (
              <div className="grid grid-cols-3 gap-1">
                {MONTHS.map((name, i) => (
                  <button key={name} type="button" aria-label={`${name} ${year}`} data-current={i + 1 === (month || vm) ? "" : undefined}
                    disabled={noFuture && (year > ty || (year === ty && i + 1 > tm))}
                    className={cn(cell(year === vy && i + 1 === vm), "disabled:cursor-not-allowed disabled:opacity-30")}
                    onClick={() => { setMonth(i + 1); setView("day"); }}>{name.slice(0, 3)}</button>
                ))}
              </div>
            )}
            {view === "day" && (
              <div className="grid grid-cols-7 gap-0.5 text-center">
                {WEEKDAYS.map((w) => <span key={w} className="py-1 text-xs font-medium text-ink-3" aria-hidden>{w}</span>)}
                {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
                {Array.from({ length: daysIn }, (_, i) => i + 1).map((d) => {
                  const selected = year === vy && month === vm && d === vd;
                  return (
                    <button key={d} type="button" aria-label={`${d} ${MONTHS[month - 1]} ${year}`} aria-pressed={selected}
                      disabled={noFuture && `${year}-${pad(month)}-${pad(d)}` > today}
                      data-current={selected ? "" : undefined} className={cn(cell(selected), "disabled:cursor-not-allowed disabled:opacity-30")}
                      onClick={() => pickDay(d)}>{d}</button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
