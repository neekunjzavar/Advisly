"use client";
import { Radio } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Card, Table, Td } from "@/components/ui";
import { api, rawRequest } from "@/lib/api";
import { cn, title } from "@/lib/utils";

export interface Quote {
  id: string;
  code: string;
  name: string;
  kind: string;
  asset_class: string;
  price: number;
  prev_close: number;
  change_pct: number;
  live: boolean;
  /** nse | amfi when the price is real, simulated otherwise */
  source: string;
  symbol: string | null;
  price_at: string | null;
}

interface RealFeeds {
  nse: { ok_at: string | null; error: string | null; open: boolean | null; status: string | null };
  amfi: { ok_at: string | null; error: string | null; nav_date: string | null };
}

interface Board {
  quotes: Quote[];
  source: string;
  last_tick: string | null;
  real?: RealFeeds;
}

const SOURCE: Record<string, string> = { nse: "NSE", amfi: "AMFI NAV", manual: "Declared NAV", simulated: "Simulated" };

/** "3:29 pm" for a price from today, "20 Nov, 3:29 pm" for an older one, both in India time. */
export function priceTime(at: Date) {
  const opts = { timeZone: "Asia/Kolkata" } as const;
  const day = (d: Date) => d.toLocaleDateString("en-CA", opts);
  const time = at.toLocaleTimeString("en-IN", { ...opts, hour: "numeric", minute: "2-digit" });
  return day(at) === day(new Date()) ? time : `${at.toLocaleDateString("en-IN", { ...opts, day: "numeric", month: "short" })}, ${time}`;
}

/** Where a price came from, and when, in a few words. */
export function sourceLabel(q: Pick<Quote, "source" | "price_at">) {
  const at = q.price_at ? new Date(q.price_at) : null;
  const when = !at ? "" : q.source === "amfi" ? ` · ${at.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
    : ` · ${priceTime(at)}`;
  return `${SOURCE[q.source] ?? q.source}${q.source === "simulated" ? "" : when}`;
}

/** Subscribes to the server-sent quote stream, falling back to polling if streaming fails. */
export function useMarket() {
  const [board, setBoard] = useState<Board | null>(null);
  const [mode, setMode] = useState<"stream" | "poll" | "connecting">("connecting");
  useEffect(() => {
    const abort = new AbortController();
    let poll: ReturnType<typeof setInterval> | undefined;
    const startPolling = () => {
      setMode("poll");
      const load = () => api<Board>("/market/quotes").then(setBoard).catch(() => undefined);
      void load();
      poll = setInterval(load, 5000);
    };
    (async () => {
      try {
        const { url, headers, credentials } = rawRequest("/market/stream");
        const response = await fetch(url, { headers, credentials, signal: abort.signal });
        if (!response.ok || !response.body) throw new Error("no stream");
        setMode("stream");
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let cut;
          while ((cut = buffer.indexOf("\n\n")) >= 0) {
            const event = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            const data = event.split("\n").find((l) => l.startsWith("data: "));
            if (data) setBoard(JSON.parse(data.slice(6)) as Board);
          }
        }
        if (!abort.signal.aborted) startPolling();
      } catch {
        if (!abort.signal.aborted) startPolling();
      }
    })();
    return () => {
      abort.abort();
      if (poll) clearInterval(poll);
    };
  }, []);
  return { board, mode };
}

function Spark({ values, up }: { values: number[]; up: boolean }) {
  if (values.length < 2) return <span className="inline-block h-5 w-20" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 80},${18 - ((v - min) / span) * 16}`).join(" ");
  return (
    <svg width="80" height="20" viewBox="0 0 80 20" aria-hidden className="inline-block">
      <polyline points={pts} fill="none" strokeWidth="1.5" stroke={up ? "var(--good)" : "var(--critical)"} />
    </svg>
  );
}

export function LiveMarket() {
  const { board, mode } = useMarket();
  const history = useRef<Record<string, number[]>>({});
  const previous = useRef<Record<string, number>>({});
  const [flash, setFlash] = useState<Record<string, "up" | "down">>({});

  useEffect(() => {
    if (!board) return;
    const next: Record<string, "up" | "down"> = {};
    for (const q of board.quotes.filter((x) => x.live)) {
      const h = (history.current[q.id] ??= []);
      h.push(q.price);
      if (h.length > 60) h.shift();
      const before = previous.current[q.id];
      if (before !== undefined && before !== q.price) next[q.id] = q.price > before ? "up" : "down";
      previous.current[q.id] = q.price;
    }
    setFlash(next);
    const t = setTimeout(() => setFlash({}), 900);
    return () => clearTimeout(t);
  }, [board]);

  const live = board?.quotes.filter((q) => q.live) ?? [];
  const updated = board?.last_tick ? new Date(board.last_tick).toLocaleTimeString("en-IN") : "waiting for first tick";
  const nse = board?.real?.nse;
  return (
    <Card
      title="Live market"
      description={`${board?.source ?? "Market feed"} Shares and gold ETFs trade intraday; fund NAVs update once a day.`}
      action={<Badge tone={mode === "connecting" ? "neutral" : "good"}><Radio className="size-3.5" aria-hidden />{mode === "stream" ? "Streaming" : mode === "poll" ? "Polling" : "Connecting"} · {updated}</Badge>}
    >
      {nse && (nse.status || nse.error) && (
        <p className={cn("mb-3 text-sm", nse.error ? "text-[var(--warning-ink)]" : "text-ink-2")}>
          {nse.status ? `NSE: ${nse.status}.` : ""} {nse.error ? `${nse.error}. Showing the last real prices.` : nse.open === false ? "Prices are the last traded ones; they move again when the market opens." : ""}
        </p>
      )}
      <Table head={["Instrument", "Type", "Last", "Change", "Source", "Last few minutes"]} align={["left", "left", "right", "right", "left", "right"]}>
        {live.map((q) => ({ ...q, change_pct: Math.abs(q.change_pct) < 0.005 ? 0 : q.change_pct })).map((q) => (
          <tr key={q.id}>
            <Td className="font-medium">{q.name}{q.symbol && <span className="ml-1.5 text-xs font-normal text-ink-3">{q.symbol}</span>}</Td>
            <Td className="text-ink-2">{title(q.kind)}</Td>
            <Td right className={cn("transition-colors", flash[q.id] === "up" && "bg-[color-mix(in_srgb,var(--good)_18%,transparent)]", flash[q.id] === "down" && "bg-[color-mix(in_srgb,var(--critical)_18%,transparent)]")}>
              ₹{q.price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Td>
            <Td right className={q.change_pct >= 0 ? "text-[var(--good-ink)]" : "text-[var(--critical-ink)]"}>{q.change_pct >= 0 ? "+" : ""}{q.change_pct.toFixed(2)}%</Td>
            <Td className="whitespace-nowrap text-ink-3">{sourceLabel(q)}</Td>
            <Td right><Spark values={history.current[q.id] ?? []} up={q.change_pct >= 0} /></Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}
