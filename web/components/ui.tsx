"use client";
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, CircleAlert, Clock, Inbox, Loader2, ShieldAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { useLift } from "@/components/motion";
import { cn, title } from "@/lib/utils";

// --- Buttons -----------------------------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "btn-primary font-semibold",
  secondary: "border border-line-strong bg-surface font-semibold text-ink shadow-card hover:border-ink-3 hover:bg-surface-2",
  ghost: "font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink",
  danger: "bg-[var(--critical)] font-semibold text-[var(--danger-ink)] shadow-card hover:brightness-95",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "min-h-8 px-3 py-1 text-[13px]",
  md: "min-h-10 px-4 py-1.5 text-sm",
  lg: "min-h-12 px-5 py-2 text-[15px]",
};

export function Button({ variant = "primary", size = "md", busy, icon: Icon, className, children, disabled, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; busy?: boolean; icon?: LucideIcon }) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md tracking-[0.01em] transition-[background-color,border-color,color,box-shadow,transform] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0",
        buttonSizes[size], buttonStyles[variant], className,
      )}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

// --- Layout --------------------------------------------------------------------------------------

export function Card({ title: heading, action, children, className, description, icon: Icon, flush, href, id }: {
  title?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
  icon?: LucideIcon; flush?: boolean;
  /** Makes the title a link to the page where this card's content lives. */
  href?: string; id?: string;
}) {
  const lift = useLift<HTMLElement>();
  return (
    <section ref={lift} id={id} className={cn("card min-w-0 scroll-mt-4 rounded-xl border border-line shadow-card", flush && "card-flush", className)}>
      {(heading || action) && (
        <header className="mx-5 flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3 pt-4">
          <div className="flex min-w-0 items-start gap-2.5">
            {Icon && <Icon className="mt-[3px] size-[18px] shrink-0 text-mark" aria-hidden />}
            <div className="min-w-0">
              <h2 className="text-base font-bold leading-snug">
                {href ? (
                  <Link prefetch={false} href={href} className="group inline-flex items-center gap-0.5 underline-offset-2 hover:underline">
                    {heading}<ChevronRight className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                ) : heading}
              </h2>
              {description && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{description}</p>}
            </div>
          </div>
          {action}
        </header>
      )}
      <div className={flush ? "pt-1" : "p-5 pt-4"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title: heading, subtitle, action, eyebrow, back }: {
  title: ReactNode; subtitle?: ReactNode; action?: ReactNode; eyebrow?: ReactNode; back?: { href: string; label: string };
}) {
  return (
    <div className="mb-8">
      {back && (
        <Link prefetch={false} href={back.href} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-brand hover:underline">
          <ArrowLeft className="size-3.5" aria-hidden /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="page-title text-[30px] leading-[1.1] sm:text-[38px]">{heading}</h1>
          {eyebrow && <p className="mt-1.5 text-sm font-semibold text-ink-2">{eyebrow}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2 pb-1">{action}</div>}
      </div>
      <div className="double-rule mt-4" aria-hidden />
      {subtitle && <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-ink-2">{subtitle}</p>}
    </div>
  );
}

/** A headline number. With href, the whole tile opens the page that explains it. */
export function Stat({ label, value, hint, tone, icon: Icon, href }: {
  label: string; value: ReactNode; hint?: ReactNode; tone?: "attention"; icon?: LucideIcon; href?: string;
}) {
  const lift = useLift<HTMLElement>();
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <p className="text-[13px] font-semibold text-ink-2">{label}</p>
        {Icon && <Icon className={cn("size-4 shrink-0", tone === "attention" ? "text-serious" : "text-mark")} aria-hidden />}
      </div>
      <p className={cn("stat-figure mt-3 text-[34px] leading-none", tone === "attention" && "text-serious")}>
        {value}
      </p>
      {hint && <p className="mt-2 text-xs leading-snug text-ink-3">{hint}</p>}
    </>
  );
  const box = cn("card stat block rounded-xl border border-line px-5 pb-4 pt-3.5 shadow-card", tone === "attention" && "stat-attention");
  return href ? (
    <Link ref={lift as Ref<HTMLAnchorElement>} prefetch={false} href={href} className={cn(box, "hover:border-line-strong hover:shadow-raised")}>{body}</Link>
  ) : (
    <div ref={lift as Ref<HTMLDivElement>} className={box}>{body}</div>
  );
}

/** Label and value pairs, for facts about one thing. */
export function KeyValues({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("divide-y divide-line text-sm", className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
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
  good: { cls: "bg-good-soft/70 text-good", Icon: CheckCircle2 },
  warning: { cls: "bg-warning-soft/70 text-warning", Icon: Clock },
  serious: { cls: "bg-serious-soft/70 text-serious", Icon: AlertTriangle },
  critical: { cls: "bg-critical-soft/70 text-critical", Icon: ShieldAlert },
  neutral: { cls: "text-ink-2", Icon: null },
  info: { cls: "bg-brand-soft/70 text-brand", Icon: null },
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
    <span className={cn("stamp inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 py-px text-[11px] font-bold leading-4", cls, className)}>
      {Icon && <Icon className="size-3" aria-hidden />}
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
    <div role="alert" className="flex items-start gap-2 rounded-md border border-[color-mix(in_srgb,var(--critical-ink)_35%,transparent)] bg-critical-soft px-3 py-2.5 text-sm text-critical">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> <span>{message}</span>
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "good" }) {
  return (
    <p role="status" className={cn("rise mb-4 flex items-start gap-2 rounded-md border px-3.5 py-2.5 text-sm",
      tone === "good" ? "border-[color-mix(in_srgb,var(--good-ink)_30%,transparent)] bg-good-soft text-good" : "border-brand-line bg-brand-soft text-brand")}>
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function Empty({ children, icon: Icon = Inbox, action }: { children: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2.5 py-9 text-center">
      <span className="flex size-11 items-center justify-center rounded-full border border-dashed border-line-strong text-ink-3" aria-hidden>
        <Icon className="size-5" />
      </span>
      <p className="max-w-sm text-sm leading-relaxed text-ink-3">{children}</p>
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
          <tr className="border-b-[3px] border-double border-[var(--rule-soft)] bg-surface-2 text-left text-[11px] uppercase tracking-[0.09em] text-ink-3">
            {head.map((h, i) => (
              <th key={h || i} scope="col" className={cn("whitespace-nowrap px-5 py-2.5 font-bold", align[i] === "right" && "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line [&>tr:last-child]:border-0 [&>tr>td]:transition-colors">{children}</tbody>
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
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-display text-ink ring-1 ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]",
      size === "sm" ? "size-7 text-[11px]" : "size-9 text-xs")}>
      {initials(name)}
    </span>
  );
}

/** A person's name with an initials badge and an optional second line. */
export function Person({ name, sub, href }: { name: string; sub?: ReactNode; href?: string }) {
  const label = href ? (
    <Link prefetch={false} href={href} className="font-semibold text-ink underline decoration-line-strong underline-offset-[3px] hover:text-brand hover:decoration-brand">{name}</Link>
  ) : <span className="font-semibold">{name}</span>;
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
      <span className="mb-1.5 block font-semibold text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full min-h-10 rounded-md border border-line-strong bg-surface px-3 py-2 text-[15px] text-ink transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-ink-3";
