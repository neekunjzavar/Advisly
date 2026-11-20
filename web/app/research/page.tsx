"use client";
import { Layers, LineChart, Newspaper } from "lucide-react";
import { useEffect, useState } from "react";
import { PriceLine } from "@/components/charts";
import { LiveMarket, sourceLabel } from "@/components/market";
import { SebiUpdates } from "@/components/sebi";
import { Button, Card, Empty, ErrorNote, Loading, PageHeader, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { title } from "@/lib/utils";

interface Instrument {
  id: string;
  code: string;
  name: string;
  asset_class: string;
  sub_class: string;
  plan: string | null;
  price: number;
  change_pct: number;
  research_score: number;
  risk_score: number;
  source: string;
  price_at: string | null;
}

interface News {
  id: string;
  source: string;
  headline: string;
  sentiment: number;
  instrument: string;
}

export default function ResearchPage() {
  const { data, error, loading, reload } = useApi<Instrument[]>("/instruments");
  const { data: news, reload: reloadNews } = useApi<News[]>("/research/news");
  const [selected, setSelected] = useState<Instrument | null>(null);
  const [points, setPoints] = useState<{ ts: string; price: number }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selected && data?.length) setSelected(data[0]);
  }, [data, selected]);

  useEffect(() => {
    if (selected) api(`/instruments/${selected.id}/prices?days=180`).then(setPoints).catch(() => setPoints([]));
  }, [selected]);

  const run = async () => {
    setBusy(true);
    try {
      await api("/agents/research/run", { method: "POST" });
      await Promise.all([reload(), reloadNews()]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Research" subtitle="Scores combine price behaviour with news. Funds, shares and ETFs are real, priced from AMFI and NSE; the two bonds and the AIF are fictional, and so is their news. SEBI updates are live from sebi.gov.in." action={<Button onClick={run} busy={busy}>Run research agent</Button>} />
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      {data && (
        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            <LiveMarket />
            {selected && <Card title={selected.name} icon={LineChart} description={`${title(selected.asset_class)} · ${title(selected.sub_class)} · last ${points.length} days`}><PriceLine points={points} /></Card>}
            <Card title="Universe" icon={Layers}>
              <Table head={["Instrument", "Price", "Change", "Source", "Research", "Risk"]} align={["left", "right", "right", "left", "right", "right"]}>
                {data.map((i) => (
                  <tr key={i.id}>
                    <Td><button className="text-left font-medium hover:underline" onClick={() => setSelected(i)}>{i.name}</button></Td>
                    <Td right>₹{i.price.toFixed(2)}</Td>
                    <Td right className={i.change_pct < 0 ? "text-[var(--critical-ink)]" : ""}>{i.change_pct.toFixed(2)}%</Td>
                    <Td className="whitespace-nowrap text-ink-3">{sourceLabel(i)}</Td>
                    <Td right>{i.research_score.toFixed(0)}</Td>
                    <Td right>{i.risk_score.toFixed(0)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
          <div className="space-y-4">
          <SebiUpdates />
          <Card title="Company filings and news" icon={Newspaper} description="Fictional, from the sandbox feed">
            {!news?.length ? <Empty>Nothing processed yet.</Empty> : (
              <ul className="space-y-3">
                {news.slice(0, 12).map((n) => (
                  <li key={n.id} className="text-sm">
                    <p>{n.headline}</p>
                    <p className="mt-0.5 text-xs text-ink-3">{n.source} · {n.sentiment > 0.1 ? "Positive" : n.sentiment < -0.1 ? "Negative" : "Neutral"}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          </div>
        </div>
      )}
    </>
  );
}
