"use client";
import { Briefcase, Eye, EyeOff, KeyRound, ShieldAlert, ShieldCheck, UserRound, UserRoundPlus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AuthLayout } from "@/components/auth";
import { Button, ErrorNote, Field, inputClass } from "@/components/ui";
import { api, homeFor, isStaff, restoreSession, safeNext, setSession, signOut, type SessionUser } from "@/lib/api";
import { cn } from "@/lib/utils";

type Portal = "client" | "advisor";

const DEMO_ROLES: { role: string; label: string; Icon: LucideIcon; portal: Portal }[] = [
  { role: "client", label: "Client", Icon: UserRound, portal: "client" },
  { role: "onboarding_client", label: "New client", Icon: UserRoundPlus, portal: "client" },
  { role: "blocked_client", label: "Blocked client", Icon: ShieldAlert, portal: "client" },
  { role: "adviser", label: "Adviser", Icon: Briefcase, portal: "advisor" },
  { role: "compliance", label: "Compliance", Icon: ShieldCheck, portal: "advisor" },
  { role: "admin", label: "Admin", Icon: KeyRound, portal: "advisor" },
];

interface LoginResponse {
  token?: string;
  user: SessionUser;
}

interface AuthConfig {
  demo_login: boolean;
  access_code_required: boolean;
  public_signup: boolean;
  adviser_applications?: boolean;
}

/** A remembered screen is reopened only if it belongs to this kind of account; the server still checks access. */
function destination(user: SessionUser, next: string | null) {
  if (next) {
    const clientScreen = /^\/(portal|onboarding|account)/.test(next);
    if (user.role === "client" ? clientScreen : !next.startsWith("/portal")) return next;
  }
  return user.role === "client" && user.client_id ? homeFor("client") : homeFor(user.role);
}

export default function LoginPage() {
  const router = useRouter();
  const [portal, setPortal] = useState<Portal>("client");
  const [next, setNext] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<SessionUser | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const target = safeNext(q.get("next"));
    setPortal(q.get("as") === "advisor" ? "advisor" : "client");
    setNext(target);
    const wanted: Portal = q.get("as") === "advisor" ? "advisor" : "client";
    // Already signed in. Go straight on only if this is the right sign-in page for that account; otherwise say
    // who is signed in, so an adviser link never silently opens someone's client account.
    restoreSession().then((u) => {
      if (!u) return;
      if ((wanted === "advisor") === isStaff(u.role)) router.replace(destination(u, target));
      else setCurrent(u);
    }).catch(() => undefined);
    api<AuthConfig>("/auth/config").then(setConfig).catch(() => setConfig({ demo_login: false, access_code_required: false, public_signup: false }));
  }, [router]);

  const choose = (p: Portal) => {
    setPortal(p);
    setError("");
    const q = new URLSearchParams(window.location.search);
    q.set("as", p);
    window.history.replaceState(null, "", `/login/?${q.toString()}`);
  };

  const finish = (r: LoginResponse) => {
    setSession(r);
    router.replace(destination(r.user, next));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("form");
    setError("");
    try {
      finish(await api<LoginResponse>("/auth/login", { body: { email, password, portal } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  };

  const demoLogin = async (role: string) => {
    setBusy(role);
    setError("");
    try {
      finish(await api<LoginResponse>("/auth/demo-login", { body: { role, access_code: accessCode } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  };

  const advisor = portal === "advisor";
  return (
    <AuthLayout heading={advisor ? "Advisor sign in" : "Client sign in"}
      subtitle={advisor ? "For advisers, compliance officers and administrators of a registered firm." : "See your portfolio, your adviser's recommendations and your plan."}>
      <div role="tablist" aria-label="Who is signing in" className="mb-6 grid grid-cols-2 rounded-lg border border-line bg-surface-2 p-1 text-sm">
        {(["client", "advisor"] as Portal[]).map((p) => (
          <button key={p} role="tab" aria-selected={portal === p} onClick={() => choose(p)}
            className={cn("rounded-md px-3 py-1.5 font-medium transition", portal === p ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink")}>
            {p === "client" ? "Client sign in" : "Advisor sign in"}
          </button>
        ))}
      </div>
      {current && (
        <div role="status" className="mb-4 rounded-lg border border-brand-line bg-brand-soft/40 p-3 text-sm">
          <p>You are signed in as <span className="font-medium">{current.name}</span> ({current.role === "client" ? "client account" : current.role}).
            Sign out to use {advisor ? "Advisor" : "Client"} sign in.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => router.replace(homeFor(current.role))}>Continue as {current.name.split(" ")[0]}</Button>
            <Button size="sm" onClick={async () => { await signOut(); setCurrent(null); }}>Sign out</Button>
          </div>
        </div>
      )}
      {next && <p className="mb-4 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">Sign in to return to where you left off.</p>}
      <form onSubmit={submit} className="space-y-4">
        <Field label={advisor ? "Work email" : "Email"}>
          <input className={inputClass} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus />
        </Field>
        <div>
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <label htmlFor="password" className="font-medium">Password</label>
            <Link prefetch={false} href="/forgot-password/" className="text-xs text-brand hover:underline">Forgot password?</Link>
          </div>
          <div className="relative">
            <input id="password" className={`${inputClass} pr-10`} type={show ? "text" : "password"} required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-3 hover:text-ink">
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>
        {error && <ErrorNote message={error} />}
        <Button type="submit" size="lg" className="w-full" busy={busy === "form"} disabled={!!busy}>Sign in</Button>
      </form>

      {advisor ? (
        <div className="mt-6 space-y-2 text-center text-sm text-ink-2">
          {config?.adviser_applications !== false && (
            <p>New adviser? <Link prefetch={false} href="/advisors/apply/" className="font-medium text-brand hover:underline">Apply to join the firm</Link></p>
          )}
          <p>Have an invitation? Open the link in your email. <Link prefetch={false} href="/advisors/" className="text-brand hover:underline">How adviser access works</Link></p>
        </div>
      ) : config?.public_signup && (
        <p className="mt-6 text-center text-sm text-ink-2">
          New client? <Link prefetch={false} href="/signup/" className="font-medium text-brand hover:underline">Open an account</Link>
        </p>
      )}

      {config?.demo_login && (
        <div className="mt-8 border-t border-line pt-6">
          <p className="text-sm font-medium">Demo shortcuts</p>
          <p className="text-xs text-ink-3">Enabled on this server with DEMO_LOGIN. Turn it off for real use.</p>
          {config.access_code_required && (
            <div className="mt-3">
              <Field label="Access code"><input className={inputClass} value={accessCode} onChange={(e) => setAccessCode(e.target.value)} autoComplete="off" /></Field>
            </div>
          )}
          <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {DEMO_ROLES.filter((d) => d.portal === portal).map(({ role, label, Icon }) => (
              <li key={role}>
                <button onClick={() => demoLogin(role)} disabled={!!busy} className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-left text-sm shadow-card transition hover:border-line-strong hover:bg-surface-2 disabled:opacity-50">
                  <Icon className="size-4 shrink-0 text-brand" aria-hidden />{label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AuthLayout>
  );
}

