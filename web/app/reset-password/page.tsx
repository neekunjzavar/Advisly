"use client";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AuthLayout, PasswordInput, passwordProblem } from "@/components/auth";
import { Button, ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";

interface ResetDone {
  message: string;
  portal: "client" | "advisor";
}

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null | undefined>(undefined); // undefined until the address is read
  // null while checking; the link is checked before anyone types a new password.
  const [valid, setValid] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [done, setDone] = useState<ResetDone | null>(null);
  const problem = passwordProblem(password);
  const mismatch = !confirm ? "Type the password again." : confirm !== password ? "The passwords do not match." : "";

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  useEffect(() => {
    if (token === undefined) return;
    if (!token) return setValid(false);
    api<{ valid: boolean }>("/auth/password/reset/check", { body: { token } })
      .then((r) => setValid(r.valid))
      .catch(() => setValid(true)); // let the save itself report the problem
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (problem || mismatch || !token) return;
    setBusy(true);
    setError("");
    try {
      setDone(await api<ResetDone>("/auth/password/reset", { body: { token, password } }));
      // The link has done its job; take it out of the address bar and history.
      window.history.replaceState(null, "", "/reset-password/");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (done) {
    const signIn = done.portal === "advisor" ? "/login/?as=advisor" : "/login/";
    return (
      <AuthLayout heading="Password changed" subtitle="Every device that was signed in to your account has been signed out.">
        <div role="status" className="flex items-start gap-3 rounded-lg bg-surface-2 p-4 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-good" aria-hidden />
          <p>{done.message} We have also emailed you to confirm the change.</p>
        </div>
        <Button className="mt-6 w-full" onClick={() => router.push(signIn)}>Go to sign in</Button>
      </AuthLayout>
    );
  }

  if (valid === false) {
    return (
      <AuthLayout heading="This link can't be used" subtitle="Reset links work once, for 30 minutes, and only the newest one works.">
        <ErrorNote message={token ? "This reset link has expired or was already used." : "This page needs the link from your email."} />
        <Button className="mt-6 w-full" onClick={() => router.push("/forgot-password/")}>Send me a new link</Button>
        <p className="mt-6 text-center text-sm"><Link prefetch={false} href="/login/" className="font-medium text-brand hover:underline">Back to sign in</Link></p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout heading="Choose a new password" subtitle="After saving, every device signed in to your account is signed out.">
      <form onSubmit={submit} noValidate className="space-y-4">
        <PasswordInput id="reset-password" label="New password" value={password} onChange={setPassword} autoComplete="new-password" rules
          error={submitted ? problem : undefined} />
        <PasswordInput id="reset-confirm" label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password"
          error={submitted || (confirm && confirm.length >= password.length) ? mismatch : undefined} />
        {error && <ErrorNote message={error} />}
        <Button type="submit" className="w-full" busy={busy} disabled={valid === null}>Save new password</Button>
      </form>
      <p className="mt-6 text-center text-sm"><Link prefetch={false} href="/forgot-password/" className="font-medium text-brand hover:underline">Ask for a new link</Link></p>
    </AuthLayout>
  );
}
