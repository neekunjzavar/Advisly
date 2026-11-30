"use client";
import { cn } from "@/lib/utils";

/**
 * The Advisly mark: a bookcloth label plate, stitched along one edge, carrying the initial in the display face.
 * `inverted` is for the cloth binding and cover, where the plate is paper instead.
 */
export function LogoMark({ className, inverted }: { className?: string; inverted?: boolean }) {
  const plate = inverted ? "#fef6e2" : "var(--cloth)";
  const ink = inverted ? "#921b14" : "#fef6e2";
  const thread = inverted ? "#c52c2a" : "var(--thread)";
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8 shrink-0", className)} aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="3" fill={plate} />
      <path d="M5.5 4.5v23" stroke={thread} strokeWidth="1.4" strokeDasharray="2.2 1.8" strokeLinecap="round" />
      <text x="18.5" y="23.5" textAnchor="middle" fontFamily="Rozha One, Georgia, serif" fontSize="21" fill={ink}>A</text>
    </svg>
  );
}

export function Logo({ sub, inverted, className }: { sub?: string; inverted?: boolean; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark inverted={inverted} />
      <span className="min-w-0 leading-tight">
        <span className="block font-display text-[19px] leading-none tracking-[0.005em]">Advisly</span>
        {sub && <span className={cn("mt-1 block truncate text-xs", inverted ? "text-[#fbeee0]/80" : "text-ink-3")}>{sub}</span>}
      </span>
    </span>
  );
}
