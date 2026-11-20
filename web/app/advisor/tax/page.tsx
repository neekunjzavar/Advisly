"use client";
import { CircleCheck, FilePlus2, TrendingDown, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, PageHeader, Table, Td, inputClass } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, rupees } from "@/lib/utils";

interface Opportunity {
  code: string;
  name: string;
  term: "short" | "long";
  unrealised_loss: number;
  proceeds: number;
  tax_saving: number;
  exit_cost: number;
  net_saving: number;
  replacement: { id: string; code: string; name: string } | null;
  actionable: boolean;
  note: string;
}
interface Finding {
  client: { id: string; name: string };
  outcome: "suggestion" | "no_saving" | "open_proposal" | "no_losses" | "no_profile" | "no_holdings";
  note: string;
  tax_year?: string;
  rules?: string;
  realised?: Record<string, number>;
  opportunities?: Opportunity[];
  small_losses?: { code: string; name: string; term: string; unrealised_loss: number }[];
  tax_before?: number;
  tax_after?: number;
  estimated_saving?: number;
  includes?: string;
  proposal_id?: string;
}
interface Scan { checked_at: string; prices: string; thresholds: { min_loss: number; min_net_saving: number }; results: Finding[] }

const LABEL: Record<Finding["outcome"], { text: string; tone: "warning" | "good" | "neutral" | "critical" | "info" }> = {
  suggestion: { text: "Loss worth booking", tone: "warning" },
  no_saving: { text: "Losses, but no saving this year", tone: "neutral" },
  open_proposal: { text: "Harvest already open", tone: "info" },
  no_losses: { text: "Nothing to harvest", tone: "good" },
  no_profile: { text: "No signed risk profile", tone: "neutral" },
  no_holdings: { text: "No holdings", tone: "neutral" },
};

function gainsLine(r?: Record<string, number>) {
  if (!r) return "";
  const gains = (r.stcg_equity ?? 0) + (r.stcg_slab ?? 0) + (r.ltcg_equity ?? 0) + (r.ltcg_other ?? 0);
  const losses = (r.st_loss ?? 0) + (r.lt_loss ?? 0);
  return `Realised this tax year: gains ${rupees(gains)}, losses ${rupees(losses)}.`;
}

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
      const r = await api<{ id: string }>(`/advisor/clients/${f.client.id}/tax/accept`, { method: "POST" });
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
      await api(`/advisor/clients/${f.client.id}/tax/dismiss`, { body: { reason } });
      onDismissed();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };

  return (
    <Card title={<Link prefetch={false} href={`/advisor/client/?id=${f.client.id}&tab=portfolio`} className="hover:underline">{f.client.name}</Link>}
      description={f.tax_year ? `Tax year ${f.tax_year}` : undefined} action={<Badge tone={label.tone}>{label.text}</Badge>}>
      <div className="space-y-4 pb-4 text-sm">
        <p className="text-ink-2">{f.note} {gainsLine(f.realised)}</p>
        {!!f.opportunities?.length && (
          <div>
            <h3 className="mb-2 font-semibold">Holdings below their purchase price</h3>
            <Table head={["Holding", "Held", "Loss", "Tax saved", "Exit load", "Net saving", "Replace with"]} align={["left", "left", "right", "right", "right", "right", "left"]}>
              {f.opportunities.map((o) => (
                <tr key={`${o.code}-${o.term}`} className={o.actionable ? undefined : "text-ink-3"}>
                  <Td><span className="font-medium">{o.name}</span><span className="block text-xs text-ink-3">{o.note}</span></Td>
                  <Td>{o.term === "short" ? "Short term" : "Long term"}</Td>
                  <Td right>{rupees(o.unrealised_loss)}</Td>
                  <Td right>{rupees(o.tax_saving)}</Td>
                  <Td right>{rupees(o.exit_cost)}</Td>
                  <Td right>{rupees(o.net_saving)}</Td>
                  <Td>{o.replacement?.name ?? "No similar fund"}</Td>
                </tr>
              ))}
            </Table>
          </div>
        )}
        {f.outcome === "suggestion" && (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Capital-gains tax now</dt><dd className="tabular font-semibold">{rupees(f.tax_before)}</dd></div>
              <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">After booking the losses</dt><dd className="tabular font-semibold">{rupees(f.tax_after)}</dd></div>
              <div className="rounded-lg border border-line p-3"><dt className="text-ink-3">Estimated net saving</dt><dd className="tabular font-semibold">{rupees(f.estimated_saving)}</dd></div>
            </dl>
            <p className="text-xs text-ink-3">Estimates from today&apos;s simulated prices and the gains on file, including {f.includes}. Each sale is paired with a buy of a similar fund, so the allocation stays where it is. You can change every trade in the draft.</p>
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
          <Link prefetch={false} href={`/advisor/recommendation/?id=${f.proposal_id}`} className="font-medium text-brand hover:underline">Open the existing harvest</Link>
        )}
        {error && <ErrorNote message={error} />}
      </div>
    </Card>
  );
}

export default function TaxCheck() {
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setScan(await api<Scan>("/advisor/tax/scan", { method: "POST" }));
      setDismissed([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shown = scan?.results.filter((r) => !dismissed.includes(r.client.id)) ?? [];
  const detailed = shown.filter((r) => r.outcome === "suggestion" || r.outcome === "no_saving" || r.outcome === "open_proposal");
  const rest = shown.filter((r) => !detailed.includes(r));
  const suggestions = shown.filter((r) => r.outcome === "suggestion").length;
  return (
    <>
      <PageHeader title="Tax-loss harvesting" subtitle="The agent scans every purchase lot your clients hold against the capital-gains rules and finds losses worth booking. You review it first: nothing is drafted, sent or traded until you approve."
        action={<Button icon={TrendingDown} busy={busy} onClick={run}>{scan ? "Scan again" : "Scan my clients"}</Button>} />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      {!scan ? (
        <Card><Empty icon={TrendingDown}>Run the scan to see which clients hold something below its purchase price. It only reads; it changes nothing.</Empty></Card>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-3">Scanned {scan.results.length} client{scan.results.length === 1 ? "" : "s"} at {dateTime(scan.checked_at)} · Prices: {scan.prices}</p>
          {scan.results.length === 0 && <Card><Empty>You have no clients yet.</Empty></Card>}
          {suggestions === 0 && scan.results.length > 0 && !shown.some((r) => r.outcome === "open_proposal") && (
            <p className="flex items-start gap-2 rounded-lg bg-good-soft px-3 py-2.5 text-sm text-good"><CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>No client has a loss worth booking right now. The agent suggests a sale only when a holding is at least {rupees(scan.thresholds.min_loss)} below its purchase price and booking that loss saves at least {rupees(scan.thresholds.min_net_saving)} in tax after exit loads. The reason for each client is below.</span></p>
          )}
          {detailed.map((f) => <Result key={f.client.id} f={f} onDismissed={() => setDismissed((d) => [...d, f.client.id])} />)}
          {rest.length > 0 && (
            <Card title="No action suggested">
              <ul className="divide-y divide-line pb-2 text-sm">
                {rest.map((f) => (
                  <li key={f.client.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span><Link prefetch={false} href={`/advisor/client/?id=${f.client.id}`} className="font-medium hover:underline">{f.client.name}</Link>
                      <span className="text-ink-3"> · {f.note}
                        {!!f.small_losses?.length && ` (${f.small_losses.map((s) => `${s.name} ${rupees(s.unrealised_loss)}`).join(", ")})`}</span>
                    </span>
                    <Badge tone={LABEL[f.outcome].tone}>{LABEL[f.outcome].text}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="text-xs text-ink-3">India has no statutory wash-sale rule, but a sale made only for tax can draw anti-avoidance scrutiny, so the agent swaps into a different fund and you confirm a commercial reason. Rules: Income-tax Act, 2025, tax year 2026-27. Short-term losses can be set against any capital gain; long-term losses only against long-term gains.</p>
        </div>
      )}
    </>
  );
}
