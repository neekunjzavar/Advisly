"use client";
import { useRef, useState, type ReactNode } from "react";
import { pct, rupeesShort, title } from "@/lib/utils";

/** Fixed colour per asset class: colour follows the class, never its rank. */
const CLASSES = ["equity", "debt", "alternatives", "cash"] as const;
const classColor: Record<string, string> = { equity: "var(--series-1)", debt: "var(--series-2)", alternatives: "var(--series-3)", cash: "var(--series-4)" };

function Tip({ x, children }: { x: number; children: ReactNode }) {
  return (
    <div role="tooltip" className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs shadow-sm" style={{ left: `${Math.min(84, Math.max(16, x))}%`, bottom: "100%", marginBottom: 6 }}>
      {children}
    </div>
  );
}

export function AllocationBar({ byClass, total }: { byClass: Record<string, number>; total: number }) {
  const [hover, setHover] = useState<string | null>(null);
  const shares = CLASSES.map((c) => ({ key: c, share: total ? ((byClass[c] ?? 0) / total) * 100 : 0 }));
  const hovered = shares.findIndex((s) => s.key === hover);
  const hoverCentre = hovered < 0 ? 0 : shares.slice(0, hovered).reduce((sum, s) => sum + s.share, 0) + shares[hovered].share / 2;
  return (
    <div>
      <div className="relative">
        <div className="grow-x flex h-5 gap-0.5 overflow-hidden rounded" role="img" aria-label={shares.map((s) => `${s.key} ${pct(s.share)}`).join(", ")}>
          {shares.map(({ key, share }) => share > 0 && (
            <div key={key} onMouseEnter={() => setHover(key)} onMouseLeave={() => setHover(null)} style={{ width: `${share}%`, background: classColor[key] }} />
          ))}
        </div>
        {hover && <Tip x={hoverCentre}>{title(hover)}: {rupeesShort(byClass[hover] ?? 0)} · {pct(shares[hovered].share)}</Tip>}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-[13px]">
        {shares.map(({ key, share }) => (
          <li key={key} className="flex items-center gap-2 whitespace-nowrap">
            <span className="size-2.5 rounded-sm" style={{ background: classColor[key] }} aria-hidden />
            <span className="text-ink-2">{title(key)}</span>
            <span className="tabular font-medium">{pct(share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface DriftRow {
  asset_class: string;
  weight: number;
  target: number;
  low: number;
  high: number;
  drift: number;
  breach: boolean;
}

/** Bullet chart: the band is the permitted range, the tick is target, the dot is where the client is. */
export function DriftBands({ rows }: { rows: DriftRow[] }) {
  const max = Math.min(100, Math.ceil(Math.max(...rows.flatMap((r) => [r.weight, r.high]), 10) / 10) * 10 + 5);
  const x = (v: number) => (v / max) * 100;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="space-y-3.5">
      {rows.map((r) => (
        <div key={r.asset_class} className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3 text-[13px]">
          <span className="text-ink-2">{title(r.asset_class)}</span>
          <div className="relative h-5" onMouseEnter={() => setHover(r.asset_class)} onMouseLeave={() => setHover(null)} role="img" aria-label={`${r.asset_class}: ${pct(r.weight)}, permitted ${r.low} to ${r.high}, target ${r.target}${r.breach ? ", outside band" : ""}`}>
            <div className="absolute top-2 h-1 w-full rounded bg-surface-2" />
            <div className="absolute top-1 h-3 rounded-sm" style={{ left: `${x(r.low)}%`, width: `${x(r.high - r.low)}%`, background: "var(--band)" }} />
            <div className="absolute top-0 h-5 w-0.5 bg-ink-2" style={{ left: `${x(r.target)}%` }} />
            <div className="absolute top-1 size-3 -translate-x-1/2 rounded-full border-2 border-surface" style={{ left: `${x(r.weight)}%`, background: classColor[r.asset_class] }} />
            {hover === r.asset_class && <Tip x={x(r.weight)}>{pct(r.weight)} now · target {r.target}% · permitted {r.low}–{r.high}%</Tip>}
          </div>
          <span className={`tabular text-right font-medium ${r.breach ? "text-[var(--critical-ink)]" : ""}`}>{pct(r.weight)}</span>
        </div>
      ))}
      <p className="pl-[7.25rem] text-xs text-ink-3">Shaded area is the permitted band. The vertical line is the target.</p>
    </div>
  );
}

export function Meter({ used, label }: { used: number; label: string }) {
  const value = Math.min(100, used);
  const color = value >= 100 ? "var(--critical)" : value >= 80 ? "var(--warning)" : "var(--series-1)";
  return (
    <div className="flex items-center gap-2">
      <div role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label} className="h-2 w-28 overflow-hidden rounded bg-surface-2">
        <div className="grow-x h-full rounded" style={{ width: `${value}%`, background: color }} />
      </div>
      <span className="tabular text-xs text-ink-2">{pct(used, 0)}</span>
    </div>
  );
}

export function PriceLine({ points }: { points: { ts: string; price: number }[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  if (points.length < 2) return null;
  const width = 640;
  const height = 180;
  const pad = { top: 8, bottom: 20, left: 4, right: 4 };
  const prices = points.map((p) => p.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const px = (i: number) => pad.left + (i / (points.length - 1)) * (width - pad.left - pad.right);
  const py = (v: number) => pad.top + (1 - (v - min) / (max - min || 1)) * (height - pad.top - pad.bottom);
  const path = points.map((p, i) => `${i ? "L" : "M"}${px(i).toFixed(1)},${py(p.price).toFixed(1)}`).join(" ");
  const active = index == null ? null : points[index];
  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full"
        role="img"
        aria-label={`Price moved from ${prices[0].toFixed(2)} to ${prices[prices.length - 1].toFixed(2)}`}
        onMouseLeave={() => setIndex(null)}
        onMouseMove={(e) => {
          const box = ref.current!.getBoundingClientRect();
          setIndex(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1)))));
        }}
      >
        <line x1={0} x2={width} y1={height - pad.bottom} y2={height - pad.bottom} stroke="var(--line)" />
        <path d={path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" />
        {index != null && <line x1={px(index)} x2={px(index)} y1={pad.top} y2={height - pad.bottom} stroke="var(--ink-3)" strokeDasharray="3 3" />}
        {index != null && <circle cx={px(index)} cy={py(points[index].price)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />}
      </svg>
      {active && <Tip x={(index! / (points.length - 1)) * 100}>{new Date(active.ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}: ₹{active.price.toFixed(2)}</Tip>}
    </div>
  );
}
