"use client";
import { LockKeyhole, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PasswordInput, passwordProblem } from "@/components/auth";
import { Button, Card, ErrorNote, PageHeader } from "@/components/ui";
import { api, getUser, setSession, type SessionUser } from "@/lib/api";

export default function AccountPage() {
  const user = getUser();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const problem = passwordProblem(next, user?.email);
  const mismatch = !confirm ? "Type the new password again." : confirm !== next ? "The passwords do not match." : "";
  const same = next && next === current ? "Choose a password different from your current one." : "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!current || problem || mismatch || same) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const r = await api<{ token?: string; user: SessionUser }>("/auth/password/change", { body: { current_password: current, new_password: next } });
      setSession(r);
      setCurrent("");
      setNext("");
      setConfirm("");
      setSubmitted(false);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Account" subtitle="Your sign-in details." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Profile" icon={UserRound}>
          <dl className="grid grid-cols-[100px_1fr] gap-y-2 text-sm">
            <dt className="text-ink-3">Name</dt><dd className="font-medium">{user?.name}</dd>
            <dt className="text-ink-3">Email</dt><dd className="font-medium">{user?.email}</dd>
            <dt className="text-ink-3">Role</dt><dd className="font-medium capitalize">{user?.role}</dd>
          </dl>
        </Card>
        <Card title="Change password" icon={LockKeyhole} description="Other sessions on your account will be signed out.">
          <form onSubmit={submit} noValidate className="max-w-md space-y-3">
            <PasswordInput id="account-current" label="Current password" value={current} onChange={setCurrent} autoComplete="current-password"
              error={submitted && !current ? "Enter your current password." : undefined} />
            <PasswordInput id="account-new" label="New password" value={next} onChange={setNext} autoComplete="new-password" rules
              error={submitted ? problem || same : undefined} />
            <PasswordInput id="account-confirm" label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password"
              error={submitted ? mismatch : undefined} />
            {error && <ErrorNote message={error} />}
            {saved && <p role="status" className="text-sm text-[var(--good-ink)]">Password changed.</p>}
            <Button type="submit" busy={busy}>Change password</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
