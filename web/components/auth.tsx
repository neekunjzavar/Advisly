"use client";
import { CalendarCheck, Check, Circle, Eye, EyeOff, FlaskConical, MailCheck, ShieldCheck, UserCheck } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Logo } from "@/components/brand";
import { Backdrop, Cascade } from "@/components/motion";
import { inputClass } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const DEMO_KEY = "magellan.demo";
const DEMO_EVENT = "magellan-demo";

function watchDemo(changed: () => void) {
  window.addEventListener(DEMO_EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(DEMO_EVENT, changed);
    window.removeEventListener("storage", changed);
  };
}

function readDemo() {
  try {
    return window.localStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return false;
  }
}

/** The demo switch: remembered in this browser, and only ever on when the server offers it. */
export function useDemoMode() {
  const stored = useSyncExternalStore(watchDemo, readDemo, () => false);
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    api<{ demo_signup?: boolean }>("/auth/config").then((c) => setOffered(!!c.demo_signup)).catch(() => setOffered(false));
  }, []);
  const set = (on: boolean) => {
    try {
      window.localStorage.setItem(DEMO_KEY, on ? "1" : "0");
    } catch {
      return;
    }
    window.dispatchEvent(new Event(DEMO_EVENT));
  };
  return { demo: stored && offered, offered, set };
}

/** Shown wherever demo mode changes what happens, so nobody mistakes it for a real verification. */
export function DemoNotice({ children }: { children: ReactNode }) {
  return (
    <p role="note" className="mb-4 flex items-start gap-2 rounded-md border border-[var(--warning)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-sm text-[var(--warning-ink)]">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function DemoToggle() {
  const { demo, offered, set } = useDemoMode();
  if (!offered) return null;
  return (
    <button type="button" role="switch" aria-checked={demo} onClick={() => set(!demo)}
      className={cn("fixed right-3 top-3 z-20 flex min-h-9 items-center gap-2 rounded-md border-2 px-3 py-1 text-sm font-semibold shadow-card",
        demo ? "border-[var(--warning)] bg-[var(--warning)] text-black" : "border-[var(--warning)] bg-surface text-ink")}>
      <span className={cn("relative h-4 w-7 rounded-full transition-colors", demo ? "bg-black/70" : "bg-line-strong")} aria-hidden>
        <span className={cn("absolute top-0.5 size-3 rounded-full bg-white transition-[left]", demo ? "left-3.5" : "left-0.5")} />
      </span>
      Demo mode: {demo ? "ON" : "off"}
    </button>
  );
}

const POINTS: { Icon: typeof UserCheck; text: string }[] = [
  { Icon: UserCheck, text: "A SEBI-registered adviser reviews every recommendation." },
  { Icon: CalendarCheck, text: "Your portfolio is looked after every day, not once a year." },
  { Icon: ShieldCheck, text: "Nothing changes until you say yes." },
];

export function AuthLayout({ heading, subtitle, children }: { heading: string; subtitle?: ReactNode; children: ReactNode }) {
  const { demo } = useDemoMode();
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <Backdrop globe={false} />
      <DemoToggle />
      {/* The book's cover: red cloth, a stitched spine and a paper label plate carrying the promise. */}
      <div className="cover relative hidden overflow-hidden p-10 pl-20 lg:flex lg:flex-col">
        <div aria-hidden className="absolute inset-y-0 left-0 w-12 bg-cloth-deep shadow-[inset_-8px_0_14px_-6px_rgb(0_0_0/0.45)]">
          <div className="absolute inset-y-6 left-4 border-l-2 border-dashed border-thread/80" />
        </div>
        <Logo inverted sub="For SEBI-registered investment advisers" className="relative" />
        <Cascade className="relative my-auto max-w-xl py-10">
          <div data-rise className="label-plate rounded-md px-9 pb-8 pt-9">
            <p className="font-display text-[44px] leading-[1.04] text-[#231813]">Thoughtful advice for your money, always on your terms.</p>
            <div className="mt-6 h-[6px] border-y border-[#c52c2a]" aria-hidden />
            <ul className="mt-5 space-y-3">
              {POINTS.map(({ Icon, text }) => (
                <li key={text} className="flex gap-3 text-[15px] leading-snug text-[#4a392f]">
                  <Icon className="mt-0.5 size-[18px] shrink-0 text-[#921b14]" aria-hidden />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </Cascade>
        <p className="relative text-xs text-[#fbeee0]/80">Northstar Sandbox Advisors · SEBI registration shown is fictional. All data is synthetic.</p>
      </div>
      <div className="flex flex-col px-4 py-8 sm:px-8">
        <div className="lg:hidden"><Logo sub="Northstar Sandbox Advisors" /></div>
        <div className="flex flex-1 items-center justify-center py-8">
          <div className="card rise w-full max-w-md rounded-2xl border border-line p-6 shadow-raised sm:p-8">
            {demo && (
              <DemoNotice>
                <strong>Demo mode is on.</strong> An account opened now passes the identity record checks (Aadhaar OTP, DigiLocker, ID cards
                and CKYC) on simulated results, and its agreement is drafted without an adviser. The photo and video check are still
                real: you upload a photo of yourself and must be in front of the camera. Never enter a real Aadhaar or PAN.
              </DemoNotice>
            )}
            <h1 className="page-title text-[34px] leading-[1.08]">{heading}</h1>
            <div className="double-rule mt-3" aria-hidden />
            {subtitle && <p className="mt-3 text-[15px] text-ink-2">{subtitle}</p>}
            <div className="mt-7">{children}</div>
          </div>
        </div>
        <p className="flex justify-center gap-5 text-xs text-ink-3">
          <a href="/advisors/" className="underline-offset-2 hover:text-ink hover:underline">For advisers</a>
          <a href="/terms/" className="underline-offset-2 hover:text-ink hover:underline">Terms of Service</a>
          <a href="/privacy/" className="underline-offset-2 hover:text-ink hover:underline">Privacy Notice</a>
        </p>
      </div>
    </div>
  );
}

/** A message the server could not really deliver, shown so a sandbox install still works. */
export function SandboxMail({ message }: { message: { to: string; subject?: string; body: string } }) {
  const link = message.body.match(/https?:\/\/\S+/)?.[0];
  let path = link;
  try {
    if (link) {
      const u = new URL(link);
      path = u.pathname + u.search;
    }
  } catch {
    path = link;
  }
  return (
    <div className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm">
      <p className="flex items-center gap-2 font-medium"><MailCheck className="size-4 text-brand" aria-hidden />Sandbox mailbox</p>
      <p className="mt-1 text-xs text-ink-3">No email server is configured, so the message is shown here instead of being sent to {message.to}.</p>
      {message.subject && <p className="mt-3 font-medium">{message.subject}</p>}
      <p className="mt-1 whitespace-pre-line text-ink-2">{message.body.replace(link ?? "", "")}</p>
      {path && <a href={path} className="mt-2 inline-block font-medium text-brand underline underline-offset-2">{path.includes("/advisors/invite") ? "Open the invitation" : "Open the reset link"}</a>}
    </div>
  );
}

export const PASSWORD_RULES = [
  { key: "length", label: "8 to 128 characters", test: (p: string) => p.length >= 8 && p.length <= 128 },
  { key: "upper", label: "An uppercase letter (A-Z)", test: (p: string) => /[A-Z]/.test(p) },
  { key: "lower", label: "A lowercase letter (a-z)", test: (p: string) => /[a-z]/.test(p) },
  { key: "digit", label: "A number (0-9)", test: (p: string) => /[0-9]/.test(p) },
  { key: "symbol", label: "A symbol, such as ! @ # $ % & *", test: (p: string) => /[^\p{L}\p{N}\s]/u.test(p) },
] as const;

/** Why a password would be refused, or "" when it is acceptable. Mirrors the server's checks. */
export function passwordProblem(password: string, email = ""): string {
  if (!password) return "Enter a password.";
  if (password !== password.trim()) return "Do not start or end the password with a space.";
  const unmet = PASSWORD_RULES.filter((r) => !r.test(password));
  if (unmet.length) return "Password needs: " + unmet.map((r) => r.label[0].toLowerCase() + r.label.slice(1)).join("; ") + ".";
  const local = email.split("@")[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) return "Do not include your email address in the password.";
  return "";
}

/** A password box with a show/hide switch and, for new passwords, a live checklist of the rules. */
export function PasswordInput({ id, label, value, onChange, autoComplete, rules = false, error }: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  autoComplete: "new-password" | "current-password"; rules?: boolean; error?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="text-sm">
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      <div className="relative">
        <input id={id} type={shown ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete} maxLength={128} aria-invalid={!!error} aria-describedby={`${id}-help`}
          className={cn(inputClass, "pr-10", error && "border-[var(--critical-ink)]")} />
        <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-3 hover:text-ink">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      <div id={`${id}-help`}>
        {rules && (
          <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2" aria-label="Password rules">
            {PASSWORD_RULES.map((r) => {
              const ok = r.test(value);
              return (
                <li key={r.key} className={cn("flex items-center gap-1.5", ok ? "text-[var(--good-ink)]" : "text-ink-3")}>
                  {ok ? <Check className="size-3.5 shrink-0" aria-hidden /> : <Circle className="size-3.5 shrink-0" aria-hidden />}
                  <span>{r.label}<span className="sr-only">{ok ? " (met)" : " (not met yet)"}</span></span>
                </li>
              );
            })}
          </ul>
        )}
        {error && <p className="mt-1.5 text-xs text-[var(--critical-ink)]" role="alert">{error}</p>}
      </div>
    </div>
  );
}
