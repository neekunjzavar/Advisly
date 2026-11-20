"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AuthLayout, PasswordInput, passwordProblem } from "@/components/auth";
import { Button, ErrorNote, Field, inputClass } from "@/components/ui";
import { api, homeFor, setSession, type SessionUser } from "@/lib/api";

interface Invitation { name: string; email: string; role: string; firm: string; expires_at: string }

export default function AcceptInvitation() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [pasted, setPasted] = useState("");
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [lookup, setLookup] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = (t: string) => {
    setToken(t);
    setLookup("");
    api<Invitation>(`/auth/invitations/${encodeURIComponent(t)}`).then(setInvite).catch((e) => setLookup((e as Error).message));
  };

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token");
    if (t) {
      // Keep the one-time token out of the address bar and browser history once it has been read.
      window.history.replaceState(null, "", "/advisors/invite/");
      load(t);
    }
  }, []);

  const problem = invite ? passwordProblem(password, invite.email) : "";
  const mismatch = confirm && confirm !== password ? "The passwords do not match." : "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (problem || mismatch || !confirm) return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ token?: string; user: SessionUser }>("/auth/invitations/accept", { body: { token, password } });
      setSession(r);
      router.replace(homeFor(r.user.role));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (!invite) {
    return (
      <AuthLayout heading="Accept an invitation" subtitle="Open the link in the email from your firm's administrator, or paste the link here.">
        <form onSubmit={(e) => { e.preventDefault(); const m = pasted.match(/token=([^&\s]+)/); load(m ? m[1] : pasted.trim()); }} className="space-y-4">
          <Field label="Invitation link"><input className={inputClass} value={pasted} onChange={(e) => setPasted(e.target.value)} autoComplete="off" /></Field>
          {lookup && <ErrorNote message={lookup} />}
          <Button type="submit" className="w-full" disabled={!pasted.trim()}>Continue</Button>
        </form>
        <p className="mt-6 text-center text-sm text-ink-2">Already joined? <Link prefetch={false} href="/login/?as=advisor" className="font-medium text-brand hover:underline">Advisor sign in</Link></p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout heading={`Join ${invite.firm}`} subtitle={`${invite.name}, you are invited as ${invite.role === "adviser" ? "an adviser" : "a compliance officer"}. Choose a password to finish.`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label="Work email"><input className={inputClass} value={invite.email} readOnly autoComplete="username" /></Field>
        <PasswordInput id="invite-password" label="Password" value={password} onChange={setPassword} autoComplete="new-password" rules error={submitted ? problem : undefined} />
        <PasswordInput id="invite-confirm" label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password"
          error={submitted ? (mismatch || (!confirm ? "Type the password again." : undefined)) : undefined} />
        {error && <ErrorNote message={error} />}
        <Button type="submit" size="lg" className="w-full" busy={busy}>Join and sign in</Button>
      </form>
    </AuthLayout>
  );
}
