"use client";
import { BadgeCheck, Clock, ShieldX } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AuthLayout, PasswordInput, passwordProblem } from "@/components/auth";
import { Button, ErrorNote, inputClass } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Application {
  id: string; name: string; email: string; status: "pending" | "approved" | "rejected"; firm: string;
  auto_approve_at: string | null; decided_by: string; simulated: boolean; decision_note: string;
}
type Form = { name: string; email: string; mobile: string; nism_xa: string; nism_xb: string; experience_years: string; password: string; confirm: string; accept_terms: boolean };
type Errors = Partial<Record<keyof Form, string>>;

// Only this lookup token is kept, so a refresh shows the same application. It cannot sign anyone in.
const KEY = "magellan.adviser-application";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CERT = /^[A-Za-z0-9][A-Za-z0-9/-]{5,39}$/;

function validate(f: Form): Errors {
  const e: Errors = {};
  if (f.name.trim().length < 2) e.name = "Enter your full name.";
  if (!EMAIL.test(f.email.trim())) e.email = "Enter a valid work email address.";
  if (!/^[6-9]\d{9}$/.test(f.mobile)) e.mobile = "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.";
  if (!CERT.test(f.nism_xa.trim())) e.nism_xa = "Enter your NISM Series X-A certificate number (6 to 40 letters, numbers, - or /).";
  if (!CERT.test(f.nism_xb.trim())) e.nism_xb = "Enter your NISM Series X-B certificate number.";
  else if (f.nism_xb.trim().toUpperCase() === f.nism_xa.trim().toUpperCase()) e.nism_xb = "X-A and X-B certificates have different numbers.";
  const years = Number(f.experience_years);
  if (f.experience_years === "" || !Number.isInteger(years) || years < 0 || years > 60) e.experience_years = "Enter whole years, from 0 to 60.";
  const pw = passwordProblem(f.password, f.email.trim());
  if (pw) e.password = pw;
  if (!f.confirm) e.confirm = "Type the password again.";
  else if (f.confirm !== f.password) e.confirm = "The passwords do not match.";
  if (!f.accept_terms) e.accept_terms = "Tick this box to agree to the terms and privacy notice.";
  return e;
}

function Waiting({ token, onReset }: { token: string; onReset: () => void }) {
  const [app, setApp] = useState<Application | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => api<Application>(`/auth/adviser-applications/status?token=${encodeURIComponent(token)}`)
    .then((a) => { setApp(a); setError(""); })
    .catch((e) => { if (e instanceof ApiError && e.status === 404) onReset(); else setError((e as Error).message); }), [token, onReset]);

  useEffect(() => {
    void load();
    const t = setInterval(() => { setNow(Date.now()); if (app?.status !== "approved" && app?.status !== "rejected") void load(); }, 2000);
    return () => clearInterval(t);
  }, [load, app?.status]);

  if (!app) return error ? <ErrorNote message={error} /> : <p className="text-sm text-ink-3" role="status">Loading your application…</p>;
  const left = app.auto_approve_at ? Math.max(0, Math.ceil((new Date(app.auto_approve_at).getTime() - now) / 1000)) : null;

  if (app.status === "approved") {
    return (
      <div className="space-y-4">
        <p className="flex items-start gap-2 rounded-lg bg-good-soft px-3 py-2.5 text-sm text-good" role="status">
          <BadgeCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{app.firm} approved your application.{app.simulated ? " This approval is simulated for the demo: the sandbox has no firm office." : ""}</span>
        </p>
        <p className="text-sm text-ink-2">Sign in with <span className="font-medium">{app.email}</span> and the password you chose. Then answer the clients who ask you to be their adviser.</p>
        <Link prefetch={false} href="/login/?as=advisor" onClick={() => sessionStorage.removeItem(KEY)}
          className="block rounded-lg btn-primary font-semibold px-4 py-2.5 text-center text-sm font-medium text-brand-ink shadow-card hover:bg-brand-strong">Go to Advisor sign in</Link>
      </div>
    );
  }
  if (app.status === "rejected") {
    return (
      <div className="space-y-3">
        <p className="flex items-start gap-2 rounded-lg bg-critical-soft px-3 py-2.5 text-sm text-critical" role="alert">
          <ShieldX className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{app.firm} did not approve this application.{app.decision_note ? ` Reason: ${app.decision_note}` : ""}</span>
        </p>
        <Button variant="secondary" onClick={() => { sessionStorage.removeItem(KEY); onReset(); }}>Start a new application</Button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-lg bg-brand-soft px-3 py-2.5 text-sm text-brand" role="status">
        <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>Thanks, {app.name.split(" ")[0]}. Your application is with {app.firm} for approval. You cannot sign in until it is approved.</span>
      </p>
      {left !== null && (
        <p className="rounded-lg border border-dashed border-line p-3 text-sm text-ink-2">
          Demo: the sandbox has no firm office, so the firm&apos;s approval is simulated {left > 0 ? `in ${left} second${left === 1 ? "" : "s"}` : "now"}.
          A real firm&apos;s administrator approves on the Team page.
        </p>
      )}
      <p className="text-xs text-ink-3">Your NISM certificate numbers are recorded as entered. The sandbox does not check them with NISM.</p>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

export default function ApplyPage() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [form, setForm] = useState<Form>({ name: "", email: "", mobile: "", nism_xa: "", nism_xb: "", experience_years: "", password: "", confirm: "", accept_terms: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try { setToken(sessionStorage.getItem(KEY)); } catch { /* private mode */ }
    setReady(true);
  }, []);
  const reset = useCallback(() => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } setToken(null); }, []);

  const errors = validate(form);
  const show = (k: keyof Form) => (submitted ? errors[k] : undefined);
  const set = (k: keyof Form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    const first = (Object.keys(errors) as (keyof Form)[])[0];
    if (first) return document.getElementById(`apply-${first}`)?.focus();
    setBusy(true);
    try {
      const r = await api<{ status_token: string }>("/auth/adviser-applications", {
        body: { name: form.name.trim(), email: form.email.trim().toLowerCase(), mobile: form.mobile, password: form.password,
          nism_xa: form.nism_xa.trim(), nism_xb: form.nism_xb.trim(), experience_years: Number(form.experience_years), accept_terms: form.accept_terms },
      });
      try { sessionStorage.setItem(KEY, r.status_token); } catch { /* the page still shows the result */ }
      setToken(r.status_token);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <div className="text-sm">
      <label htmlFor={`apply-${k}`} className="mb-1 block font-medium">{label}</label>
      <input id={`apply-${k}`} className={cn(inputClass, show(k) && "border-[var(--critical-ink)]")} value={String(form[k])}
        onChange={(e) => set(k, e.target.value)} aria-invalid={!!show(k)} {...props} />
      {show(k) ? <p className="mt-1.5 text-xs text-[var(--critical-ink)]" role="alert">{show(k)}</p> : hint && <p className="mt-1.5 text-xs text-ink-3">{hint}</p>}
    </div>
  );

  if (!ready) return null;
  return (
    <AuthLayout heading={token ? "Your application" : "Apply to join as an adviser"}
      subtitle={token ? undefined : "For SEBI-registered investment advisers and their representatives. The firm approves every adviser before they can see any client."}>
      {token ? <Waiting token={token} onReset={reset} /> : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {field("name", "Full name", { autoComplete: "name", maxLength: 120 })}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("email", "Work email", { type: "email", autoComplete: "email", maxLength: 200 })}
            {field("mobile", "Mobile", { inputMode: "numeric", maxLength: 10, autoComplete: "tel-national" })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("nism_xa", "NISM Series X-A certificate no.", { maxLength: 40, autoComplete: "off" })}
            {field("nism_xb", "NISM Series X-B certificate no.", { maxLength: 40, autoComplete: "off" })}
          </div>
          <p className="-mt-2 text-xs text-ink-3">SEBI requires both certifications for anyone giving investment advice (IA Regulations, reg. 7).</p>
          {field("experience_years", "Years of advisory experience", { inputMode: "numeric", maxLength: 2 })}
          <PasswordInput id="apply-password" label="Password" value={form.password} onChange={(v) => set("password", v)} autoComplete="new-password" rules error={show("password")} />
          <PasswordInput id="apply-confirm" label="Confirm password" value={form.confirm} onChange={(v) => set("confirm", v)} autoComplete="new-password" error={show("confirm")} />
          <label className="flex items-start gap-2.5 text-sm text-ink-2">
            <input id="apply-accept_terms" type="checkbox" className="mt-0.5 size-4 accent-[var(--brand)]" checked={form.accept_terms} onChange={(e) => set("accept_terms", e.target.checked)} />
            <span>I agree to the <a href="/terms/" target="_blank" rel="noopener" className="font-medium text-brand underline">Terms of Service</a> and <a href="/privacy/" target="_blank" rel="noopener" className="font-medium text-brand underline">Privacy Notice</a>.</span>
          </label>
          {show("accept_terms") && <p className="-mt-2 text-xs text-[var(--critical-ink)]" role="alert">{show("accept_terms")}</p>}
          {error && <ErrorNote message={error} />}
          <Button type="submit" size="lg" className="w-full" busy={busy}>Submit application</Button>
          <p className="text-center text-sm text-ink-2">Already approved? <Link prefetch={false} href="/login/?as=advisor" className="font-medium text-brand hover:underline">Advisor sign in</Link></p>
        </form>
      )}
    </AuthLayout>
  );
}
