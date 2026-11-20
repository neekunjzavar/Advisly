"use client";
import { Receipt, Scale } from "lucide-react";
import { useState } from "react";
import { Meter } from "@/components/charts";
import { PageState } from "@/components/advisory";
import type { Invoice } from "@/components/portfolio";
import { Badge, Button, Card, Empty, Notice, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { rupees } from "@/lib/utils";

interface Fees {
  financial_year: string;
  period: string;
  pack: string;
  limits: { flat_cap_rupees: number; aua_cap_pct: number; gst_pct: number; applies_to: string[]; source: string };
  collections: string;
  families: { family: string; clients: string[]; members: number; mode: string; fee_value: number | null; agreement_signed: boolean;
    cap: number | null; billed: number; used_pct: number | null; cap_applies: boolean }[];
  invoices: (Invoice & { collection_ref?: string; notes?: string })[];
}

export default function AdvisorFees() {
  const { data, error, status, loading, reload } = useApi<Fees>("/advisor/fees");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const run = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api<{ period: string; invoices: number; capped: number; clients_billable: number }>("/advisor/fees/run", { method: "POST" });
      setNote(r.invoices
        ? `${r.invoices} invoice${r.invoices === 1 ? "" : "s"} raised for ${r.period}. ${r.capped} reduced to fit the family limit.`
        : r.clients_billable
          ? `Invoices for ${r.period} already exist for your clients. Billing runs once a quarter.`
          : "None of your clients can be billed yet. A client needs to be active with a signed agreement.");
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
          <PageHeader title="Fees" subtitle="The billing agent raises each quarter's invoice for your clients and checks it against everything already billed to that client's family this year, so the regulatory limit is never crossed."
            action={<Button icon={Receipt} onClick={run} busy={busy}>Run billing for {data.period}</Button>} />
          {note && <Notice>{note}</Notice>}
          <Card title={`Family limits, FY ${data.financial_year}`} icon={Scale} description={`Rule pack ${data.pack}`}>
            {data.families.length === 0 ? <Empty>You have no clients yet.</Empty> : (
              <Table head={["Family", "Your clients", "Fee agreed", "Billed", "Limit", "Used"]} align={["left", "left", "left", "right", "right", "left"]}>
                {data.families.map((f, n) => (
                  <tr key={n}>
                    <Td className="whitespace-nowrap font-medium">{f.family}</Td>
                    <Td className="text-ink-2">{f.clients.join(", ")}</Td>
                    <Td className="whitespace-nowrap text-ink-2">{!f.agreement_signed ? "No signed agreement" : f.mode === "aua" ? `${f.fee_value}% of assets a year` : `${rupees(f.fee_value)} a year, fixed`}</Td>
                    <Td right>{rupees(f.billed)}</Td>
                    <Td right>{f.cap_applies ? rupees(f.cap) : "Contractual"}</Td>
                    <Td>{f.used_pct != null ? <Meter used={f.used_pct} label={`${f.family} limit used`} /> : <Badge>Outside cap</Badge>}</Td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="pb-3 pt-3 text-xs text-ink-3">
              Limit per family per year: {data.limits.aua_cap_pct}% of assets under advice, or {rupees(data.limits.flat_cap_rupees)} fixed, whichever mode the agreement uses.
              It applies to {data.limits.applies_to.join(" and ")} clients. {data.limits.source && `Source: ${data.limits.source}.`}
            </p>
          </Card>
          <Card className="mt-4" title="Invoices" icon={Receipt} description={`GST at ${data.limits.gst_pct}% is charged on top and does not count towards the limit`}>
            {data.invoices.length === 0 ? <Empty>No invoices yet. Run billing to raise this quarter&apos;s.</Empty> : (
              <Table minWidth={720} head={["Invoice", "Client", "Period", "Fee", "GST", "Total", "Status"]} align={["left", "left", "left", "right", "right", "right", "left"]}>
                {data.invoices.map((i) => (
                  <tr key={i.id}>
                    <Td>
                      <span className="mono block whitespace-nowrap text-xs">{i.number}</span>
                      {i.collection_ref && <span className="mono mt-0.5 block whitespace-nowrap text-[11px] text-ink-3">Payment {i.collection_ref}</span>}
                    </Td>
                    <Td className="whitespace-nowrap font-medium">{i.client_name}</Td>
                    <Td className="whitespace-nowrap text-ink-2">{i.period}</Td>
                    <Td right>
                      {rupees(i.fee)}
                      {i.capped && <span className="mt-0.5 block text-[11px] font-normal text-warning">Reduced from {rupees(i.requested_fee)}</span>}
                    </Td>
                    <Td right>{rupees(i.gst)}</Td>
                    <Td right>{rupees(i.fee + i.gst)}</Td>
                    <Td><StatusBadge status={i.status} /></Td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="pb-3 pt-3 text-xs text-ink-3">Collections: {data.collections}</p>
          </Card>
        </>
      )}
    </PageState>
  );
}
