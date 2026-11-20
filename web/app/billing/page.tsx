"use client";
import { Receipt, Scale } from "lucide-react";
import { useState } from "react";
import { Meter } from "@/components/charts";
import type { Invoice } from "@/components/portfolio";
import { Badge, Button, Card, Empty, ErrorNote, Loading, Notice, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { rupees } from "@/lib/utils";

interface Monitor {
  financial_year: string;
  pack: string;
  families: { family: string; members: number; mode: string; cap: number | null; billed: number; used_pct: number | null; cap_applies: boolean }[];
}

export default function BillingPage() {
  const { data, error, loading, reload } = useApi<Monitor>("/fees/families");
  const { data: invoices, reload: reloadInvoices } = useApi<Invoice[]>("/invoices");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const run = async () => {
    setBusy(true);
    try {
      const r = await api("/agents/fee_billing/run", { method: "POST" });
      setNote(r.invoices ? `${r.invoices} invoices raised for ${r.period}. ${r.capped} reduced to fit the family limit.` : `Invoices for ${r.period} already exist.`);
      await Promise.all([reload(), reloadInvoices()]);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Fees" subtitle="The limit binds across a family, not per person, so each invoice is checked against everything billed to that family this year." action={<Button onClick={run} busy={busy}>Run quarterly billing</Button>} />
      {note && <Notice>{note}</Notice>}
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      {data && (
        <Card title={`Family limits, FY ${data.financial_year}`} icon={Scale} description={`Rule pack ${data.pack}`}>
          <Table head={["Family", "Members", "Mode", "Billed", "Limit", "Used"]} align={["left", "right", "left", "right", "right", "left"]}>
            {data.families.map((f) => (
              <tr key={f.family}>
                <Td className="whitespace-nowrap font-medium">{f.family}</Td>
                <Td right>{f.members}</Td>
                <Td className="whitespace-nowrap text-ink-2">{f.mode === "aua" ? "% of assets" : "Fixed"}</Td>
                <Td right>{rupees(f.billed)}</Td>
                <Td right>{f.cap_applies ? rupees(f.cap) : "Contractual"}</Td>
                <Td>{f.used_pct != null ? <Meter used={f.used_pct} label={`${f.family} limit used`} /> : <Badge>Outside cap</Badge>}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      <Card className="mt-4" title="Invoices" icon={Receipt} description="GST is charged on top and does not count towards the limit">
        {!invoices?.length ? <Empty>No invoices yet.</Empty> : (
          <Table head={["Number", "Client", "Period", "Requested", "Fee", "GST", "Status"]} align={["left", "left", "left", "right", "right", "right", "left"]}>
            {invoices.map((i) => (
              <tr key={i.id}>
                <Td className="mono text-xs">{i.number}</Td>
                <Td className="whitespace-nowrap font-medium">{i.client_name}</Td>
                <Td className="whitespace-nowrap text-ink-2">{i.period}</Td>
                <Td right>{rupees(i.requested_fee)}</Td>
                <Td right>{rupees(i.fee)}{i.capped && <Badge tone="warning" className="ml-2">Capped</Badge>}</Td>
                <Td right>{rupees(i.gst)}</Td>
                <Td><StatusBadge status={i.status} /></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
