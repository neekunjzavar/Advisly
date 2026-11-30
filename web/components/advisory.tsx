"use client";
import { CircleCheck, CircleDashed, Lock, MessageCircle, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LegsTable, type Leg, type Proposal } from "./portfolio";
import { Badge, Button, Card, Empty, ErrorNote, Loading, Table, Td } from "./ui";
import { api, loginUrl } from "@/lib/api";
import { cn, dateTime, pct, rupees, title } from "@/lib/utils";

// --- Types -------------------------------------------------------------------------------------------

export interface Assignment {
  id: string;
  status: "requested" | "active" | "declined" | "withdrawn" | "ended";
  message: string;
  requested_at: string;
  responded_at: string | null;
  ended_at: string | null;
  end_reason: string;
  adviser: { id: string; name: string; firm: string; sebi_reg_no: string; clients: number; experience_years: number | null; on_advisly_since: string };
  client?: { id: string; display_name: string; category: string; stage: string };
  will_see?: string[];
  stale?: boolean;
}

export interface Impact {
  before: Record<string, number>;
  after: Record<string, number>;
  total_value: number;
  bands: Record<string, { target: number; low: number; high: number }> | null;
  drift_before?: boolean;
  drift_after?: boolean;
  suitability_problems?: string[];
  holdings_problems?: string[];
  estimated_tax: number;
  estimated_exit_loads: number;
  estimates_note: string;
}

export interface Recommendation extends Proposal {
  origin: string;
  rationale: string;
  risks: string;
  assumptions: string;
  version: number;
  published_at: string | null;
  client_response: string;
  impact?: Impact | null;
  versions?: { version: number; published_by: string; published_at: string; sha256: string }[];
  messages?: { id: string; author: string; role: string; body: string; created_at: string }[];
  published_by?: string | null;
  can_respond?: boolean;
}

export interface ClientCard {
  id: string;
  name: string;
  category: string;
  status: string;
  stage: string;
  value: number;
  risk_category: string | null;
  attention: string[];
}

// --- Status --------------------------------------------------------------------------------------------

const ASSIGNMENT: Record<string, { label: string; tone: "good" | "warning" | "neutral" | "critical" | "info" }> = {
  requested: { label: "Requested", tone: "warning" },
  active: { label: "Active", tone: "good" },
  declined: { label: "Declined", tone: "neutral" },
  withdrawn: { label: "Cancelled by client", tone: "neutral" },
  ended: { label: "Ended", tone: "neutral" },
};

export function AssignmentBadge({ status }: { status: string }) {
  const s = ASSIGNMENT[status] ?? { label: title(status), tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

const REC: Record<string, { label: string; tone: "good" | "warning" | "neutral" | "critical" | "info" }> = {
  proposed: { label: "Draft", tone: "neutral" },
  being_revised: { label: "Being revised", tone: "warning" },
  adviser_approved: { label: "Waiting for client", tone: "warning" },
  client_confirmed: { label: "Approved", tone: "good" },
  executed: { label: "Approved and carried out", tone: "good" },
  blocked: { label: "Approved, stopped by checks", tone: "critical" },
  routing_failed: { label: "Approved, not yet carried out", tone: "critical" },
  rejected: { label: "Declined", tone: "neutral" },
  superseded: { label: "Replaced", tone: "neutral" },
};

export function RecommendationBadge({ rec }: { rec: Pick<Recommendation, "status" | "client_response"> }) {
  if (rec.status === "adviser_approved" && rec.client_response === "question") return <Badge tone="info">Client asked a question</Badge>;
  const s = REC[rec.status] ?? { label: title(rec.status), tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

// --- Page states ------------------------------------------------------------------------------------

/** Loading, permission-denied, signed-out and error states for a page that loads one thing. */
export function PageState({ loading, error, status, children }: { loading: boolean; error: string | null; status?: number | null; children: ReactNode }) {
  if (error && status === 403) return <PermissionDenied message={error} />;
  if (error && status === 404) return <Card><Empty icon={CircleDashed}>This record does not exist, or you cannot see it.</Empty></Card>;
  if (error) return <ErrorNote message={error} />;
  if (loading) return <Loading />;
  return <>{children}</>;
}

export function PermissionDenied({ message }: { message?: string }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-surface-2 text-ink-3" aria-hidden><Lock className="size-5" /></span>
        <p className="font-medium">You do not have access to this</p>
        <p className="max-w-md text-sm text-ink-3">{message ?? "Your access may have ended. Ask your firm's administrator if you think this is wrong."}</p>
        <div className="mt-2 flex gap-2">
          <Link prefetch={false} href="/advisor/" className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2">Go to dashboard</Link>
          <Link prefetch={false} href="/advisor/clients/" className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2">My clients</Link>
        </div>
      </div>
    </Card>
  );
}

// --- Impact -----------------------------------------------------------------------------------------

const CLASSES = ["equity", "debt", "alternatives", "cash"];

export function ImpactPanel({ impact }: { impact: Impact | null | undefined }) {
  if (!impact) return <p className="text-sm text-ink-3">The estimate appears once the recommendation has at least one trade.</p>;
  // An empty estimate is a version published without one, not a portfolio of zeros.
  if (!impact.before) return <p className="text-sm text-ink-3">No estimate was recorded with this version.</p>;
  const problems = [...(impact.suitability_problems ?? []), ...(impact.holdings_problems ?? [])];
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-3">Estimates, not guarantees</p>
      <Table head={["Asset class", "Now", "After", "Target band"]} align={["left", "right", "right", "right"]} minWidth={420}>
        {CLASSES.map((k) => {
          const band = impact.bands?.[k];
          const after = impact.after?.[k] ?? 0;
          const outside = band && (after < band.low || after > band.high);
          return (
            <tr key={k}>
              <Td className="font-medium">{title(k)}</Td>
              <Td right>{pct(impact.before?.[k] ?? 0)}</Td>
              <Td right className={cn(outside && "text-[var(--critical-ink)]")}>{pct(after)}</Td>
              <Td right className="text-ink-3">{band ? `${band.low}–${band.high}%` : "No signed profile"}</Td>
            </tr>
          );
        })}
      </Table>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Estimated tax</dt><dd className="tabular font-semibold">{rupees(impact.estimated_tax)}</dd></div>
        <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Estimated exit loads</dt><dd className="tabular font-semibold">{rupees(impact.estimated_exit_loads)}</dd></div>
        <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Within risk bands after</dt><dd className="font-semibold">{impact.bands ? (impact.drift_after ? "No" : "Yes") : "Unknown"}</dd></div>
      </dl>
      {problems.length > 0 && <ErrorNote message={problems.join(" ")} />}
      <p className="text-xs text-ink-3">{impact.estimates_note}</p>
    </div>
  );
}

// --- The recommendation, as the client sees it --------------------------------------------------------

export function RecommendationBody({ rec }: { rec: Recommendation }) {
  return (
    <div className="space-y-5 text-sm">
      {rec.rationale && <Section heading="Why your adviser recommends this">{rec.rationale}</Section>}
      <div>
        <h3 className="mb-2 font-semibold">Suggested action</h3>
        {rec.legs.length ? <LegsTable legs={rec.legs as Leg[]} /> : <p className="text-ink-3">No trades.</p>}
      </div>
      {rec.client_note && <Section heading="In plain words">{rec.client_note}</Section>}
      <div className="grid gap-4 sm:grid-cols-2">
        {rec.risks && <Section heading="Material risks">{rec.risks}</Section>}
        {rec.assumptions && <Section heading="Assumptions">{rec.assumptions}</Section>}
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Expected effect on your portfolio</h3>
        <ImpactPanel impact={rec.impact} />
      </div>
      {rec.versions && rec.versions.length > 0 && (
        <p className="text-xs text-ink-3">
          Version {rec.versions[0].version}, published by {rec.versions[0].published_by} on {dateTime(rec.versions[0].published_at)}.
          Fingerprint {rec.versions[0].sha256.slice(0, 12)}.
        </p>
      )}
    </div>
  );
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 font-semibold">{heading}</h3>
      <p className="whitespace-pre-line leading-relaxed text-ink-2">{children}</p>
    </div>
  );
}

export function MessageThread({ rec, onChange, canWrite }: { rec: Recommendation; onChange: (r: Recommendation) => void; canWrite: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      onChange(await api<Recommendation>(`/recommendations/${rec.id}/messages`, { body: { body: text } }));
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const messages = rec.messages ?? [];
  return (
    <Card title="Questions" icon={MessageCircle}>
      {messages.length === 0 && <p className="pb-2 text-sm text-ink-3">No questions yet.</p>}
      <ol className="space-y-3 pb-3">
        {messages.map((m) => (
          <li key={m.id} className={cn("max-w-[85%] rounded-lg px-3 py-2 text-sm", m.role === "client" ? "bg-surface-2" : "ml-auto bg-brand-soft")}>
            <p className="text-xs text-ink-3">{m.author} · {dateTime(m.created_at)}</p>
            <p className="whitespace-pre-line">{m.body}</p>
          </li>
        ))}
      </ol>
      {canWrite && (
        <div className="flex items-end gap-2">
          <label className="sr-only" htmlFor={`msg-${rec.id}`}>Your message</label>
          <textarea id={`msg-${rec.id}`} rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
            className="min-h-[44px] flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm" placeholder="Write a question or reply" />
          <Button onClick={send} busy={busy} disabled={text.trim().length < 2} icon={Send}>Send</Button>
        </div>
      )}
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
    </Card>
  );
}

// --- Autosave -----------------------------------------------------------------------------------------

export type SaveState = "idle" | "saving" | "saved" | "failed";

/** Saves a private draft to the server shortly after each change. Nothing is published or submitted. */
export function useAutosave<T>(target: { kind: string; ref_id: string; client_id: string } | null, value: T, section: string, enabled: boolean) {
  const [state, setState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const first = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ value, section });
  latest.current = { value, section };

  const save = useCallback(async () => {
    if (!target) return;
    setState("saving");
    try {
      const r = await api<{ updated_at: string }>("/drafts", { method: "PUT", body: { ...target, section: latest.current.section, payload: latest.current.value } });
      setSavedAt(r.updated_at);
      setState("saved");
    } catch (e) {
      setState("failed");
      if ((e as { status?: number }).status === 401) window.location.href = loginUrl();
    }
  }, [target]);

  useEffect(() => {
    if (!enabled || !target) return;
    if (first.current) {
      first.current = false;
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 900);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(value), section, enabled]);

  return { state, savedAt, retry: save };
}

export function SaveIndicator({ state, savedAt, onRetry }: { state: SaveState; savedAt: string | null; onRetry: () => void }) {
  if (state === "saving") return <span role="status" className="text-xs text-ink-3">Saving…</span>;
  if (state === "saved") return <span role="status" className="inline-flex items-center gap-1 text-xs text-ink-3"><CircleCheck className="size-3.5" aria-hidden />Saved {savedAt ? dateTime(savedAt) : ""}</span>;
  if (state === "failed") {
    return (
      <span role="alert" className="text-xs text-[var(--critical-ink)]">
        Save failed. <button onClick={onRetry} className="underline">Try again</button>
      </span>
    );
  }
  return <span className="text-xs text-ink-3">Changes save automatically as a private draft</span>;
}

export { Loading };
