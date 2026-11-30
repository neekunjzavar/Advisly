"use client";
// Everything that moves. anime.js drives the timing. Sheets settle onto the page when it opens and figures count
// up; entrances move and never fade, so a tab that was in the background when the page loaded still shows every
// element.
import { animate, stagger, type JSAnimation } from "animejs";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

const isBrowser = typeof window !== "undefined";
const useIsoLayoutEffect = isBrowser ? useLayoutEffect : useEffect;

export const reducedMotion = () => isBrowser && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Entrances play only just after a page opens. A card that appears later (a reload, a new row) does not jump.
let openedAt = 0;
export function markNavigation() {
  openedAt = typeof performance === "undefined" ? 0 : performance.now();
}
const freshPage = () => performance.now() - openedAt < 4000;

// --- Entrance and tilt -------------------------------------------------------------------------------

/**
 * Settles an element onto the page when its page opens: it moves up a few pixels, never fades and never tilts,
 * so content is visible even if the animation never runs. `tilt` is accepted from older callers and ignored.
 */
export function useLift<T extends HTMLElement>({ enter = true }: { tilt?: number; enter?: boolean } = {}) {
  const ref = useRef<T>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enter || reducedMotion() || !freshPage()) return;
    const box = el.getBoundingClientRect();
    const st = { y: 12 };
    const apply = () => { el.style.transform = Math.abs(st.y) < 0.02 ? "" : `translateY(${st.y.toFixed(2)}px)`; };
    apply();
    const run = animate(st, {
      y: 0, duration: 700, ease: "outExpo", onUpdate: apply,
      delay: Math.min(360, Math.max(0, box.top) * 0.3 + Math.max(0, box.left) * 0.08),
    });
    return () => { run.pause(); el.style.transform = ""; };
  }, [enter]);
  return ref;
}

/** A headline number that counts up to its value. Anything that is not a plain number is shown as it is. */
export function CountUp({ value }: { value: string | number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const before = useRef<number | null>(null);
  const text = String(value);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = text;
    const m = text.match(/^([^\d]*)([\d,]*\d(?:\.\d+)?)([^\d]*)$/);
    if (!m) {
      before.current = null;
      return;
    }
    const target = Number(m[2].replace(/,/g, ""));
    const from = before.current ?? (freshPage() ? 0 : target);
    before.current = target;
    if (reducedMotion() || from === target || !Number.isFinite(target)) return;
    const decimals = (m[2].split(".")[1] ?? "").length;
    const grouped = m[2].includes(",");
    const show = (n: number) => grouped
      ? n.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : n.toFixed(decimals);
    const st = { n: from };
    const run = animate(st, {
      n: target, duration: 1200, ease: "outExpo",
      onUpdate: () => { el.textContent = m[1] + show(st.n) + m[3]; },
      onComplete: () => { el.textContent = text; },
    });
    return () => { run.pause(); };
  }, [text]);
  return <span ref={ref}>{text}</span>;
}

/** Children marked `data-rise` slide up one after another when the block first appears. */
export function Cascade({ children, className, step = 90 }: { children: ReactNode; className?: string; step?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    const items = ref.current?.querySelectorAll<HTMLElement>("[data-rise]");
    if (!items?.length || reducedMotion()) return;
    const run = animate(items, { translateY: [26, 0], duration: 1000, delay: stagger(step), ease: "outExpo" });
    return () => { run.revert(); };
  }, [step]);
  return <div ref={ref} className={className}>{children}</div>;
}

// --- Scenery -------------------------------------------------------------------------------------------

/**
 * What sits behind every signed-in page: the paper is ruled by the page itself (globals.css); this adds the
 * ledger's double red margin rule down the left of the working column. `globe` is kept for older callers.
 */
export function Backdrop({ globe: _globe = true }: { globe?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-y-0 left-[4px] w-[5px] border-x border-[var(--rule-soft)] lg:left-[278px]" />
    </div>
  );
}
