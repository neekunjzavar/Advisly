"use client";
import { ExternalLink, Landmark, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote } from "@/components/ui";
import { api, getUser, useApi } from "@/lib/api";
import { cn, dateTime, day } from "@/lib/utils";

interface Feed {
  source: string;
  enabled: boolean;
  last_fetched: string | null;
  items: { id: string; title: string; link: string; category: string; relevant: boolean; published_at: string | null }[];
}

/** Live items from SEBI's public RSS feed. The only external source in the sandbox that is real. */
export function SebiUpdates() {
  const [onlyRelevant, setOnlyRelevant] = useState(false);
  const { data, error, reload } = useApi<Feed>(`/research/regulatory?relevant_only=${onlyRelevant}`);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const canRefresh = ["admin", "adviser", "compliance"].includes(getUser()?.role ?? "");

  const refresh = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api<{ new: number; relevant_new: number }>("/research/regulatory/refresh", { method: "POST" });
      setNote(r.new ? `${r.new} new, ${r.relevant_new} for advisers.` : "Already up to date.");
      await reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="SEBI updates"
      icon={Landmark}
      description={data?.last_fetched ? `Live from sebi.gov.in · checked ${dateTime(data.last_fetched)}` : "Live from sebi.gov.in"}
      action={canRefresh && data?.enabled ? <Button size="sm" variant="secondary" icon={RefreshCw} busy={busy} onClick={refresh}>Check now</Button> : undefined}
    >
      <div role="tablist" aria-label="Which updates" className="mb-3 inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
        {[{ v: false, l: "Everything" }, { v: true, l: "For advisers" }].map(({ v, l }) => (
          <button key={l} role="tab" aria-selected={onlyRelevant === v} onClick={() => setOnlyRelevant(v)}
            className={cn("rounded-md px-3 py-1 text-[13px] font-medium transition", onlyRelevant === v ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink")}>
            {l}
          </button>
        ))}
      </div>
      {note && <p role="status" className="mb-3 text-xs text-ink-3">{note}</p>}
      {error && <ErrorNote message={error} />}
      {data && !data.enabled && <Empty icon={Landmark}>The SEBI feed is switched off on this server.</Empty>}
      {data?.enabled && data.items.length === 0 && (
        <Empty icon={Landmark}>{onlyRelevant ? "Nothing for advisers in the recent feed." : "Not fetched yet. The server checks every hour."}</Empty>
      )}
      {data && data.items.length > 0 && (
        <ul className="-my-1 divide-y divide-line">
          {data.items.slice(0, 12).map((i) => (
            <li key={i.id} className="py-2.5">
              <a href={i.link} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-1.5 text-sm font-medium hover:text-brand">
                <span>{i.title}</span>
                <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-ink-3 group-hover:text-brand" aria-label="opens sebi.gov.in" />
              </a>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                <Badge tone={i.relevant ? "info" : "neutral"}>{i.category}</Badge>
                {i.relevant && <Badge tone="warning">For advisers</Badge>}
                {i.published_at && <span>{day(i.published_at)}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
