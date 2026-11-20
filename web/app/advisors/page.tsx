"use client";
import { Handshake, LockKeyhole, MailCheck, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { AuthLayout } from "@/components/auth";

const POINTS = [
  { Icon: MailCheck, heading: "The firm approves every adviser", text: "Apply with your NISM certificates, or accept your administrator's invitation. Opening a client account never gives adviser access." },
  { Icon: Handshake, heading: "Clients choose you", text: "Clients pick their adviser and ask you. You see their records only after you accept, and only while you are their adviser." },
  { Icon: ShieldCheck, heading: "You publish, they decide", text: "You review proposals, explain them and publish. Nothing is traded unless the client approves and every rule check passes." },
  { Icon: LockKeyhole, heading: "Every step is recorded", text: "Requests, publications and responses go into a tamper-evident audit trail." },
];

export default function AdvisorsPage() {
  return (
    <AuthLayout heading="For advisers" subtitle="Advisly helps SEBI-registered investment advisers serve clients who chose them.">
      <ul className="space-y-4">
        {POINTS.map(({ Icon, heading, text }) => (
          <li key={heading} className="flex gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden><Icon className="size-4" /></span>
            <div className="text-sm"><p className="font-medium">{heading}</p><p className="text-ink-2">{text}</p></div>
          </li>
        ))}
      </ul>
      <div className="mt-8 grid gap-2 sm:grid-cols-2">
        <Link prefetch={false} href="/login/?as=advisor" className="rounded-lg btn-primary font-semibold px-4 py-2.5 text-center text-sm font-medium text-brand-ink shadow-card hover:bg-brand-strong">Advisor sign in</Link>
        <Link prefetch={false} href="/advisors/apply/" className="rounded-lg border border-line px-4 py-2.5 text-center text-sm font-medium hover:bg-surface-2">Apply to join</Link>
      </div>
      <p className="mt-3 text-center text-sm text-ink-2">Invited by your firm? <Link prefetch={false} href="/advisors/invite/" className="font-medium text-brand hover:underline">Accept an invitation</Link></p>
      <p className="mt-6 text-center text-sm text-ink-2">Looking for your own account? <Link prefetch={false} href="/login/?as=client" className="font-medium text-brand hover:underline">Client sign in</Link></p>
    </AuthLayout>
  );
}
