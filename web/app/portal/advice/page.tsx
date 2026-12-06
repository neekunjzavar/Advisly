"use client";
import { Inbox, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { type MyAdvisor } from "@/components/adviser-requests";
import { MessageThread, PageState, RecommendationBadge, RecommendationBody, type Recommendation } from "@/components/advisory";
import { Button, Card, Empty, ErrorNote, Notice, PageHeader, inputClass } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { cn, dateTime } from "@/lib/utils";

function Respond({ rec, onDone }: { rec: Recommendation; onDone: (r: Recommendation, note: string) => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [blocked, setBlocked] = useState<string[] | null>(null);

  const approve = async () => {
    setBusy("approve");
    setError("");
    try {
      // The same confirmation and safety checks as any trade: the gatekeeper runs again now.
      const r = await api(`/proposals/${rec.id}/confirm`, { method: "POST" });
      if (r.status === "blocked") setBlocked(r.proposal.gate_result.checks.filter((c: { passed: boolean }) => !c.passed).map((c: { detail: string }) => c.detail));
      else if (r.status !== "executed") setError("We could not reach the execution venue. Nothing was traded. Please try again later.");
      onDone({ ...rec, ...r.proposal, can_respond: false }, r.status === "executed" ? "Approved and carried out." : "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const decline = async () => {
    setBusy("decline");
    setError("");
    try {
      const r = await api(`/proposals/${rec.id}/reject`, { body: { reason } });
      onDone({ ...rec, ...r, can_respond: false }, "You declined this recommendation. Your adviser has been told.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (blocked) {
    return (
      <div className="rounded-lg border border-[color-mix(in_srgb,var(--critical-ink)_30%,transparent)] p-3 text-sm">
        <p className="flex items-center gap-1.5 font-medium"><ShieldAlert className="size-4 text-[var(--critical-ink)]" aria-hidden />Nothing was traded. These checks did not pass:</p>
        <ul className="mt-1 list-disc pl-5 text-ink-2">{blocked.map((b) => <li key={b}>{b}</li>)}</ul>
        <p className="mt-2 text-ink-2">Your adviser has been told.</p>
      </div>
    );
  }
  if (!rec.can_respond) return null;
  return (
    <div className="space-y-3 rounded-lg border border-brand-line bg-brand-soft/40 p-4">
      <p className="text-sm font-medium">Your decision</p>
      {!declining ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={approve} busy={busy === "approve"} disabled={!!busy}>Approve</Button>
          <Button variant="secondary" onClick={() => setDeclining(true)} disabled={!!busy}>Decline</Button>
          <a href="#questions" className="inline-flex items-center rounded-lg px-3 text-sm text-brand hover:underline">Ask a question first</a>
        </div>
      ) : (
        <div>
          <label htmlFor="decline-reason" className="text-sm">Tell your adviser why (optional but helpful)</label>
          <input id="decline-reason" className={`${inputClass} mt-1`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" busy={busy === "decline"} onClick={decline}>Decline</Button>
            <Button variant="ghost" onClick={() => setDeclining(false)}>Back</Button>
          </div>
        </div>
      )}
      <p className="text-xs text-ink-3">Approving asks the platform to carry out these trades after its compliance checks pass. Execution is optional: you may act through anyone else instead. Investments carry market risk.</p>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

export default function AdvicePage() {
  const { data, error, status, loading, setData } = useApi<Recommendation[]>("/me/advice", { live: true });
  const { data: my } = useApi<MyAdvisor>("/me/advisor");
  const adviser = my?.active?.adviser.name;
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState("");

  // The open recommendation is part of the address, so a refresh or a notification reopens it.
  useEffect(() => setSelected(new URLSearchParams(window.location.search).get("id")), []);
  useEffect(() => {
    if (!selected && data?.length) setSelected(data[0].id);
  }, [data, selected]);
  const open = (id: string) => {
    setSelected(id);
    setNote("");
    window.history.replaceState(null, "", `?id=${id}`);
  };
  const current = data?.find((r) => r.id === selected) ?? null;
  const replace = (r: Recommendation, n = "") => {
    setData((rows) => rows?.map((x) => (x.id === r.id ? { ...x, ...r } : x)) ?? null);
    if (n) setNote(n);
  };

  return (
    <>
      <PageHeader title="Advice" subtitle="Recommendations your adviser has published to you. Nothing happens unless you approve." />
      <PageState loading={loading && !data} error={error} status={status}>
        {data?.length === 0 ? (
          <Card><Empty icon={Inbox} action={<Link prefetch={false} href="/portal/advisor/" className="text-sm font-medium text-brand hover:underline">My adviser</Link>}>
            {adviser ? `No advice yet. When ${adviser} publishes a recommendation to you, it arrives here.`
              : "No advice yet. Once you have an adviser, their recommendations arrive here."}
          </Empty></Card>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            <nav aria-label="Recommendations">
              <ul className="space-y-1.5">
                {data?.map((r) => (
                  <li key={r.id}>
                    <button onClick={() => open(r.id)} aria-current={r.id === selected ? "true" : undefined}
                      className={cn("w-full rounded-lg border px-3 py-2.5 text-left text-sm", r.id === selected ? "border-brand-line bg-brand-soft/50" : "border-line bg-surface hover:bg-surface-2")}>
                      <p className="font-medium">{r.summary}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-3">{dateTime(r.published_at ?? r.created_at)} <RecommendationBadge rec={r} /></p>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
            {current && (
              <div className="space-y-4">
                {note && <Notice tone="good">{note}</Notice>}
                <Card title={current.summary} description={current.published_by ? `From ${current.published_by}` : undefined} action={<RecommendationBadge rec={current} />}>
                  <div className="space-y-5 pb-4">
                    {current.status === "being_revised" && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm">Your adviser is revising this. You will be notified when the new version is ready.</p>}
                    <RecommendationBody rec={current} />
                    <Respond rec={current} onDone={replace} />
                  </div>
                </Card>
                <div id="questions"><MessageThread rec={current} onChange={(r) => replace(r)} canWrite={current.status === "adviser_approved"} /></div>
              </div>
            )}
          </div>
        )}
      </PageState>
    </>
  );
}
