"use client";
import { MessageSquareWarning, RefreshCw, Siren } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageState } from "@/components/advisory";
import { Badge, Button, Card, Empty, ErrorNote, Notice, PageHeader, StatusBadge, inputClass } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { day } from "@/lib/utils";

interface Grievance {
  id: string; scores_ref: string; client_id: string; client_name: string; text: string; category: string; severity: string;
  route_to: string; status: string; draft_atr: string; received_on: string; due_on: string; filed_on: string | null;
}
interface Data {
  atr_days: number;
  feed: string;
  grievances: Grievance[];
  alerts: { id: string; code: string; severity: string; message: string; client_id: string; client_name: string }[];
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
  const filed = g.status === "atr_filed";
  return (
    <li className="py-4 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <Link prefetch={false} href={`/advisor/client/?id=${g.client_id}`} className="font-medium hover:underline">{g.client_name}</Link>
        <span className="mono text-xs text-ink-3">{g.scores_ref}</span>
        <Badge>{g.category}</Badge>
        <Badge>Routed to {g.route_to}</Badge>
        <StatusBadge status={g.severity} />
        <StatusBadge status={g.status} />
        <span className={`ml-auto text-xs ${!filed && left <= 5 ? "text-critical" : "text-ink-3"}`}>
          {filed ? `Filed ${g.filed_on ? day(g.filed_on) : ""}` : `Due ${day(g.due_on)} (${left} days left)`}
        </span>
      </div>
      <p className="mt-2 text-sm">{g.text}</p>
      {filed ? (
        <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">{g.draft_atr}</pre>
      ) : (
        <>
          <label className="mt-3 block text-[13px] font-medium" htmlFor={`atr-${g.id}`}>Action Taken Report. The agent drafted the neutral summary; you write the facts, the records you reviewed and the action taken.</label>
          <textarea id={`atr-${g.id}`} rows={7} className={`${inputClass} mt-1`} value={text} onChange={(e) => setText(e.target.value)} />
          {error && <div className="mt-2"><ErrorNote message={error} /></div>}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={file} busy={busy}>File with SCORES</Button>
            <Link prefetch={false} href={`/advisor/audit/?client=${g.client_id}`} className="text-sm text-brand hover:underline">Open this client&apos;s audit trail</Link>
          </div>
        </>
      )}
    </li>
  );
}

export default function AdvisorGrievances() {
  const { data, error, status, loading, reload } = useApi<Data>("/advisor/grievances");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const sync = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api<{ new: number; clients: number }>("/advisor/grievances/sync", { method: "POST" });
      setNote(r.clients === 0 ? "You have no active clients, so there is nothing to pull."
        : r.new ? `${r.new} new complaint pulled, classified and routed. A draft report is ready for you to complete.` : "No new complaints.");
      await reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageState loading={loading || !data} error={error} status={status}>
      {data && (
        <>
          <PageHeader title="Grievances" subtitle={`Complaints your clients raise on SEBI's SCORES system. The agent captures, classifies and routes each one and drafts the report; you complete and file it within ${data.atr_days} days.`}
            action={<Button icon={RefreshCw} onClick={sync} busy={busy}>Sync SCORES</Button>} />
          {note && <Notice>{note}</Notice>}
          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <Card title="Complaints from my clients" icon={MessageSquareWarning} description={data.feed}>
              {data.grievances.length === 0 ? <Empty icon={MessageSquareWarning}>No complaints. Sync SCORES to check for new ones.</Empty> : (
                <ul className="divide-y divide-line">{data.grievances.map((g) => <GrievanceCard key={`${g.id}-${g.status}`} g={g} onDone={reload} />)}</ul>
              )}
            </Card>
            <Card title="Open compliance alerts" icon={Siren} description="Raised by the compliance sentinel on your clients">
              {data.alerts.length === 0 ? <Empty>No open alerts on your clients.</Empty> : (
                <ul className="divide-y divide-line pb-2">
                  {data.alerts.map((a) => (
                    <li key={a.id} className="flex items-start justify-between gap-3 py-2.5 text-sm first:pt-0">
                      <span><Link prefetch={false} href={`/advisor/client/?id=${a.client_id}`} className="font-medium hover:underline">{a.client_name}</Link>
                        <span className="block text-ink-2">{a.message}</span></span>
                      <StatusBadge status={a.severity} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </PageState>
  );
}
