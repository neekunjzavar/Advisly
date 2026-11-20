"use client";
import { AlertTriangle, ArrowLeft, CheckCircle2, CircleAlert, Clock, Inbox, Loader2, ShieldAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { CountUp, useLift } from "@/components/motion";
import { cn, title } from "@/lib/utils";

// --- Buttons -----------------------------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "btn-primary font-semibold shadow-card",
  secondary: "border border-line-strong bg-surface text-ink shadow-card hover:border-brand-line hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
  danger: "bg-[var(--critical)] text-white shadow-card hover:brightness-95",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "min-h-8 px-2.5 py-1.5 text-[13px]",
  md: "min-h-9 px-3.5 py-2 text-sm",
  lg: "min-h-11 px-5 py-2.5 text-[15px]",
};

export function Button({ variant = "primary", size = "md", busy, icon: Icon, className, children, disabled, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; busy?: boolean; icon?: LucideIcon }) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[background-color,border-color,color,box-shadow,transform] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0",
        buttonSizes[size], buttonStyles[variant], className,
      )}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

// --- Layout --------------------------------------------------------------------------------------

export function Card({ title: heading, action, children, className, description, icon: Icon, flush }: {
  title?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
  icon?: LucideIcon; flush?: boolean;
}) {
  const lift = useLift<HTMLElement>();
  return (
    <section ref={lift} className={cn("card rounded-xl border border-line shadow-card", flush && "card-flush", className)}>
      {(heading || action) && (
        <header className="flex flex-wrap items-start justify-between gap-3 px-5 pb-1 pt-4">
          <div className="flex min-w-0 items-start gap-2.5">
            {Icon && (
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand ring-1 ring-brand-line/60" aria-hidden>
                <Icon className="size-4" />
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-tight">{heading}</h2>
              {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
            </div>
          </div>
          {action}
        </header>
      )}
      <div className={flush ? "pt-3" : "p-5 pt-4"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title: heading, subtitle, action, eyebrow, back }: {
  title: ReactNode; subtitle?: ReactNode; action?: ReactNode; eyebrow?: ReactNode; back?: { href: string; label: string };
}) {
  return (
    <div className="mb-7">
      {back && (
        <Link prefetch={false} href={back.href} className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-ink-3 hover:text-ink">
          <ArrowLeft className="size-3.5" aria-hidden /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-xs font-medium uppercase tracking-[0.08em] text-brand">{eyebrow}</p>}
          <h1 className="page-title text-[26px] font-semibold leading-tight tracking-tight">{heading}</h1>
          {subtitle && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink-2">{subtitle}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">{action}</div>}
      </div>
    </div>
  );
}

/** A headline number. With href, the whole tile opens the page that explains it. */
export function Stat({ label, value, hint, tone, icon: Icon, href }: {
  label: string; value: ReactNode; hint?: ReactNode; tone?: "attention"; icon?: LucideIcon; href?: string;
}) {
  const lift = useLift<HTMLElement>({ tilt: 9 });
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-ink-2">{label}</p>
        {Icon && (
          <span className={cn("flex size-8 items-center justify-center rounded-lg ring-1",
            tone === "attention" ? "bg-serious-soft text-serious ring-serious/25" : "bg-brand-soft text-brand ring-brand-line/60")} aria-hidden>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <p className={cn("tabular mt-2 text-[28px] font-semibold leading-none tracking-tight", tone === "attention" && "text-serious")}>
        {typeof value === "string" || typeof value === "number" ? <CountUp value={value} /> : value}
      </p>
      {hint && <p className="mt-2 text-xs text-ink-3">{hint}</p>}
    </>
  );
  const box = cn("card stat block rounded-xl border border-line px-5 py-4 shadow-card", tone === "attention" && "stat-attention");
  return href ? (
    <Link ref={lift as Ref<HTMLAnchorElement>} prefetch={false} href={href} className={cn(box, "hover:border-brand-line hover:shadow-raised")}>{body}</Link>
  ) : (
    <div ref={lift as Ref<HTMLDivElement>} className={box}>{body}</div>
  );
}

/** Label and value pairs, for facts about one thing. */
export function KeyValues({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("divide-y divide-line text-sm", className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
          <dt className="text-ink-3">{k}</dt>
          <dd className="tabular text-right font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// --- Status ---------------------------------------------------------------------------------------

type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "info";

const tones: Record<Tone, { cls: string; Icon: LucideIcon | null }> = {
  good: { cls: "bg-good-soft text-good", Icon: CheckCircle2 },
  warning: { cls: "bg-warning-soft text-warning", Icon: Clock },
  serious: { cls: "bg-serious-soft text-serious", Icon: AlertTriangle },
  critical: { cls: "bg-critical-soft text-critical", Icon: ShieldAlert },
  neutral: { cls: "bg-surface-2 text-ink-2", Icon: null },
  info: { cls: "bg-brand-soft text-brand", Icon: null },
};

const statusTone: Record<string, Tone> = {
  active: "good", verified: "good", signed: "good", succeeded: "good", executed: "good", paid: "good", completed: "good", atr_filed: "good", filled: "good",
  proposed: "warning", adviser_approved: "warning", client_confirmed: "warning", onboarding: "warning", issued: "warning", sent: "warning", running: "warning", atr_drafted: "warning", waiting: "warning", medium: "warning",
  review: "serious", open: "serious",
  blocked: "critical", failed: "critical", routing_failed: "critical", high: "critical",
};

const statusLabel: Record<string, string> = {
  adviser_approved: "Awaiting client",
  proposed: "Awaiting adviser",
  client_confirmed: "Client confirmed",
  atr_drafted: "ATR drafted",
  atr_filed: "ATR filed",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  const { cls, Icon } = tones[tone];
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", cls, className)}>
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status] ?? "neutral"}>{statusLabel[status] ?? title(status)}</Badge>;
}

// --- Feedback --------------------------------------------------------------------------------------

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton h-4", className)} aria-hidden />;
}

/** Placeholder blocks in the shape of a page while it loads. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-4">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-7 w-56" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,var(--critical-ink)_25%,transparent)] bg-critical-soft px-3 py-2.5 text-sm text-critical">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{message}</span>
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "good" }) {
  return (
    <p role="status" className={cn("rise mb-4 flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-sm",
      tone === "good" ? "bg-good-soft text-good" : "bg-brand-soft text-brand")}>
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function Empty({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      <span className="bob flex size-11 items-center justify-center rounded-full bg-brand-soft text-brand ring-1 ring-brand-line/60" aria-hidden>
        <Icon className="size-5" />
      </span>
      <p className="max-w-sm text-sm text-ink-3">{children}</p>
      {action}
    </div>
  );
}

// --- Tables -----------------------------------------------------------------------------------------

export function Table({ head, children, align = [], minWidth = 560 }: { head: string[]; children: ReactNode; align?: ("left" | "right")[]; minWidth?: number }) {
  return (
    <div className="table-bleed -mx-5 overflow-x-auto">
      <table className="w-full border-collapse text-sm" style={{ minWidth }}>
        <thead>
          <tr className="border-y border-line bg-surface-2/60 text-left text-[11px] uppercase tracking-[0.06em] text-ink-3">
            {head.map((h, i) => (
              <th key={h || i} scope="col" className={cn("whitespace-nowrap px-5 py-2.5 font-semibold", align[i] === "right" && "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line [&>tr:last-child]:border-0 [&>tr]:transition-colors [&>tr:hover]:bg-surface-2/50">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) {
  return <td className={cn("px-5 py-3 align-middle", right && "tabular whitespace-nowrap text-right", className)}>{children}</td>;
}

// --- People ------------------------------------------------------------------------------------------

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? "")).toUpperCase();
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-soft to-accent-soft font-semibold text-brand ring-1 ring-brand-line/60",
      size === "sm" ? "size-7 text-[11px]" : "size-9 text-xs")}>
      {initials(name)}
    </span>
  );
}

/** A person's name with an initials badge and an optional second line. */
export function Person({ name, sub, href }: { name: string; sub?: ReactNode; href?: string }) {
  const label = href ? (
    <Link prefetch={false} href={href} className="font-medium text-ink hover:text-brand hover:underline">{name}</Link>
  ) : <span className="font-medium">{name}</span>;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name} size="sm" />
      <div className="min-w-0">
        <div className="truncate">{label}</div>
        {sub && <div className="truncate text-xs text-ink-3">{sub}</div>}
      </div>
    </div>
  );
}

// --- Forms ---------------------------------------------------------------------------------------------

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full min-h-10 rounded-lg border border-line-strong bg-surface-2/60 px-3 py-2 text-sm text-ink transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-brand-line";
