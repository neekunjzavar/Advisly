// Tools shared by advisers and firm staff on the phone: tax-loss harvesting, research and the Copilot.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { api } from "../api";
import { useLoad } from "../session";
import { useTheme } from "../theme";
import type { Proposal } from "../types";
import { Badge, Body, Button, Card, Empty, ErrorNote, Field, H1, inr, Loading, Notice, Screen, Stat, StatusBadge, titleCase } from "../ui";

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

/** A tappable line in a list: title, an optional second line, and something on the right. */
export function ListRow({ title, sub, right, onPress }: { title: string; sub?: string; right?: React.ReactNode; onPress?: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => ({ paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.line, flexDirection: "row", gap: 10, alignItems: "center", opacity: pressed ? 0.6 : 1 })}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontWeight: "600" }}>{title}</Text>
        {!!sub && <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{sub}</Text>}
      </View>
      {right}
      {onPress && <Ionicons name="chevron-forward" size={16} color={c.ink3} />}
    </Pressable>
  );
}

/** Label and value on one line. */
export function Pair({ label, value }: { label: string; value: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, paddingVertical: 4 }}>
      <Text style={{ color: c.ink3, flexShrink: 1 }}>{label}</Text>
      {typeof value === "string" ? <Text style={{ color: c.ink, fontWeight: "600", textAlign: "right", flexShrink: 1 }}>{value}</Text> : value}
    </View>
  );
}

// --- Adviser: tax-loss harvesting. The scan only reads; nothing is drafted until the adviser approves ---------

interface Opportunity {
  code: string; name: string; term: "short" | "long"; unrealised_loss: number; proceeds: number; tax_saving: number; exit_cost: number;
  net_saving: number; replacement: { id: string; code: string; name: string } | null; actionable: boolean; note: string;
}
interface TaxFinding {
  client: { id: string; name: string };
  outcome: "suggestion" | "no_saving" | "open_proposal" | "no_losses" | "no_profile" | "no_holdings";
  note: string; tax_year?: string; realised?: Record<string, number>; opportunities?: Opportunity[];
  small_losses?: { code: string; name: string; term: string; unrealised_loss: number }[];
  tax_before?: number; tax_after?: number; estimated_saving?: number; includes?: string; proposal_id?: string;
}
interface TaxScan { checked_at: string; prices: string; thresholds: { min_loss: number; min_net_saving: number }; results: TaxFinding[] }

const TAX_LABEL: Record<TaxFinding["outcome"], [string, "warning" | "good" | "neutral" | "critical" | "info"]> = {
  suggestion: ["Loss worth booking", "warning"], no_saving: ["Losses, no saving this year", "neutral"], open_proposal: ["Harvest already open", "info"],
  no_losses: ["Nothing to harvest", "good"], no_profile: ["No signed risk profile", "neutral"], no_holdings: ["No holdings", "neutral"],
};

function gainsLine(r?: Record<string, number>) {
  if (!r) return "";
  const gains = (r.stcg_equity ?? 0) + (r.stcg_slab ?? 0) + (r.ltcg_equity ?? 0) + (r.ltcg_other ?? 0);
  const losses = (r.st_loss ?? 0) + (r.lt_loss ?? 0);
  return ` Realised this tax year: gains ${inr(gains)}, losses ${inr(losses)}.`;
}

function TaxResult({ f, onDismissed, onOpen, onClient }: {
  f: TaxFinding; onDismissed: () => void; onOpen: (proposalId: string) => void; onClient: () => void;
}) {
  const { c } = useTheme();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [label, tone] = TAX_LABEL[f.outcome];

  const accept = async () => {
    setBusy("accept");
    setError("");
    try {
      const r = await api<{ id: string }>(`/advisor/clients/${f.client.id}/tax/accept`, { method: "POST" });
      onOpen(r.id);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  const dismiss = async () => {
    setBusy("dismiss");
    setError("");
    try {
      await api(`/advisor/clients/${f.client.id}/tax/dismiss`, { body: { reason } });
      onDismissed();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };

  return (
    <Card title={f.client.name} sub={f.tax_year ? `Tax year ${f.tax_year}` : undefined} right={<Badge tone={tone} label={label} />} style={{ marginBottom: 14 }}>
      <Body>{f.note}{gainsLine(f.realised)}</Body>
      {!!f.opportunities?.length && (
        <View style={{ marginTop: 10 }}>
          <Text style={{ color: c.ink, fontWeight: "700", marginBottom: 4 }}>Holdings below their purchase price</Text>
          {f.opportunities.map((o) => (
            <View key={`${o.code}-${o.term}`} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 8, opacity: o.actionable ? 1 : 0.6 }}>
              <Text style={{ color: c.ink, fontWeight: "600" }}>{o.name} · {o.term === "short" ? "short term" : "long term"}</Text>
              {!!o.note && <Text style={{ color: c.ink3, fontSize: 12 }}>{o.note}</Text>}
              <Pair label="Loss" value={inr(o.unrealised_loss)} />
              <Pair label="Tax saved" value={inr(o.tax_saving)} />
              <Pair label="Exit load" value={inr(o.exit_cost)} />
              <Pair label="Net saving" value={inr(o.net_saving)} />
              <Pair label="Replace with" value={o.replacement?.name ?? "No similar fund"} />
            </View>
          ))}
        </View>
      )}
      {f.outcome === "suggestion" && (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
            <Stat label="Capital-gains tax now" value={inr(f.tax_before ?? 0)} />
            <Stat label="After booking the losses" value={inr(f.tax_after ?? 0)} />
            <Stat label="Estimated net saving" value={inr(f.estimated_saving ?? 0)} />
          </View>
          <Body muted small style={{ marginTop: 8 }}>
            Estimates from today&apos;s simulated prices and the gains on file, including {f.includes}. Each sale is paired with a buy of a similar
            fund, so the allocation stays where it is. You can change every trade in the draft.
          </Body>
          {!dismissing ? (
            <>
              <Button label="Approve analysis and start a draft" icon="document-text-outline" busy={busy === "accept"} disabled={!!busy} onPress={accept} />
              <Button label="Not now" variant="ghost" disabled={!!busy} onPress={() => setDismissing(true)} />
            </>
          ) : (
            <>
              <Field label="Why not (optional, kept in the audit trail)" value={reason} onChangeText={setReason} maxLength={300} />
              <Button label="Dismiss" variant="secondary" busy={busy === "dismiss"} onPress={dismiss} />
              <Button label="Back" variant="ghost" onPress={() => setDismissing(false)} />
            </>
          )}
        </>
      )}
      {f.outcome === "open_proposal" && !!f.proposal_id && <Button label="Open the existing harvest" variant="secondary" onPress={() => onOpen(f.proposal_id!)} />}
      <Button label="Open client" variant="ghost" icon="person-outline" onPress={onClient} />
      {!!error && <ErrorNote message={error} />}
    </Card>
  );
}

export function TaxHarvestScreen({ onOpenRecommendation, onOpenClient }: { onOpenRecommendation: (id: string) => void; onOpenClient: (id: string) => void }) {
  const [scan, setScan] = useState<TaxScan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dismissed, setDismissed] = useState<string[]>([]);

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setScan(await api<TaxScan>("/advisor/tax/scan", { method: "POST" }));
      setDismissed([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shown = scan?.results.filter((r) => !dismissed.includes(r.client.id)) ?? [];
  const detailed = shown.filter((r) => ["suggestion", "no_saving", "open_proposal"].includes(r.outcome));
  const rest = shown.filter((r) => !detailed.includes(r));
  const suggestions = shown.filter((r) => r.outcome === "suggestion").length;
  return (
    <Screen edges={["bottom"]}>
      <H1 sub="The agent checks every purchase lot your clients hold against the capital-gains rules. You review it first: nothing is drafted, sent or traded until you approve.">Tax-loss harvesting</H1>
      <Button label={scan ? "Scan again" : "Scan my clients"} icon="trending-down-outline" busy={busy} onPress={run} style={{ marginBottom: 14 }} />
      {!!error && <ErrorNote message={error} />}
      {!scan ? (
        <Card><Empty icon="trending-down-outline">Run the scan to see which clients hold something below its purchase price. It only reads; it changes nothing.</Empty></Card>
      ) : (
        <>
          <Body muted small style={{ marginBottom: 10 }}>Scanned {scan.results.length} client{scan.results.length === 1 ? "" : "s"} at {dateTime(scan.checked_at)} · Prices: {scan.prices}</Body>
          {scan.results.length === 0 && <Card><Empty>You have no clients yet.</Empty></Card>}
          {suggestions === 0 && scan.results.length > 0 && !shown.some((r) => r.outcome === "open_proposal") && (
            <Notice tone="good">
              No client has a loss worth booking right now. The agent suggests a sale only when a holding is at least {inr(scan.thresholds.min_loss)} below
              its purchase price and booking that loss saves at least {inr(scan.thresholds.min_net_saving)} in tax after exit loads.
            </Notice>
          )}
          {detailed.map((f) => (
            <TaxResult key={f.client.id} f={f} onDismissed={() => setDismissed((d) => [...d, f.client.id])}
              onOpen={onOpenRecommendation} onClient={() => onOpenClient(f.client.id)} />
          ))}
          {rest.length > 0 && (
            <Card title="No action suggested" icon="checkmark-done-outline">
              {rest.map((f) => (
                <ListRow key={f.client.id} title={f.client.name} onPress={() => onOpenClient(f.client.id)}
                  sub={`${f.note}${f.small_losses?.length ? ` (${f.small_losses.map((s) => `${s.name} ${inr(s.unrealised_loss)}`).join(", ")})` : ""}`}
                  right={<Badge tone={TAX_LABEL[f.outcome][1]} label={TAX_LABEL[f.outcome][0]} />} />
              ))}
            </Card>
          )}
          <Body muted small style={{ marginTop: 12 }}>
            India has no statutory wash-sale rule, but a sale made only for tax can draw anti-avoidance scrutiny, so the agent swaps into a different
            fund and you confirm a commercial reason. Rules: Income-tax Act, 2025, tax year 2026-27. Short-term losses can be set against any capital
            gain; long-term losses only against long-term gains.
          </Body>
        </>
      )}
    </Screen>
  );
}

// --- Firm-wide tax harvesting (compliance and admin) --------------------------------------------------------

export function FirmTaxScreen({ onOpenProposal }: { onOpenProposal: (id: string) => void }) {
  const { data, error, refreshing, reload } = useLoad(() => api<Proposal[]>("/proposals"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const harvests = (data ?? []).filter((p) => p.kind === "tax_harvest");
  const saving = harvests.filter((p) => !["rejected", "blocked"].includes(p.status)).reduce((s, p) => s + (p.analysis?.estimated_saving ?? 0), 0);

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
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Scans every purchase lot against the capital-gains rules, and swaps into a similar fund so allocation stays put.">Tax-loss harvesting</H1>
      <Button label="Scan all clients" icon="trending-down-outline" busy={busy} onPress={scan} style={{ marginBottom: 14 }} />
      {!!note && <Notice>{note}</Notice>}
      {!!error && <ErrorNote message={error} />}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <Stat icon="wallet-outline" label="Estimated saving identified" value={inr(saving)} hint="Based on realised gains on file" />
        <Stat icon="pie-chart-outline" label="Equity short / long-term rate" value="20% / 12.5%" hint="Long-term exempt up to ₹1.25 lakh a year" />
        <Stat icon="calendar-outline" label="Loss carry-forward" value="8 years" hint="If the return is filed on time" />
      </View>
      <Card title="Harvest proposals" icon="trending-down-outline">
        {!data ? <Loading /> : harvests.length === 0 ? <Empty icon="trending-down-outline">Run a scan to find opportunities.</Empty> : harvests.map((p) => (
          <ListRow key={p.id} title={p.client_name} onPress={() => onOpenProposal(p.id)} right={<StatusBadge status={p.status} />}
            sub={`Sell ${p.legs.filter((l) => l.side === "sell").map((l) => l.name).join(", ")} · buy ${p.legs.filter((l) => l.side === "buy").map((l) => l.name).join(", ")} · saves ${inr(p.analysis?.estimated_saving ?? 0)}`} />
        ))}
      </Card>
      <Body muted small style={{ marginTop: 12 }}>India has no statutory wash-sale rule, but a sale made only for tax can draw anti-avoidance scrutiny. The adviser confirms a commercial reason. Rules: Income-tax Act, 2025, tax year 2026-27.</Body>
    </Screen>
  );
}

// --- Copilot ---------------------------------------------------------------------------------------------

interface Answer { answer: string; tools_used: string[]; sources: string[] }
const EXAMPLES = ["What is the SEBI fee cap per family?", "Which proposals are waiting?", "Which of my clients are outside their bands?", "Do I have to disclose my AI use to clients?"];

export function CopilotScreen() {
  const { c } = useTheme();
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<{ q: string; a: Answer }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ask = async (q: string) => {
    if (!q.trim()) return;
    setBusy(true);
    setError("");
    try {
      const a = await api<Answer>("/copilot/ask", { body: { question: q.trim() } });
      setHistory((h) => [{ q: q.trim(), a }, ...h]);
      setQuestion("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={["bottom"]}>
      <H1 sub="Answers from your firm's data and the rulebook, using read-only tools. You make the final decision.">Copilot</H1>
      <Card>
        <TextInput accessibilityLabel="Your question" value={question} onChangeText={setQuestion} placeholder="Ask about a client, a rule or your queue"
          placeholderTextColor={c.ink3} multiline returnKeyType="send" onSubmitEditing={() => ask(question)}
          style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, color: c.ink, backgroundColor: c.surface, padding: 12, minHeight: 48, fontSize: 16 }} />
        <Button label="Ask" icon="send-outline" busy={busy} disabled={!question.trim()} onPress={() => ask(question)} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
          {EXAMPLES.map((e) => (
            <Pressable key={e} disabled={busy} onPress={() => ask(e)} accessibilityRole="button"
              style={({ pressed }) => ({ borderWidth: 1, borderColor: c.line, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, opacity: pressed || busy ? 0.6 : 1 })}>
              <Text style={{ color: c.ink2, fontSize: 13 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
      </Card>
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      {busy && <Loading label="Thinking" />}
      {history.map(({ q, a }, i) => (
        <Card key={i} title={q} style={{ marginTop: 14 }}>
          <Body>{a.answer}</Body>
          <Body muted small style={{ marginTop: 8 }}>
            Tools: {a.tools_used.map(titleCase).join(", ") || "none"}{a.sources.length > 0 ? ` · Sources: ${a.sources.join("; ")}` : ""}
          </Body>
        </Card>
      ))}
    </Screen>
  );
}

// --- Research ----------------------------------------------------------------------------------------------

interface Instrument { id: string; code: string; name: string; asset_class: string; sub_class: string; plan: string | null; price: number; change_pct: number; research_score: number; risk_score: number }
interface News { id: string; source: string; headline: string; sentiment: number; instrument: string }
interface Feed { enabled: boolean; last_fetched: string | null; items: { id: string; title: string; link: string; category: string; relevant: boolean; published_at: string | null }[] }

/** A price history drawn as thin bars, so it needs no chart library. */
function PriceBars({ points }: { points: { ts: string; price: number }[] }) {
  const { c } = useTheme();
  if (points.length < 2) return <Body muted small>No price history yet.</Body>;
  const step = Math.max(1, Math.floor(points.length / 60));
  const sampled = points.filter((_, i) => i % step === 0);
  const prices = sampled.map((p) => p.price);
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const up = prices[prices.length - 1] >= prices[0];
  return (
    <View>
      <View accessibilityLabel={`Price from ₹${prices[0].toFixed(2)} to ₹${prices[prices.length - 1].toFixed(2)}`}
        style={{ height: 90, flexDirection: "row", alignItems: "flex-end", gap: 1 }}>
        {sampled.map((p, i) => (
          <View key={i} style={{ flex: 1, height: `${12 + ((p.price - lo) / (hi - lo || 1)) * 88}%`, backgroundColor: up ? c.good : c.critical, opacity: 0.35 + (i / sampled.length) * 0.65, borderRadius: 1 }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
        <Text style={{ color: c.ink3, fontSize: 12 }}>{new Date(sampled[0].ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</Text>
        <Text style={{ color: c.ink3, fontSize: 12 }}>Low ₹{lo.toFixed(2)} · High ₹{hi.toFixed(2)}</Text>
      </View>
    </View>
  );
}

interface Quote {
  id: string; code: string; name: string; kind: string; asset_class: string; price: number; prev_close: number; change_pct: number; live: boolean;
  source: string; symbol: string | null; price_at: string | null;
}
interface Board {
  quotes: Quote[]; source: string; last_tick: string | null;
  real?: { nse: { open: boolean | null; status: string | null; error: string | null } };
}
const SOURCE: Record<string, string> = { nse: "NSE", amfi: "AMFI NAV", manual: "Declared NAV", simulated: "Simulated" };

/** Where a price came from, and when. */
function sourceLabel(q: { source: string; price_at: string | null }) {
  const at = q.price_at ? new Date(q.price_at) : null;
  const when = !at || q.source === "simulated" ? "" : q.source === "amfi"
    ? ` · ${at.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
    : ` · ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
  return `${SOURCE[q.source] ?? q.source}${when}`;
}

/** Real NSE and AMFI prices where the instrument has them, simulated otherwise, refreshed every few seconds. */
function LiveMarket() {
  const { c } = useTheme();
  const [board, setBoard] = useState<Board | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api<Board>("/market/quotes").then((b) => live && setBoard(b)).catch(() => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => { live = false; clearInterval(t); };
  }, []);
  if (!board) return null;
  return (
    <Card title="Live market" icon="pulse-outline" sub={`${board.source}${board.last_tick ? ` · last tick ${new Date(board.last_tick).toLocaleTimeString("en-IN")}` : ""}`} style={{ marginBottom: 14 }}>
      {!!(board.real?.nse.status || board.real?.nse.error) && (
        <Text style={{ color: board.real?.nse.error ? c.warning : c.ink2, fontSize: 13, marginBottom: 6 }}>
          {[board.real?.nse.status ? `NSE: ${board.real.nse.status}.` : "", board.real?.nse.error ? `${board.real.nse.error}. Showing the last real prices.` : ""].join(" ").trim()}
        </Text>
      )}
      {board.quotes.map((q) => (
        <View key={q.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: q.live ? c.good : c.ink3 }} accessibilityLabel={q.live ? "Live" : "Not trading"} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.ink }} numberOfLines={1}>{q.name}</Text>
            <Text style={{ color: c.ink3, fontSize: 12 }}>{sourceLabel(q)}</Text>
          </View>
          <Text style={{ color: c.ink, fontWeight: "600" }}>₹{q.price.toFixed(2)}</Text>
          <Text style={{ color: q.change_pct < 0 ? c.critical : c.good, width: 64, textAlign: "right", fontWeight: "600" }}>{q.change_pct >= 0 ? "+" : ""}{q.change_pct.toFixed(2)}%</Text>
        </View>
      ))}
    </Card>
  );
}

export function ResearchScreen() {
  const { c } = useTheme();
  const instruments = useLoad(() => api<Instrument[]>("/instruments"));
  const news = useLoad(() => api<News[]>("/research/news"));
  const [relevant, setRelevant] = useState(true);
  const sebi = useLoad(() => api<Feed>(`/research/regulatory?relevant_only=${relevant}`), [relevant]);
  const [selected, setSelected] = useState<Instrument | null>(null);
  const [points, setPoints] = useState<{ ts: string; price: number }[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => { if (!selected && instruments.data?.length) setSelected(instruments.data[0]); }, [instruments.data, selected]);
  useEffect(() => { if (selected) api(`/instruments/${selected.id}/prices?days=180`).then(setPoints).catch(() => setPoints([])); }, [selected]);

  const runAgent = async () => {
    setBusy("agent");
    try {
      await api("/agents/research/run", { method: "POST" });
      await Promise.all([instruments.reload(), news.reload()]);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const refreshSebi = async () => {
    setBusy("sebi");
    try {
      const r = await api<{ new: number; relevant_new: number }>("/research/regulatory/refresh", { method: "POST" });
      setNote(r.new ? `${r.new} new SEBI updates, ${r.relevant_new} for advisers.` : "SEBI updates are already up to date.");
      await sebi.reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={() => { void instruments.reload(); void news.reload(); void sebi.reload(); }} refreshing={instruments.refreshing}>
      <H1 sub="Scores combine price behaviour with news. Funds, shares and ETFs are real, priced from AMFI and NSE; the two bonds and the AIF are fictional, and so is their news. SEBI updates are live from sebi.gov.in.">Research</H1>
      <Button label="Run research agent" icon="flask-outline" busy={busy === "agent"} disabled={!!busy} onPress={runAgent} style={{ marginBottom: 14 }} />
      {!!note && <Notice>{note}</Notice>}
      {!!instruments.error && <ErrorNote message={instruments.error} />}
      <LiveMarket />
      {selected && (
        <Card title={selected.name} icon="analytics-outline" sub={`${titleCase(selected.asset_class)} · ${titleCase(selected.sub_class)} · last ${points.length} days`} style={{ marginBottom: 14 }}>
          <PriceBars points={points} />
        </Card>
      )}
      <Card title="Universe" icon="layers-outline" sub="Tap an instrument to see its price history">
        {!instruments.data ? <Loading /> : instruments.data.map((i) => (
          <ListRow key={i.id} title={i.name} onPress={() => setSelected(i)}
            sub={`₹${i.price.toFixed(2)} · research ${i.research_score.toFixed(0)} · risk ${i.risk_score.toFixed(0)}`}
            right={<Text style={{ color: i.change_pct < 0 ? c.critical : c.good, fontWeight: "600" }}>{i.change_pct >= 0 ? "+" : ""}{i.change_pct.toFixed(2)}%</Text>} />
        ))}
      </Card>
      <Card title="SEBI updates" icon="document-text-outline" style={{ marginTop: 14 }}
        sub={sebi.data?.last_fetched ? `Live from sebi.gov.in · checked ${dateTime(sebi.data.last_fetched)}` : "Live from sebi.gov.in"}>
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
          <Button label={relevant ? "Show all" : "Only for advisers"} variant="secondary" onPress={() => setRelevant((r) => !r)} style={{ flex: 1 }} />
          <Button label="Refresh" variant="secondary" icon="refresh" busy={busy === "sebi"} disabled={!!busy} onPress={refreshSebi} style={{ flex: 1 }} />
        </View>
        {sebi.data && !sebi.data.enabled && <Body muted small>The SEBI feed is switched off on this server.</Body>}
        {!sebi.data ? <Loading /> : sebi.data.items.length === 0 ? <Empty>No updates yet.</Empty> : sebi.data.items.slice(0, 15).map((u) => (
          <ListRow key={u.id} title={u.title} onPress={() => void Linking.openURL(u.link)}
            sub={`${u.category}${u.published_at ? ` · ${new Date(u.published_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}`} />
        ))}
      </Card>
      <Card title="Company filings and news" icon="newspaper-outline" sub="Fictional, from the sandbox feed" style={{ marginTop: 14 }}>
        {!news.data?.length ? <Empty>Nothing processed yet.</Empty> : news.data.slice(0, 12).map((n) => (
          <View key={n.id} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 8 }}>
            <Body>{n.headline}</Body>
            <Body muted small>{n.source} · {n.sentiment > 0.1 ? "Positive" : n.sentiment < -0.1 ? "Negative" : "Neutral"}</Body>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
