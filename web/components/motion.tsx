"use client";
// Everything that moves. anime.js drives the timing; the 3D is real projection (the globe) or CSS perspective
// (tilting tiles, the sign-in scene). Entrances move and never fade, so a tab that was in the background when
// the page loaded still shows every element.
import { animate, stagger, type JSAnimation } from "animejs";
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";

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
 * Lifts an element into place when its page opens and, with `tilt`, leans it towards the pointer in 3D.
 * One state object feeds one transform, so the entrance and the tilt never fight over the style.
 */
export function useLift<T extends HTMLElement>({ tilt = 0, enter = true }: { tilt?: number; enter?: boolean } = {}) {
  const ref = useRef<T>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion()) return;
    const st = { y: 0, rx: 0, ry: 0, s: 1 };
    const apply = () => {
      const rest = Math.abs(st.y) < 0.02 && Math.abs(st.rx) < 0.02 && Math.abs(st.ry) < 0.02 && Math.abs(st.s - 1) < 0.0005;
      el.style.transform = rest ? "" : `perspective(900px) translateY(${st.y.toFixed(2)}px) rotateX(${st.rx.toFixed(2)}deg) rotateY(${st.ry.toFixed(2)}deg) scale(${st.s.toFixed(4)})`;
    };
    const running: JSAnimation[] = [];
    if (enter && freshPage()) {
      const box = el.getBoundingClientRect();
      Object.assign(st, { y: 22, rx: 9, s: 0.97 });
      apply();
      running.push(animate(st, {
        y: 0, rx: 0, s: 1, duration: 950, ease: "outExpo", onUpdate: apply,
        delay: Math.min(520, Math.max(0, box.top) * 0.45 + Math.max(0, box.left) * 0.12),
      }));
    }
    if (!tilt || !window.matchMedia("(hover: hover)").matches) return () => running.forEach((a) => a.pause());

    let queued = 0;
    let last: PointerEvent | null = null;
    const lean = () => {
      queued = 0;
      if (!last) return;
      const r = el.getBoundingClientRect();
      const px = (last.clientX - r.left) / r.width - 0.5;
      const py = (last.clientY - r.top) / r.height - 0.5;
      el.style.setProperty("--gx", `${((px + 0.5) * 100).toFixed(1)}%`);
      el.style.setProperty("--gy", `${((py + 0.5) * 100).toFixed(1)}%`);
      running.push(animate(st, { rx: -py * tilt, ry: px * tilt, s: 1.015, duration: 260, ease: "outQuad", onUpdate: apply }));
    };
    const move = (e: PointerEvent) => {
      last = e;
      if (!queued) queued = requestAnimationFrame(lean);
    };
    const leave = () => {
      last = null;
      running.push(animate(st, { rx: 0, ry: 0, s: 1, duration: 900, ease: "outElastic(1, .55)", onUpdate: apply }));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(queued);
      running.forEach((a) => a.pause());
    };
  }, [tilt, enter]);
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

// --- The globe ----------------------------------------------------------------------------------------

type V3 = [number, number, number];
const RAD = Math.PI / 180;

// Land on a 10 degree grid: rows run from 90N to 90S, columns from 180W to 180E.
const LAND = [
  "............XXXX....................",
  "......XXXXX.XXXX.......XXXXXXXXXXX..",
  ".XXXXXXXXXXX.X..X.XXXXXXXXXXXXXXXXXX",
  ".XX.XXXXXXXXX....XXXXXXXXXXXXXXXXX..",
  ".....XXXXXXXX....XXXXXXXXXXXXXXXX...",
  ".....XXXXXX......XXXXXXXXXXXXXXXX...",
  "......XXXX......XXXXXXXXXXXXXXX.....",
  ".......XXXX.....XXXXXXXX.XXXX.X.....",
  ".........XXXX...XXXXXXX...XXXXX.....",
  "..........XXXXX...XXXX......XXXXX...",
  "..........XXXXX....XXXX.......XXX...",
  "..........XXXX.....XXXX......XXXXX..",
  "..........XXX......XX........XXXXX.X",
  "..........XX....................X.X.",
  "...........X........................",
  "...........XX.....XXXXXXXXXXXXXXXXX.",
  "XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
  "XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
];

const onLand = (lat: number, lon: number) => {
  const row = Math.min(17, Math.max(0, Math.floor((90 - lat) / 10)));
  const col = ((Math.floor((lon + 180) / 10) % 36) + 36) % 36;
  return LAND[row][col] === "X";
};

const point = (lat: number, lon: number): V3 => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)];

const DOTS: { v: V3; land: boolean }[] = [];
for (let lat = -84, ring = 0; lat <= 84; lat += 4, ring++) {
  const count = Math.max(6, Math.round(90 * Math.cos(lat * RAD)));
  for (let i = 0; i < count; i++) {
    const lon = -180 + ((i + (ring % 2 ? 0.5 : 0)) * 360) / count;
    const land = onLand(lat, lon);
    // The sea is drawn sparsely, so the continents carry the picture.
    if (land || (i + ring) % 3 === 0) DOTS.push({ v: point(lat, lon), land });
  }
}

// Mumbai and the markets it trades alongside.
const CITIES: [number, number][] = [[19, 73], [51, 0], [40.7, -74], [35.7, 139.7], [-33.9, 151.2], [1.3, 103.8], [-23.5, -46.6], [25.2, 55.3], [37.8, -122.4], [22.3, 114.2]];
const LINKS: [number, number][] = [[0, 1], [0, 5], [0, 7], [0, 9], [1, 2], [2, 8], [2, 6], [5, 3], [5, 4], [9, 3], [7, 1], [8, 3]];
const NODES = CITIES.map(([lat, lon]) => point(lat, lon));

const ARCS = LINKS.map(([a, b]) => {
  const p = NODES[a];
  const q = NODES[b];
  const angle = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  const lift = 0.1 + 0.3 * (angle / Math.PI);
  const sin = Math.sin(angle) || 1;
  return Array.from({ length: 49 }, (_, k): V3 => {
    const t = k / 48;
    const ka = Math.sin((1 - t) * angle) / sin;
    const kb = Math.sin(t * angle) / sin;
    const h = 1 + lift * Math.sin(Math.PI * t);
    return [(p[0] * ka + q[0] * kb) * h, (p[1] * ka + q[1] * kb) * h, (p[2] * ka + q[2] * kb) * h];
  });
});

const ORBITS = [
  { radius: 1.3, tilt: 62 * RAD, roll: 24 * RAD, speed: 1, phase: 0.2 },
  { radius: 1.5, tilt: 74 * RAD, roll: -38 * RAD, speed: -0.6, phase: 2.4 },
].map((o) => ({
  ...o,
  path: Array.from({ length: 121 }, (_, k) => orbitPoint(o.radius, o.tilt, o.roll, (k / 120) * Math.PI * 2)),
}));

function orbitPoint(radius: number, tilt: number, roll: number, a: number): V3 {
  const x = Math.cos(a) * radius;
  const z = Math.sin(a) * radius;
  const y1 = -z * Math.sin(tilt);
  const z1 = z * Math.cos(tilt);
  return [x * Math.cos(roll) - y1 * Math.sin(roll), x * Math.sin(roll) + y1 * Math.cos(roll), z1];
}

type Rgb = [number, number, number];
const rgba = (c: Rgb, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

function cssColour(name: string, fallback: Rgb): Rgb {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(raw)) return fallback;
  const n = parseInt(raw, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * A turning dotted globe with trade routes and two orbits, drawn in real perspective on a canvas.
 * "panel" is for dark artwork; "ambient" takes the theme's colours and sits behind a page.
 */
export function Globe({ variant = "panel", interactive, className, style }: {
  variant?: "panel" | "ambient"; interactive?: boolean; className?: string; style?: CSSProperties;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let colours = { dot: [150, 232, 242] as Rgb, arc: [176, 160, 255] as Rgb, node: [255, 255, 255] as Rgb, strength: 1 };
    const readTheme = () => {
      if (variant !== "ambient") return;
      const dark = getComputedStyle(document.documentElement).colorScheme.includes("dark");
      colours = { dot: cssColour("--brand", [86, 200, 216]), arc: cssColour("--accent", [164, 151, 255]), node: cssColour("--brand-strong", [125, 219, 232]), strength: dark ? 0.9 : 0.75 };
    };
    readTheme();

    let size = 0;
    let dpr = 1;
    const fit = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      size = Math.min(canvas.clientWidth, canvas.clientHeight);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
    };
    fit();

    // India faces the viewer when the page opens.
    const st = { spin: -78 * RAD - 0.5, flow: 0, pulse: 0, orbit: 0 };
    const view = { tilt: 0.34, yaw: 0 };
    const aim = { tilt: 0.34, yaw: 0 };

    const draw = () => {
      if (!size) return;
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const R = size * dpr * 0.31;
      const k = colours.strength;
      view.tilt += (aim.tilt - view.tilt) * 0.06;
      view.yaw += (aim.yaw - view.yaw) * 0.06;
      const cs = Math.cos(st.spin + view.yaw);
      const sn = Math.sin(st.spin + view.yaw);
      const cy2 = Math.cos(view.yaw);
      const sy2 = Math.sin(view.yaw);
      const ct = Math.cos(view.tilt);
      const stl = Math.sin(view.tilt);
      // spinning: turns with the earth. Otherwise only the camera's lean applies.
      const place = (v: V3, spinning: boolean): [number, number, number, number] => {
        const c = spinning ? cs : cy2;
        const s = spinning ? sn : sy2;
        const x = v[0] * c + v[2] * s;
        const z0 = -v[0] * s + v[2] * c;
        const y = v[1] * ct - z0 * stl;
        const z = v[1] * stl + z0 * ct;
        const p = 3.4 / (3.4 - z);
        return [cx + x * R * p, cy - y * R * p, z, x * x + y * y];
      };
      const hidden = (z: number, d2: number) => z < 0 && d2 < 1;

      ctx.clearRect(0, 0, w, h);

      // Atmosphere, then the body of the sphere lit from the upper left.
      const halo = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.75);
      halo.addColorStop(0, rgba(colours.dot, 0.2 * k));
      halo.addColorStop(0.45, rgba(colours.arc, 0.07 * k));
      halo.addColorStop(1, rgba(colours.arc, 0));
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
      const body = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.45, R * 0.05, cx, cy, R);
      body.addColorStop(0, rgba(colours.dot, 0.26 * k));
      body.addColorStop(0.55, rgba(colours.dot, 0.07 * k));
      body.addColorStop(1, rgba(colours.arc, 0.2 * k));
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = dpr;
      ctx.strokeStyle = rgba(colours.dot, 0.42 * k);
      ctx.stroke();

      const orbitHalf = (front: boolean) => {
        for (const o of ORBITS) {
          ctx.lineWidth = dpr * (front ? 1.1 : 0.8);
          ctx.strokeStyle = rgba(colours.dot, (front ? 0.34 : 0.14) * k);
          ctx.beginPath();
          let pen = false;
          for (const v of o.path) {
            const [x, y, z, d2] = place(v, false);
            if (z >= 0 !== front || hidden(z, d2)) {
              pen = false;
              continue;
            }
            if (pen) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
            pen = true;
          }
          ctx.stroke();
          const [x, y, z, d2] = place(orbitPoint(o.radius, o.tilt, o.roll, st.orbit * o.speed + o.phase), false);
          if (z >= 0 === front && !hidden(z, d2)) {
            const glow = ctx.createRadialGradient(x, y, 0, x, y, 9 * dpr);
            glow.addColorStop(0, rgba(colours.node, 0.95 * k));
            glow.addColorStop(0.25, rgba(colours.dot, 0.55 * k));
            glow.addColorStop(1, rgba(colours.dot, 0));
            ctx.fillStyle = glow;
            ctx.fillRect(x - 9 * dpr, y - 9 * dpr, 18 * dpr, 18 * dpr);
          }
        }
      };
      orbitHalf(false);

      for (const d of DOTS) {
        const [x, y, z] = place(d.v, true);
        const front = z > 0;
        const a = d.land ? (front ? 0.38 + 0.62 * z : 0.08) : (front ? 0.05 + 0.07 * z : 0.02);
        const r = (d.land ? 1.8 : 1) * dpr * (front ? 0.8 + 0.35 * z : 0.7) * (size / 420 > 1 ? 1.15 : 1);
        ctx.fillStyle = rgba(colours.dot, a * k);
        ctx.fillRect(x - r / 2, y - r / 2, r, r);
      }

      ARCS.forEach((arc, i) => {
        const head = ((st.flow + i * 0.37) % 1) * 1.35;
        let from = place(arc[0], true);
        for (let n = 1; n < arc.length; n++) {
          const to = place(arc[n], true);
          if (!hidden(from[2], from[3]) && !hidden(to[2], to[3])) {
            const behind = head - n / 48;
            const boost = behind > 0 && behind < 0.32 ? 1 - behind / 0.32 : 0;
            const depth = to[2] > 0 ? 1 : 0.35;
            ctx.strokeStyle = boost > 0.02 ? rgba(colours.node, (0.25 + 0.75 * boost) * depth * k) : rgba(colours.arc, 0.3 * depth * k);
            ctx.lineWidth = dpr * (0.9 + 1.3 * boost);
            ctx.beginPath();
            ctx.moveTo(from[0], from[1]);
            ctx.lineTo(to[0], to[1]);
            ctx.stroke();
          }
          from = to;
        }
      });

      NODES.forEach((v, i) => {
        const [x, y, z] = place(v, true);
        if (z <= 0.02) return;
        const beat = (st.pulse + i * 0.17) % 1;
        ctx.strokeStyle = rgba(colours.node, (1 - beat) * 0.6 * k);
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.arc(x, y, (2.5 + beat * (i === 0 ? 13 : 8)) * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = rgba(colours.node, 0.95 * k);
        ctx.beginPath();
        ctx.arc(x, y, (i === 0 ? 2.8 : 2) * dpr, 0, Math.PI * 2);
        ctx.fill();
      });

      orbitHalf(true);
    };

    const still = reducedMotion();
    const runs: JSAnimation[] = still ? [] : [
      animate(st, { spin: st.spin + Math.PI * 2, duration: 64000, ease: "linear", loop: true, onUpdate: draw }),
      animate(st, { flow: 1, duration: 5200, ease: "linear", loop: true }),
      animate(st, { pulse: 1, duration: 2600, ease: "linear", loop: true }),
      animate(st, { orbit: Math.PI * 2, duration: 21000, ease: "linear", loop: true }),
    ];
    draw();

    const resize = new ResizeObserver(() => { fit(); draw(); });
    resize.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => runs.forEach((r) => (entry.isIntersecting ? r.resume() : r.pause())));
    seen.observe(canvas);
    const themed = new MutationObserver(() => { readTheme(); draw(); });
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const schemeChanged = () => { readTheme(); draw(); };
    scheme.addEventListener("change", schemeChanged);
    const follow = (e: PointerEvent) => {
      aim.yaw = (e.clientX / window.innerWidth - 0.5) * 0.7;
      aim.tilt = 0.34 + (e.clientY / window.innerHeight - 0.5) * 0.4;
    };
    if (interactive && !still) window.addEventListener("pointermove", follow);

    return () => {
      runs.forEach((r) => r.pause());
      resize.disconnect();
      seen.disconnect();
      themed.disconnect();
      scheme.removeEventListener("change", schemeChanged);
      window.removeEventListener("pointermove", follow);
    };
  }, [variant, interactive]);
  return <canvas ref={ref} aria-hidden className={cn("pointer-events-none block", className)} style={style} />;
}

// --- Scenery -------------------------------------------------------------------------------------------

/** What sits behind every signed-in page: a fine grid, three slow drifting lights and the globe. */
export function Backdrop({ globe = true }: { globe?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lights = ref.current?.querySelectorAll<HTMLElement>("[data-light]");
    if (!lights?.length || reducedMotion()) return;
    const drift = [[120, 70, 1.25], [-150, -60, 0.85], [80, -110, 1.18]];
    const runs = [...lights].map((el, i) => animate(el, {
      translateX: [0, drift[i % 3][0]], translateY: [0, drift[i % 3][1]], scale: [1, drift[i % 3][2]],
      duration: 17000 + i * 6000, ease: "inOutSine", loop: true, alternate: true,
    }));
    return () => runs.forEach((r) => r.pause());
  }, []);
  return (
    <div ref={ref} aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="backdrop-grid absolute inset-0" />
      <div data-light className="backdrop-light left-[58%] top-[-14%] size-[520px] bg-[var(--glow-1)]" />
      <div data-light className="backdrop-light left-[-8%] top-[52%] size-[560px] bg-[var(--glow-2)]" />
      <div data-light className="backdrop-light left-[38%] top-[78%] size-[420px] bg-[var(--glow-3)]" />
      {globe && <Globe variant="ambient" className="backdrop-globe absolute -right-48 -top-52 size-[720px]" />}
    </div>
  );
}

/**
 * A 3D stage: everything inside leans with the pointer, and children given a depth float in front of the rest.
 * Used for the sign-in artwork.
 */
export function Stage({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = inner.current;
    const host = outer.current?.parentElement;
    if (!el || !host || reducedMotion()) return;
    const bob = animate(el.querySelectorAll<HTMLElement>("[data-float]"), {
      translateY: [-7, 7], duration: 3200, delay: stagger(520), ease: "inOutSine", loop: true, alternate: true,
    });
    let queued = 0;
    let last: PointerEvent | null = null;
    const lean = () => {
      queued = 0;
      if (!last) return;
      const r = host.getBoundingClientRect();
      animate(el, {
        rotateY: ((last.clientX - r.left) / r.width - 0.5) * 16, rotateX: -((last.clientY - r.top) / r.height - 0.5) * 12,
        duration: 900, ease: "outExpo",
      });
    };
    const move = (e: PointerEvent) => {
      last = e;
      if (!queued) queued = requestAnimationFrame(lean);
    };
    const leave = () => animate(el, { rotateX: 0, rotateY: 0, duration: 1400, ease: "outElastic(1, .6)" });
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", leave);
    return () => {
      bob.pause();
      cancelAnimationFrame(queued);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
    };
  }, []);
  return (
    <div ref={outer} className={cn("[perspective:1100px]", className)}>
      <div ref={inner} className="relative size-full [transform-style:preserve-3d]">{children}</div>
    </div>
  );
}

/** A glass tile on a Stage. `depth` is how far it stands in front of the stage, in pixels. */
export function Floating({ depth = 60, className, children }: { depth?: number; className?: string; children: ReactNode }) {
  return (
    <div className={cn("absolute [transform-style:preserve-3d]", className)} style={{ transform: `translateZ(${depth}px)` }}>
      <div data-float className="glass-chip">{children}</div>
    </div>
  );
}

/** The compass in the logo. Its needle swings and settles on north when the page opens and when it is pointed at. */
export function useNeedle() {
  const ref = useRef<SVGGElement>(null);
  const swing = (from = -150) => {
    if (ref.current && !reducedMotion()) animate(ref.current, { rotate: [from, 0], duration: 1900, ease: "outElastic(1, .42)" });
  };
  useEffect(() => { swing(); }, []);
  return { ref, swing };
}
