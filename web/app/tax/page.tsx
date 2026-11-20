"use client";
import { CalendarClock, Percent, PiggyBank, TrendingDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Proposal } from "@/components/portfolio";
import { Button, Card, Empty, ErrorNote, Loading, Notice, PageHeader, Stat, StatusBadge, Table, Td } from "@/components/ui";
import { api, getUser, useApi } from "@/lib/api";
import { rupees } from "@/lib/utils";

export default function TaxPage() {
  const { data, error, loading, reload } = useApi<Proposal[]>("/proposals");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const harvests = (data ?? []).filter((p) => p.kind === "tax_harvest");
  const saving = harvests.filter((p) => !["rejected", "blocked"].includes(p.status)).reduce((s, p) => s + (p.analysis.estimated_saving ?? 0), 0);

  // This is the firm-wide page. An adviser reviews their own clients' scan before anything is drafted.
  useEffect(() => {
    if (getUser()?.role === "adviser") window.location.replace("/advisor/tax/");
  }, []);

  const scan = async () => {
    setBusy(true);
    try {
      const r = await api("/agents/tax_harvester/run", { method: "POST" });
      setNote(r.proposals ? `${r.proposals} harvest proposals created.` : "Scan finished. No client holds anything at least ₹5,000 below its purchase price whose sale would save ₹1,000 or more in tax, or a harvest for them is already open.");
      await reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Tax-loss harvesting" subtitle="Scans every purchase lot against the capital-gains rules, and swaps into a similar fund so allocation stays put." action={<Button onClick={scan} busy={busy}>Scan all clients</Button>} />
      {note && <Notice>{note}</Notice>}
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat icon={PiggyBank} label="Estimated saving identified" value={rupees(saving)} hint="Estimates, based on realised gains on file" />
        <Stat icon={Percent} label="Equity short-term / long-term rate" value="20% / 12.5%" hint="Long-term exempt up to ₹1.25 lakh a year. Plus surcharge and 4% cess" />
        <Stat icon={CalendarClock} label="Loss carry-forward" value="8 years" hint="If the return is filed on time" />
      </div>
      <Card title="Harvest proposals" icon={TrendingDown}>
        {harvests.length === 0 ? <Empty icon={TrendingDown}>Run a scan to find opportunities.</Empty> : (
          <Table head={["Client", "Sold", "Replaced with", "Net saving", "Status"]} align={["left", "left", "left", "right", "left"]}>
            {harvests.map((p) => {
              const sells = p.legs.filter((l) => l.side === "sell");
              const buys = p.legs.filter((l) => l.side === "buy");
              return (
                <tr key={p.id}>
                  <Td><Link prefetch={false} className="font-medium hover:underline" href={`/proposals/view/?id=${p.id}`}>{p.client_name}</Link></Td>
                  <Td className="text-ink-2">{sells.map((l) => l.name).join(", ")}</Td>
                  <Td className="text-ink-2">{buys.map((l) => l.name).join(", ")}</Td>
                  <Td right>{rupees(p.analysis.estimated_saving)}</Td>
                  <Td><StatusBadge status={p.status} /></Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      <p className="mt-4 text-xs text-ink-3">India has no statutory wash-sale rule, but a sale made only for tax can draw anti-avoidance scrutiny. The adviser confirms a commercial reason. Rules: Income-tax Act, 2025, tax year 2026-27.</p>
    </>
  );
}
