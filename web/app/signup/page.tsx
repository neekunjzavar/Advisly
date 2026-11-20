"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthLayout, PasswordInput, passwordProblem, useDemoMode } from "@/components/auth";
import { useLegalFacts } from "@/components/legal";
import { Button, ErrorNote, inputClass } from "@/components/ui";
import { ApiError, api, setSession, type Schemas, type SessionUser } from "@/lib/api";
import { cn } from "@/lib/utils";

type Form = { name: string; email: string; mobile: string; gender: string; address: string; password: string; confirm: string; category: string; accept_terms: boolean };
type Errors = Partial<Record<keyof Form, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validate(f: Form): Errors {
  const e: Errors = {};
  const name = f.name.trim();
  if (name.length < 2) e.name = "Enter your full name as it appears on your PAN.";
  else if (!/^[\p{L}][\p{L} .'-]*$/u.test(name)) e.name = "Use letters, spaces, dots, hyphens or apostrophes only.";
  if (!EMAIL.test(f.email.trim())) e.email = "Enter a valid email address, like name@example.com.";
  if (!/^[6-9]\d{9}$/.test(f.mobile)) e.mobile = "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.";
  if (!f.gender) e.gender = "Choose your gender.";
  if (f.address.trim().length < 5) e.address = "Enter your address.";
  const pw = passwordProblem(f.password, f.email.trim());
  if (pw) e.password = pw;
  if (!f.confirm) e.confirm = "Type the password again.";
  else if (f.confirm !== f.password) e.confirm = "The passwords do not match.";
  if (!f.accept_terms) e.accept_terms = "Tick this box to agree to the terms and privacy notice.";
  return e;
}

/** Turns a server validation error into the field it belongs to. */
function serverErrors(err: unknown): { field?: Errors; message?: string } {
  if (!(err instanceof ApiError)) return { message: "Could not reach the server. Check your connection and try again." };
  if (Array.isArray(err.detail)) {
    const field: Errors = {};
    for (const d of err.detail as { loc?: (string | number)[]; msg?: string }[]) {
      const key = String(d.loc?.[d.loc.length - 1] ?? "") as keyof Form;
      field[key] = (d.msg ?? "This value is not valid.").replace(/^Value error, /, "");
    }
    return { field };
  }
  if (err.status === 409 && err.message.includes("email")) return { field: { email: err.message } };
  if (err.message.startsWith("Password") || err.message.includes("password")) return { field: { password: err.message } };
  return { message: err.message };
}

export default function SignupPage() {
  const router = useRouter();
  const [form, setForm] = useState<Form>({ name: "", email: "", mobile: "", gender: "", address: "", password: "", confirm: "", category: "individual", accept_terms: false });
  const [touched, setTouched] = useState<Partial<Record<keyof Form, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [server, setServer] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { facts: legal } = useLegalFacts();
  const { demo, offered, set: setDemo } = useDemoMode();

  const set = (k: keyof Form, v: string | boolean) => {
    setForm((f) => ({ ...f, [k]: v }));
    setServer((s) => ({ ...s, [k]: undefined }));
  };
  const blur = (k: keyof Form) => () => setTouched((t) => ({ ...t, [k]: true }));
  const errors = validate(form);
  // Show a field's problem once the person has left it or tried to submit; server errors always show.
  const show = (k: keyof Form) => server[k] ?? (submitted || touched[k] ? errors[k] : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    const first = (Object.keys(errors) as (keyof Form)[])[0];
    if (first) {
      document.getElementById(`signup-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const body: Schemas["Signup"] = { name: form.name.trim().replace(/\s+/g, " "), email: form.email.trim().toLowerCase(), mobile: form.mobile,
        password: form.password, category: form.category, accept_terms: form.accept_terms,
        terms_version: legal?.terms_version, privacy_version: legal?.privacy_version,
        demo, gender: form.gender, address: form.address.trim().replace(/\s+/g, " ") };
      const r = await api<{ token?: string; user: SessionUser }>("/auth/signup", { body });
      setSession(r);
      router.replace(`/onboarding/?id=${r.user.client_id}`);
    } catch (err) {
      const { field, message } = serverErrors(err);
      if (field) {
        setServer(field);
        const key = Object.keys(field)[0];
        document.getElementById(`signup-${key}`)?.focus();
      }
      setError(message ?? "");
      setBusy(false);
    }
  };

  const fieldError = (k: keyof Form) => {
    const m = show(k);
    return m ? <p id={`signup-${k}-error`} className="mt-1.5 text-xs text-[var(--critical-ink)]" role="alert">{m}</p> : null;
  };
  const invalid = (k: keyof Form) => (show(k) ? "border-[var(--critical-ink)]" : undefined);
  const describe = (k: keyof Form) => (show(k) ? `signup-${k}-error` : undefined);
  const count = Object.keys(errors).length;

  return (
    <AuthLayout heading="Open an advisory account" subtitle="Takes about five minutes. Next you verify your identity, answer a few questions about risk, and sign your agreement.">
      {offered && !demo && (
        <p className="mb-4 rounded-lg border border-dashed border-line p-3 text-sm text-ink-2">
          Showing this to an audience? Without demo mode an identity check can fail or wait for a compliance officer.{" "}
          <button type="button" onClick={() => setDemo(true)} className="font-medium text-brand underline underline-offset-2">Turn on demo mode</button>
        </p>
      )}
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="text-sm">
          <label htmlFor="signup-name" className="mb-1 block font-medium">Full name</label>
          <input id="signup-name" className={cn(inputClass, invalid("name"))} value={form.name} maxLength={120} autoComplete="name"
            onChange={(e) => set("name", e.target.value)} onBlur={blur("name")} aria-invalid={!!show("name")} aria-describedby={describe("name")} />
          {fieldError("name")}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="text-sm">
            <label htmlFor="signup-email" className="mb-1 block font-medium">Email</label>
            <input id="signup-email" type="email" className={cn(inputClass, invalid("email"))} value={form.email} maxLength={200} autoComplete="email"
              onChange={(e) => set("email", e.target.value)} onBlur={blur("email")} aria-invalid={!!show("email")} aria-describedby={describe("email")} />
            {fieldError("email")}
          </div>
          <div className="text-sm">
            <label htmlFor="signup-mobile" className="mb-1 block font-medium">Mobile</label>
            <div className="flex">
              <span className="inline-flex items-center rounded-l-md border border-r-0 border-line bg-surface-2 px-2.5 text-sm text-ink-3">+91</span>
              <input id="signup-mobile" className={cn(inputClass, "rounded-l-none", invalid("mobile"))} inputMode="numeric" maxLength={10} value={form.mobile}
                onChange={(e) => set("mobile", e.target.value.replace(/\D/g, "").slice(0, 10))} onBlur={blur("mobile")} autoComplete="tel-national"
                aria-invalid={!!show("mobile")} aria-describedby={describe("mobile")} />
            </div>
            {fieldError("mobile")}
          </div>
        </div>
        <div className="text-sm">
          <label htmlFor="signup-category" className="mb-1 block font-medium">Account type</label>
          <select id="signup-category" className={inputClass} value={form.category} onChange={(e) => set("category", e.target.value)}>
            <option value="individual">Individual</option>
            <option value="huf">Hindu Undivided Family (HUF)</option>
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
            <div className="text-sm">
              <label htmlFor="signup-gender" className="mb-1 block font-medium">Gender</label>
              <select id="signup-gender" className={cn(inputClass, invalid("gender"))} value={form.gender} onChange={(e) => set("gender", e.target.value)}
                onBlur={blur("gender")} aria-invalid={!!show("gender")} aria-describedby={describe("gender")}>
                <option value="">Choose</option>
                <option value="F">Female</option>
                <option value="M">Male</option>
                <option value="O">Other</option>
              </select>
              {fieldError("gender")}
            </div>
            <div className="text-sm">
              <label htmlFor="signup-address" className="mb-1 block font-medium">Address</label>
              <input id="signup-address" className={cn(inputClass, invalid("address"))} value={form.address} maxLength={300} autoComplete="street-address"
                onChange={(e) => set("address", e.target.value)} onBlur={blur("address")} aria-invalid={!!show("address")} aria-describedby={describe("address") ?? "signup-address-hint"} />
              {fieldError("address") ?? <p id="signup-address-hint" className="mt-1.5 text-xs text-ink-3">The simulated Aadhaar and DigiLocker records return this gender and address.</p>}
          </div>
        </div>
        <PasswordInput id="signup-password" label="Password" value={form.password} onChange={(v) => set("password", v)} autoComplete="new-password"
          rules error={server.password ?? (submitted ? errors.password : undefined)} />
        <div onBlur={blur("confirm")}>
          <PasswordInput id="signup-confirm" label="Confirm password" value={form.confirm} onChange={(v) => set("confirm", v)} autoComplete="new-password"
            error={show("confirm")} />
        </div>
        <div className="text-sm">
          <label className="flex items-start gap-2.5">
            <input id="signup-accept_terms" type="checkbox" className="mt-0.5 size-4 accent-[var(--brand)]" checked={form.accept_terms}
              onChange={(e) => set("accept_terms", e.target.checked)} aria-invalid={!!show("accept_terms")} aria-describedby={describe("accept_terms")} />
            <span className="text-ink-2">
              I agree to the{" "}
              <a href="/terms/" target="_blank" rel="noopener" className="font-medium text-brand underline underline-offset-2">Terms of Service</a>
              {" "}and{" "}
              <a href="/privacy/" target="_blank" rel="noopener" className="font-medium text-brand underline underline-offset-2">Privacy Notice</a>
              , and to receive account messages by email and SMS.
              <span className="sr-only"> (links open in a new tab)</span>
            </span>
          </label>
          {fieldError("accept_terms")}
        </div>
        {error && <ErrorNote message={error} />}
        {submitted && count > 0 && !error && (
          <ErrorNote message={count === 1 ? "Fix the highlighted field to continue." : `Fix the ${count} highlighted fields to continue.`} />
        )}
        <Button type="submit" size="lg" className="w-full" busy={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-2">Already have an account? <Link prefetch={false} href="/login/" className="font-medium text-brand hover:underline">Sign in</Link></p>
    </AuthLayout>
  );
}
