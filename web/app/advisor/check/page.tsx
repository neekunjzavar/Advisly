"use client";
import { CircleCheck, FilePlus2, Radar, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DriftBands, type DriftRow } from "@/components/charts";
import { LegsTable, type Leg } from "@/components/portfolio";
import { Badge, Button, Card, Empty, ErrorNote, PageHeader, inputClass } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, pct, rupees } from "@/lib/utils";

interface Finding {
  client: { id: string; name: string };
  outcome: "suggestion" | "no_trades" | "open_proposal" | "in_band" | "no_profile" | "no_holdings";
  note: string;
  drift?: { rows: DriftRow[]; breached: boolean; max_abs_drift: number };
  category?: string;
  total_value?: number;
  legs?: Leg[];
  summary?: string;
  estimated_tax?: number;
  after?: Record<string, number>;
  uncurable?: string[];
  low_research_holdings?: { code: string; name: string; research_score: number }[];
  proposal_id?: string;
}
interface Scan { checked_at: string; prices: string; results: Finding[] }

const LABEL: Record<Finding["outcome"], { text: string; tone: "warning" | "good" | "neutral" | "critical" | "info" }> = {
  suggestion: { text: "Outside bands: basket suggested", tone: "warning" },
  no_trades: { text: "Outside bands: needs your judgement", tone: "critical" },
  open_proposal: { text: "Rebalance already open", tone: "info" },
  in_band: { text: "Within bands", tone: "good" },
  no_profile: { text: "No signed risk profile", tone: "neutral" },
  no_holdings: { text: "No holdings", tone: "neutral" },
};

function Result({ f, onDismissed }: { f: Finding; onDismissed: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const label = LABEL[f.outcome];

  const accept = async () => {
    setBusy("accept");
    setError("");
    try {
      const r = await api<{ id: string }>(`/advisor/clients/${f.client.id}/rebalance/accept`, { method: "POST" });
      router.push(`/advisor/recommendation/?id=${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  const dismiss = async () => {
    setBusy("dismiss");
    setError("");
    try {
      await api(`/advisor/clients/${f.client.id}/rebalance/dismiss`, { body: { reason } });
      onDismissed();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };

  return (
    <Card title={<Link prefetch={false} href={`/advisor/client/?id=${f.client.id}&tab=portfolio`} className="hover:underline">{f.client.name}</Link>}
      description={f.category ? `${f.category} · ${rupees(f.total_value)}` : undefined} action={<Badge tone={label.tone}>{label.text}</Badge>}>
      <div className="space-y-4 pb-4 text-sm">
        <p className="text-ink-2">{f.note}</p>
        {f.drift && (f.outcome === "suggestion" || f.outcome === "no_trades" || f.outcome === "open_proposal") && (
          <div>
            <h3 className="mb-2 font-semibold">Position against the agreed bands</h3>
            <DriftBands rows={f.drift.rows} />
          </div>
        )}
        {f.outcome === "suggestion" && f.legs && (
          <>
            <div>
              <h3 className="mb-2 font-semibold">Suggested basket</h3>
              <LegsTable legs={f.legs} />
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Estimated tax</dt><dd className="tabular font-semibold">{rupees(f.estimated_tax)}</dd></div>
              {Object.entries(f.after ?? {}).filter(([k]) => k !== "cash").map(([k, v]) => (
                <div key={k} className="rounded-lg border border-line p-3"><dt className="capitalize text-ink-3">{k} after</dt><dd className="tabular font-semibold">{pct(v)}</dd></div>
              ))}
            </dl>
            {!!f.uncurable?.length && <p className="rounded-lg bg-warning-soft px-3 py-2 text-warning">{f.summary}</p>}
            {!!f.low_research_holdings?.length && (
              <p className="text-ink-2">Weak research scores: {f.low_research_holdings.map((h) => `${h.name} (${h.research_score})`).join(", ")}.</p>
            )}
            <p className="text-xs text-ink-3">Estimates from today&apos;s simulated prices. Sells take the least-taxed units first. You can change every trade in the draft.</p>
            {!dismissing ? (
              <div className="flex flex-wrap gap-2">
                <Button icon={FilePlus2} busy={busy === "accept"} disabled={!!busy} onClick={accept}>Approve analysis and start a draft</Button>
                <Button variant="ghost" icon={X} disabled={!!busy} onClick={() => setDismissing(true)}>Not now</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[220px] flex-1">
                  <label htmlFor={`why-${f.client.id}`} className="text-xs text-ink-3">Why not (optional, kept in the audit trail)</label>
                  <input id={`why-${f.client.id}`} className={inputClass} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                <Button variant="secondary" busy={busy === "dismiss"} onClick={dismiss}>Dismiss</Button>
                <Button variant="ghost" onClick={() => setDismissing(false)}>Back</Button>
              </div>
            )}
          </>
        )}
        {f.outcome === "open_proposal" && f.proposal_id && (
          <Link prefetch={false} href={`/advisor/recommendation/?id=${f.proposal_id}`} className="font-medium text-brand hover:underline">Open the existing rebalance</Link>
        )}
        {f.outcome === "no_trades" && (
          <Link prefetch={false} href={`/advisor/client/?id=${f.client.id}`} className="font-medium text-brand hover:underline">Open the client to write your own recommendation</Link>
        )}
        {error && <ErrorNote message={error} />}
      </div>
    </Card>
  );
}

export default function PortfolioCheck() {
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setScan(await api<Scan>("/advisor/rebalance/scan", { method: "POST" }));
      setDismissed([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shown = scan?.results.filter((r) => !dismissed.includes(r.client.id)) ?? [];
  const needs = shown.filter((r) => r.outcome === "suggestion" || r.outcome === "no_trades");
  const rest = shown.filter((r) => !needs.includes(r));
  return (
    <>
      <PageHeader title="Portfolio check" subtitle="The rebalancing agent measures each of your clients against their agreed bands and suggests a basket. You review it first: nothing is drafted, sent or traded until you approve."
        action={<Button icon={Radar} busy={busy} onClick={run}>{scan ? "Run again" : "Run check for my clients"}</Button>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      {!scan ? (
        <Card><Empty icon={Radar}>Run the check to see which clients have drifted outside their bands. It only reads; it changes nothing.</Empty></Card>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-3">Checked {scan.results.length} client{scan.results.length === 1 ? "" : "s"} at {dateTime(scan.checked_at)} · Prices: {scan.prices}</p>
          {scan.results.length === 0 && <Card><Empty>You have no clients yet.</Empty></Card>}
          {needs.length === 0 && scan.results.length > 0 && (
            <p className="flex items-center gap-2 rounded-lg bg-good-soft px-3 py-2.5 text-sm text-good"><CircleCheck className="size-4" aria-hidden />No client needs a rebalance right now.</p>
          )}
          {needs.map((f) => <Result key={f.client.id} f={f} onDismissed={() => setDismissed((d) => [...d, f.client.id])} />)}
          {rest.length > 0 && (
            <Card title="No action suggested">
              <ul className="divide-y divide-line pb-2 text-sm">
                {rest.map((f) => (
                  <li key={f.client.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span><Link prefetch={false} href={`/advisor/client/?id=${f.client.id}`} className="font-medium hover:underline">{f.client.name}</Link>
                      <span className="text-ink-3"> · {f.note}</span>
                      {f.proposal_id && <> <Link prefetch={false} href={`/advisor/recommendation/?id=${f.proposal_id}`} className="text-brand hover:underline">Open it</Link></>}
                    </span>
                    <Badge tone={LABEL[f.outcome].tone}>{LABEL[f.outcome].text}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
