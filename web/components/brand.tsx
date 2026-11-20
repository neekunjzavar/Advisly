"use client";
import { useId } from "react";
import { useNeedle } from "@/components/motion";
import { cn } from "@/lib/utils";

/** The Advisly mark: a compass in a rounded tile. The needle swings and settles on north. */
export function LogoMark({ className, inverted }: { className?: string; inverted?: boolean }) {
  const id = useId();
  const { ref, swing } = useNeedle();
  const ink = inverted ? "#0b3944" : "var(--brand-ink)";
  return (
    <svg viewBox="0 0 32 32" className={cn("logo-mark size-8 shrink-0", className)} aria-hidden onPointerEnter={() => swing(-90)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={inverted ? "#ffffff" : "var(--brand)"} />
          <stop offset="1" stopColor={inverted ? "#c9f3f8" : "var(--accent)"} />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <circle cx="16" cy="16" r="9.5" fill="none" stroke={ink} strokeOpacity="0.35" strokeWidth="1.5" />
      <g ref={ref} style={{ transformOrigin: "16px 16px" }}>
        <path d="M16 6.5 19.2 16H12.8Z" fill={ink} />
        <path d="M16 25.5 12.8 16h6.4Z" fill={ink} fillOpacity="0.45" />
      </g>
      <circle cx="16" cy="16" r="1.6" fill={inverted ? "#ffffff" : "var(--brand-ink)"} />
    </svg>
  );
}

export function Logo({ sub, inverted, className }: { sub?: string; inverted?: boolean; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark inverted={inverted} />
      <span className="min-w-0 leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight">Advisly</span>
        {sub && <span className={cn("block truncate text-xs", inverted ? "text-white/70" : "text-ink-3")}>{sub}</span>}
      </span>
    </span>
  );
}
