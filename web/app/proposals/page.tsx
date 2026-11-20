"use client";
import { FileCheck2, ScanSearch } from "lucide-react";
import { useState } from "react";
import type { Proposal } from "@/components/portfolio";
import { Button, Card, Empty, ErrorNote, Loading, Notice, PageHeader, Person, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, rupees, title } from "@/lib/utils";

export default function ProposalsPage() {
  const { data, error, loading, reload } = useApi<Proposal[]>("/proposals");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const scan = async () => {
    setBusy(true);
    try {
      const r = await api("/agents/rebalancer/run", { method: "POST" });
      setNote(r.proposals ? `${r.proposals} new proposals.` : "All clients are in band, or already have an open proposal.");
      await reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Proposals" subtitle="Agents propose, you approve, the client confirms. Nothing trades before all three." action={<Button onClick={scan} busy={busy} icon={ScanSearch}>Scan for drift</Button>} />
      {note && <Notice>{note}</Notice>}
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      {data && (
        <Card>
          {data.length === 0 ? <Empty icon={FileCheck2}>No proposals yet. Run a drift scan to create them.</Empty> : (
            <Table head={["Client", "Summary", "Size", "Status"]} align={["left", "left", "right", "left"]}>
              {data.map((p) => {
                const total = (side: string) => p.legs.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0);
                return (
                  <tr key={p.id}>
                    <Td className="whitespace-nowrap">
                      <Person name={p.client_name} href={`/proposals/view/?id=${p.id}`} sub={`${title(p.kind)} · ${dateTime(p.created_at)}`} />
                    </Td>
                    <Td className="text-ink-2">{p.summary}</Td>
                    <Td right>{rupees(Math.max(total("sell"), total("buy")))}</Td>
                    <Td><StatusBadge status={p.status} /></Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
