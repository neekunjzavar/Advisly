"use client";
import { FileCheck2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageState, RecommendationBadge, type Recommendation } from "@/components/advisory";
import { Card, Empty, PageHeader, Table, Td } from "@/components/ui";
import { useApi } from "@/lib/api";
import { cn, dateTime } from "@/lib/utils";

const STATES = [
  { key: "all", label: "All" }, { key: "drafts", label: "Drafts" }, { key: "awaiting", label: "Waiting for client" }, { key: "answered", label: "Answered" },
];

export default function Recommendations() {
  const [state, setState] = useState("all");
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get("state");
    if (s && STATES.some((x) => x.key === s)) setState(s);
  }, []);
  const choose = (s: string) => {
    setState(s);
    window.history.replaceState(null, "", s === "all" ? window.location.pathname : `?state=${s}`);
  };
  const { data, error, status, loading } = useApi<Recommendation[]>(`/advisor/recommendations?state=${state}`, { live: true });

  return (
    <>
      <PageHeader title="Recommendations" subtitle="System proposals and your own advice, for the clients you serve. Drafts are private until you publish." />
      <div role="tablist" className="mb-4 flex flex-wrap gap-1 rounded-lg border border-line bg-surface-2 p-1 text-sm sm:inline-flex">
        {STATES.map((s) => (
          <button key={s.key} role="tab" aria-selected={state === s.key} onClick={() => choose(s.key)}
            className={cn("rounded-md px-3 py-1.5 font-medium", state === s.key ? "bg-surface shadow-card" : "text-ink-3 hover:text-ink")}>{s.label}</button>
        ))}
      </div>
      <PageState loading={loading} error={error} status={status}>
        <Card flush>
          {data?.length === 0 ? <Empty icon={FileCheck2}>Nothing here yet. Open a client to start a recommendation.</Empty> : (
            <Table head={["Client", "Recommendation", "Status", "Updated"]} minWidth={680}>
              {data?.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap font-medium">{r.client_name}</Td>
                  <Td><Link prefetch={false} href={`/advisor/recommendation/?id=${r.id}`} className="hover:underline">{r.summary}</Link>
                    <p className="text-xs text-ink-3">{r.origin === "system" ? "System proposal" : "Your recommendation"}{r.version ? ` · version ${r.version}` : ""}</p></Td>
                  <Td><RecommendationBadge rec={r} /></Td>
                  <Td className="whitespace-nowrap text-ink-2">{dateTime(r.published_at ?? r.created_at)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </PageState>
    </>
  );
}
