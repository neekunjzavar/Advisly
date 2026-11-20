"use client";
import { Check, CheckCircle2, Gauge, Gavel, ListOrdered, MessageSquareText, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { DriftBands } from "@/components/charts";
import { LegsTable, type GateCheck, type Proposal } from "@/components/portfolio";
import { Button, Card, ErrorNote, Loading, PageHeader, Stat, StatusBadge, Table, Td } from "@/components/ui";
import { api, getUser, useApi, useQueryParam } from "@/lib/api";
import { count, rupees, title } from "@/lib/utils";

interface Detail extends Proposal {
  orders: { id: string; side: string; instrument: string; amount: number; venue: string; venue_ref: string; status: string; latency_ms: number }[];
}

function GateChecks({ checks }: { checks: GateCheck[] }) {
  return (
    <ul className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
      {checks.map((c) => (
        <li key={c.code} className="flex items-start gap-2 text-sm">
          {c.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-good" aria-label="Passed" /> : <ShieldAlert className="mt-0.5 size-4 shrink-0 text-critical" aria-label="Failed" />}
          <span>
            <span className="font-medium">{c.label}</span>
            <span className="block text-[13px] text-ink-3">{c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function ProposalViewPage() {
  const id = useQueryParam("id");
  const { data, error, loading, reload } = useApi<Detail>(id ? `/proposals/${id}` : null);
  const [preview, setPreview] = useState<GateCheck[] | null>(null);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const canApprove = ["admin", "adviser"].includes(getUser()?.role ?? "");

  const act = async (name: string, path: string, body?: unknown) => {
    setBusy(name);
    setActionError("");
    try {
      const r = await api(`/proposals/${id}/${path}`, { method: "POST", body });
      if (name === "preview") setPreview(r.checks);
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const checks = data.gate_result?.checks ?? preview;

  return (
    <>
      <PageHeader
        back={{ href: "/proposals/", label: "All proposals" }}
        eyebrow={`${title(data.kind)} proposal`}
        title={data.client_name}
        subtitle={data.summary}
        action={<StatusBadge status={data.status} />}
      />
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}

      <div className="space-y-4">
        {data.status === "proposed" && canApprove && (
          <Card title="Your decision" icon={Gavel} description="Approving sends this to the client for confirmation. It does not trade." className="border-brand-line bg-brand-soft/40">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => act("approve", "approve")} busy={busy === "approve"} icon={Check}>Approve and send to client</Button>
              <Button variant="secondary" onClick={() => act("reject", "reject", { reason: "Adviser declined" })} busy={busy === "reject"}>Decline</Button>
              <Button variant="ghost" onClick={() => act("preview", "preview-gate")} busy={busy === "preview"} icon={ShieldCheck}>Check compliance gate</Button>
            </div>
          </Card>
        )}

        <Card title={`Basket: ${title(data.kind)}`} icon={ListOrdered} description={count(data.legs.length, "trade")}><LegsTable legs={data.legs} /></Card>

        {data.analysis?.drift && <Card title="Why this was proposed" icon={Gauge}><DriftBands rows={data.analysis.drift.rows} /><p className="mt-3 text-sm text-ink-2">Estimated tax on this basket: {rupees(data.analysis.estimated_tax)}. Sells take loss-making lots first.</p></Card>}
        {data.analysis?.estimated_saving != null && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Tax before" value={rupees(data.analysis.tax_before)} />
            <Stat label="Tax after" value={rupees(data.analysis.tax_after)} />
            <Stat label="Net saving" value={<span className="text-good">{rupees(data.analysis.estimated_saving)}</span>} hint="Tax year 2026-27, including surcharge and 4% cess" />
          </div>
        )}

        {data.client_note && <Card title="Note to the client" icon={MessageSquareText} description="Drafted by the Client Communications Agent and passed through the prohibited-claims filter"><p className="text-sm leading-relaxed text-ink-2">{data.client_note}</p></Card>}

        {checks && (
          <Card title="Segregation gatekeeper" icon={ShieldCheck} description={`${checks.filter((c) => c.passed).length} of ${checks.length} checks passed · hard rules with no override`} action={checks.every((c) => c.passed) ? <StatusBadge status="succeeded" /> : <StatusBadge status="blocked" />}>
            <GateChecks checks={checks} />
          </Card>
        )}

        {data.orders.length > 0 && (
          <Card title="Execution" icon={Send} description="Routed through the Go execution router">
            <Table head={["Side", "Instrument", "Amount", "Venue", "Reference", "Latency"]} align={["left", "left", "right", "left", "left", "right"]}>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <Td>{title(o.side)}</Td>
                  <Td className="font-medium">{o.instrument}</Td>
                  <Td right>{rupees(o.amount)}</Td>
                  <Td className="text-ink-2">{o.venue}</Td>
                  <Td className="mono text-xs">{o.venue_ref}</Td>
                  <Td right>{o.latency_ms.toFixed(0)} ms</Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </div>
    </>
  );
}
