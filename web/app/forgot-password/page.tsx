"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthLayout, SandboxMail } from "@/components/auth";
import { Button, ErrorNote, Field, inputClass } from "@/components/ui";
import { api } from "@/lib/api";

interface ForgotResponse {
  message: string;
  sandbox_message?: { to: string; subject: string; body: string };
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<ForgotResponse | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setDone(await api<ForgotResponse>("/auth/password/forgot", { body: { email } }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout heading="Reset your password" subtitle="We will email you a link to choose a new one.">
      {done ? (
        <div className="space-y-3">
          <p role="status" className="rounded-lg bg-surface-2 p-3 text-sm">{done.message}</p>
          {done.sandbox_message ? <SandboxMail message={done.sandbox_message} /> : (
            <p className="text-sm text-ink-3">
              Open the email from Advisly and use its button. If it is not in your inbox within a few minutes, check
              your spam folder. Asking again sends a new link and the old one stops working.
            </p>
          )}
          <button type="button" onClick={() => setDone(null)} className="text-sm font-medium text-brand hover:underline">
            Use a different email
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><input className={inputClass} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus /></Field>
          {error && <ErrorNote message={error} />}
          <Button type="submit" className="w-full" busy={busy}>Send reset link</Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link prefetch={false} href="/login/" className="font-medium text-brand hover:underline">Back to sign in</Link></p>
    </AuthLayout>
  );
}
