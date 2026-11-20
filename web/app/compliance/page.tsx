"use client";
import { BookCheck, MessageSquareWarning, Siren } from "lucide-react";
import { useState } from "react";
import { KycReviewQueue } from "@/components/kyc";
import { Badge, Button, Card, Empty, ErrorNote, inputClass, Loading, PageHeader, StatusBadge } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { day } from "@/lib/utils";

interface Alert {
  id: string;
  code: string;
  severity: string;
  message: string;
}

interface Grievance {
  id: string;
  scores_ref: string;
  text: string;
  category: string;
  severity: string;
  route_to: string;
  status: string;
  draft_atr: string;
  due_on: string;
}

function daysLeft(date: string) {
  return Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);
}

function GrievanceCard({ g, onDone }: { g: Grievance; onDone: () => void }) {
  const [text, setText] = useState(g.draft_atr);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/grievances/${g.id}/file-atr`, { body: { text } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const left = daysLeft(g.due_on);
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mono text-xs text-ink-3">{g.scores_ref}</span>
        <Badge>{g.category}</Badge>
        <Badge>Routed to {g.route_to}</Badge>
        <StatusBadge status={g.status} />
        {g.status !== "atr_filed" && <span className="ml-auto text-xs text-ink-3">Due {day(g.due_on)} ({left} days left)</span>}
      </div>
      <p className="mt-2 text-sm">{g.text}</p>
      {g.status !== "atr_filed" && (
        <>
          <label className="mt-3 block text-[13px] font-medium" htmlFor={`atr-${g.id}`}>Action Taken Report, drafted by the agent. A person must complete and file it.</label>
          <textarea id={`atr-${g.id}`} rows={3} className={`${inputClass} mt-1`} value={text} onChange={(e) => setText(e.target.value)} />
          {error && <div className="mt-2"><ErrorNote message={error} /></div>}
          <Button variant="secondary" className="mt-2" onClick={file} busy={busy}>File with SCORES</Button>
        </>
      )}
    </li>
  );
}

export default function CompliancePage() {
  const { data: alerts, error, loading, reload } = useApi<Alert[]>("/alerts");
  const { data: grievances, reload: reloadGrievances } = useApi<Grievance[]>("/grievances");
  const { data: pack } = useApi("/rule-packs/current");
  const [busy, setBusy] = useState("");

  const run = async (agent: string) => {
    setBusy(agent);
    try {
      await api(`/agents/${agent}/run`, { method: "POST" });
      await Promise.all([reload(), reloadGrievances()]);
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <PageHeader
        title="Compliance"
        subtitle="The sentinel watches obligations continuously. People resolve what it raises."
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => run("grievance")} busy={busy === "grievance"}>Sync SCORES</Button>
            <Button onClick={() => run("sentinel")} busy={busy === "sentinel"}>Run sentinel</Button>
          </div>
        }
      />
      {error && <ErrorNote message={error} />}
      {loading && !alerts && <Loading />}
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-4">
          <KycReviewQueue />
          <Card title="Open alerts" icon={Siren}>
            {!alerts?.length ? <Empty>No open alerts. Run the sentinel to check.</Empty> : (
              <ul className="divide-y divide-line">
                {alerts.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
                    <span>{a.message}</span>
                    <StatusBadge status={a.severity} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Grievances" icon={MessageSquareWarning} description="Sandbox feed. The 21-day clock starts on receipt">
            {!grievances?.length ? <Empty>No complaints. Sync SCORES to pull one.</Empty> : (
              <ul className="divide-y divide-line">{grievances.map((g) => <GrievanceCard key={g.id} g={g} onDone={reloadGrievances} />)}</ul>
            )}
          </Card>
        </div>
        {pack && (
          <Card title="Rule pack in force" icon={BookCheck} description={pack.id}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Fixed fee limit</dt><dd className="tabular">₹{pack.flat_cap_rupees.toLocaleString("en-IN")} / family / year</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">AUA fee limit</dt><dd className="tabular">{pack.aua_cap_pct}% / family / year</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Advance fee</dt><dd className="tabular">{pack.advance_fee_max_months} months</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">Record retention</dt><dd className="tabular">{pack.retention_years} years</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-ink-3">ATR deadline</dt><dd className="tabular">{pack.atr_days} days</dd></div>
            </dl>
            <p className="mt-4 text-xs text-ink-3">Limits are versioned data with citations. Have a compliance professional review them before production use.</p>
          </Card>
        )}
      </div>
    </>
  );
}
