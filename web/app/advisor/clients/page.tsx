"use client";
import { Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageState, type ClientCard } from "@/components/advisory";
import { Badge, Card, Empty, PageHeader, Table, Td } from "@/components/ui";
import { useApi } from "@/lib/api";
import { clientCategory, rupees, title } from "@/lib/utils";

export default function MyClients() {
  const clients = useApi<ClientCard[]>("/advisor/clients", { live: true });
  // ?attention=1 (from the dashboard's Need attention) shows only the clients who need you, and why.
  const [attentionOnly, setAttentionOnly] = useState(false);
  useEffect(() => setAttentionOnly(new URLSearchParams(window.location.search).get("attention") === "1"), []);
  const showAll = () => {
    setAttentionOnly(false);
    window.history.replaceState(null, "", window.location.pathname);
  };
  const rows = (clients.data ?? []).filter((c) => !attentionOnly || c.attention.length > 0);
  const waiting = (clients.data ?? []).filter((c) => c.attention.length > 0).length;

  return (
    <>
      <PageHeader title={attentionOnly ? "Clients who need attention" : "My clients"}
        subtitle={attentionOnly ? "Open a client to see and fix each item." : "Clients who chose you as their adviser and whose request you accepted."}
        action={attentionOnly
          ? <button type="button" onClick={showAll} className="text-sm font-medium text-brand hover:underline">Show all clients</button>
          : waiting > 0 && <Link prefetch={false} href="/advisor/clients/?attention=1" onClick={() => setAttentionOnly(true)} className="text-sm font-medium text-brand hover:underline">{waiting} need attention</Link>} />
      <PageState loading={clients.loading} error={clients.error} status={clients.status}>
        <Card flush>
          {clients.data?.length === 0 ? (
            <Empty icon={Users} action={<Link prefetch={false} href="/advisor/requests/" className="text-sm font-medium text-brand hover:underline">Client requests</Link>}>
              No clients yet. Clients choose their adviser; when one asks you, accept their request to start.
            </Empty>
          ) : attentionOnly && rows.length === 0 ? (
            <Empty icon={Users}>Nothing needs you right now.</Empty>
          ) : (
            <Table head={["Client", "Stage", "Risk profile", "Value", "Attention"]} align={["left", "left", "left", "right", "left"]} minWidth={720}>
              {rows.map((c) => (
                <tr key={c.id}>
                  <Td><Link prefetch={false} href={`/advisor/client/?id=${c.id}`} className="font-medium hover:underline">{c.name}</Link><p className="text-xs text-ink-3">{clientCategory(c.category)}</p></Td>
                  <Td className="text-ink-2">{c.stage}</Td>
                  <Td>{c.risk_category ? title(c.risk_category) : <span className="text-ink-3">Not signed</span>}</Td>
                  <Td right>{rupees(c.value)}</Td>
                  <Td>
                    {c.attention.length === 0 ? <span className="text-ink-3">None</span> : attentionOnly ? (
                      <ul className="space-y-1">{c.attention.map((a) => <li key={a}><Badge tone="warning">{a}</Badge></li>)}</ul>
                    ) : <Badge tone="warning">{c.attention[0]}</Badge>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </PageState>
    </>
  );
}
