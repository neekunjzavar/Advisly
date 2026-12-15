"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "@/components/brand";
import { ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";

export type LegalFacts = {
  terms_version: string;
  privacy_version: string;
  effective_date: string;
  sandbox: boolean;
  firm: { name: string; sebi_reg_no: string; grievance_email: string; privacy_email: string };
  rules: { pack: string; fee_flat_cap_rupees: number; fee_aua_cap_pct: number; grievance_days: number; record_retention_years: number; risk_review_months: number };
  ai: { provider: "anthropic" | "google" | "self_hosted" | "none"; where: string; cross_border: boolean; summary: string };
  data_region: string;
  email_delivery: "smtp" | "sandbox";
};

export function useLegalFacts() {
  const [facts, setFacts] = useState<LegalFacts | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<LegalFacts>("/legal").then(setFacts).catch((e) => setError((e as Error).message));
  }, []);
  return { facts, error };
}

export const rupees = (n: number) => "₹" + n.toLocaleString("en-IN");

/** The shared frame for the Terms of Service and the Privacy Notice. */
export function LegalPage({ title, version, children, other }: {
  title: string; version: (f: LegalFacts) => string; other: { href: string; label: string };
  children: (f: LegalFacts) => ReactNode;
}) {
  const { facts, error } = useLegalFacts();
  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link prefetch={false} href="/login/" className="rounded-lg"><Logo /></Link>
          <nav className="flex gap-4 text-sm">
            <Link prefetch={false} href={other.href} className="text-ink-2 hover:text-ink hover:underline">{other.label}</Link>
            <Link prefetch={false} href="/signup/" className="font-medium text-brand hover:underline">Open an account</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="page-title text-[38px] leading-[1.08]">{title}</h1>
        <div className="double-rule mt-4" aria-hidden />
        {error && <div className="mt-6"><ErrorNote message={`Could not load this document: ${error}`} /></div>}
        {!facts && !error && <p className="mt-6 text-sm text-ink-3">Loading…</p>}
        {facts && (
          <>
            <p className="mt-2 text-sm text-ink-3">Version {version(facts)} · In effect from {facts.effective_date} · {facts.firm.name}</p>
            {facts.sandbox && (
              <div className="mt-6 rounded-xl border border-dashed border-line-strong bg-surface p-4 text-sm text-ink-2">
                <p className="font-medium text-ink">Sandbox document</p>
                <p className="mt-1">
                  {facts.firm.name} is a fictional firm and its SEBI registration number is not real. This document
                  accurately describes how this software handles your account and your data. A real adviser must have
                  it reviewed by its own lawyers before using it.
                </p>
              </div>
            )}
            <div className="legal mt-8 space-y-8 text-[15px] leading-relaxed text-ink-2">{children(facts)}</div>
          </>
        )}
      </main>
    </div>
  );
}

export function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section id={`s${n}`} className="scroll-mt-6">
      <h2 className="text-lg font-semibold tracking-tight text-ink">{n}. {title}</h2>
      <div className="mt-2 space-y-3">{children}</div>
    </section>
  );
}

export function List({ items }: { items: ReactNode[] }) {
  return <ul className="list-disc space-y-1.5 pl-5">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>;
}

export function Mail({ to }: { to: string }) {
  return <a href={`mailto:${to}`} className="font-medium text-brand underline underline-offset-2">{to}</a>;
}

export function External({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-2">{children}</a>;
}
