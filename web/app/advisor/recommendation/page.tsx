"use client";
import { Calculator, History, RotateCcw, Send, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ImpactPanel, MessageThread, PageState, RecommendationBadge, RecommendationBody, SaveIndicator, useAutosave,
  type Impact, type Recommendation,
} from "@/components/advisory";
import { Badge, Button, Card, ErrorNote, Notice, PageHeader, inputClass } from "@/components/ui";
import { api, useApi, useQueryParam } from "@/lib/api";
import { parseRupees, rupeesReadback } from "@/lib/money";
import { dateTime } from "@/lib/utils";

interface LegDraft {
  instrument_id: string;
  name: string;
  side: "buy" | "sell";
  /** Funds: rupees. */
  amount: string;
  /** Shares and ETFs: a whole number of shares. */
  quantity: string;
  /** "shares" for stocks and ETFs, "rupees" for funds. */
  unit: "shares" | "rupees";
  price: number;
  reason: string;
}

interface Form {
  summary: string;
  legs: LegDraft[];
  rationale: string;
  risks: string;
  assumptions: string;
  client_note: string;
}

/** A search result: on file (instrument_id set) or any NSE stock or ETF not tracked yet. */
interface Listing { instrument_id: string | null; symbol: string | null; name: string; kind: string; asset_class: string; price: number | null }

const SHARE_KINDS = ["equity", "gold", "bond"];
const wholeShares = (v: string) => /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN;
const inr2 = (v: number) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
interface GateCheck { code: string; label: string; passed: boolean; detail: string }

function fromRecommendation(r: Recommendation): Form {
  return {
    summary: r.summary === "Recommendation from your adviser" ? "" : r.summary,
    legs: r.legs.map((l) => {
      const leg = l as unknown as { instrument_id: string; unit?: string; kind?: string; quantity: number; price?: number };
      const unit = (leg.unit ?? (SHARE_KINDS.includes(leg.kind ?? "") ? "shares" : "rupees")) as "shares" | "rupees";
      return { instrument_id: leg.instrument_id, name: l.name, side: l.side, unit, reason: l.reason,
        amount: unit === "rupees" ? String(l.amount) : "", quantity: unit === "shares" ? String(Math.round(leg.quantity)) : "",
        price: leg.price ?? (leg.quantity ? l.amount / leg.quantity : 0) };
    }),
    rationale: r.rationale, risks: r.risks, assumptions: r.assumptions, client_note: r.client_note,
  };
}

function toBody(f: Form) {
  return {
    summary: f.summary, rationale: f.rationale, risks: f.risks, assumptions: f.assumptions, client_note: f.client_note,
    // Shares and ETFs are ordered as a whole number of shares; funds as a rupee amount.
    legs: f.legs.filter((l) => l.instrument_id && (l.unit === "shares" ? wholeShares(l.quantity) > 0 : parseRupees(l.amount) > 0))
      .map((l) => (l.unit === "shares"
        ? { instrument_id: l.instrument_id, side: l.side, quantity: wholeShares(l.quantity), reason: l.reason }
        : { instrument_id: l.instrument_id, side: l.side, amount: parseRupees(l.amount), reason: l.reason })),
  };
}

function InstrumentPicker({ onPick }: { onPick: (i: Listing & { instrument_id: string; price: number }) => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Listing[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (q.trim().length < 2) return setRows([]);
    const t = setTimeout(() => api<{ results: Listing[] }>(`/market/search?q=${encodeURIComponent(q)}&limit=20`)
      .then((r) => setRows(r.results)).catch(() => setRows([])), 200);
    return () => clearTimeout(t);
  }, [q]);
  const choose = async (r: Listing) => {
    setError("");
    try {
      setBusy(r.symbol ?? r.name);
      // A stock not tracked yet is added first, with its live NSE price.
      const row = r.instrument_id ? r : await api<Listing>(`/market/listed/${encodeURIComponent(r.symbol ?? "")}`, { method: "POST" });
      onPick({ ...row, instrument_id: row.instrument_id!, price: row.price ?? 0 });
      setQ("");
      setRows([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="relative">
      <label htmlFor="pick" className="sr-only">Add an investment</label>
      <input id="pick" className={inputClass} placeholder="Add an investment: any NSE stock or ETF, or a fund" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {error && <p className="mt-1 text-xs text-[var(--critical-ink)]" role="alert">{error}</p>}
      {rows.length > 0 && (
        <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-surface shadow-overlay">
          {rows.map((r) => (
            <li key={r.instrument_id ?? r.symbol ?? r.name}>
              <button type="button" disabled={!!busy} className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-60" onClick={() => choose(r)}>
                <span>{r.name} <span className="text-ink-3">· {r.symbol ?? r.asset_class}{busy === (r.symbol ?? r.name) ? " · getting the live price…" : ""}</span></span>
                {r.price != null && <span className="tabular shrink-0 text-ink-3">{inr2(r.price)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Editor({ rec, onSaved }: { rec: Recommendation; onSaved: (r: Recommendation) => void }) {
  const [form, setForm] = useState<Form>(() => fromRecommendation(rec));
  const [section, setSection] = useState("summary");
  const [restored, setRestored] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [impact, setImpact] = useState<Impact | null>(null);
  const [checks, setChecks] = useState<GateCheck[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [noteDrafted, setNoteDrafted] = useState(false);
  const target = useMemo(() => ({ kind: "recommendation", ref_id: rec.id, client_id: rec.client_id }), [rec.id, rec.client_id]);
  const { state, savedAt, retry } = useAutosave(target, form, section, ready);
  const formRef = useRef<HTMLDivElement>(null);

  // Reopen the latest saved draft, and the part of the form that was being edited. Restoring never publishes.
  const initial = useRef(rec);
  useEffect(() => {
    const first = initial.current;
    api<{ payload: Form; section: string; updated_at: string } | null>(`/drafts?kind=recommendation&ref_id=${first.id}&client_id=${first.client_id}`)
      .then((d) => {
        if (d?.payload) {
          setForm({ ...fromRecommendation(first), ...d.payload });
          setSection(d.section || "summary");
          setRestored(d.updated_at);
          setTimeout(() => document.getElementById(`sec-${d.section}`)?.focus(), 50);
        }
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setLeg = (i: number, patch: Partial<LegDraft>) => set("legs", form.legs.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const focus = (s: string) => () => setSection(s);

  const persist = useCallback(async () => {
    const r = await api<Recommendation>(`/recommendations/${rec.id}`, { method: "PATCH", body: toBody(form) });
    onSaved(r);
    return r;
  }, [form, rec.id, onSaved]);

  const run = async (what: string, step: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try {
      await step();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const estimate = () => run("impact", async () => {
    await persist();
    setImpact(await api<Impact>(`/recommendations/${rec.id}/impact`));
  });
  const preview = () => run("checks", async () => {
    await persist();
    const r = await api<{ checks: GateCheck[] }>(`/proposals/${rec.id}/preview-gate`, { method: "POST" });
    setChecks(r.checks);
  });
  // The agent drafts the note into the field; the adviser reads and corrects it before it can go out.
  const writeNote = () => run("note", async () => {
    await persist();
    const r = await api<Recommendation>(`/recommendations/${rec.id}/note`, { method: "POST" });
    set("client_note", r.client_note);
    setNoteDrafted(true);
    onSaved(r);
    setTimeout(() => document.getElementById("sec-note")?.focus(), 50);
  });
  const publish = () => run("publish", async () => {
    await persist();
    onSaved(await api<Recommendation>(`/recommendations/${rec.id}/publish`, { method: "POST" }));
    setConfirming(false);
  });

  const rationaleShort = form.rationale.trim().length < 20;
  const noNote = !form.client_note.trim();
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div ref={formRef} className="space-y-5">
        {restored && <Notice>Restored your unsaved changes from {dateTime(restored)}.</Notice>}
        <Card title="Recommendation" action={<SaveIndicator state={state} savedAt={savedAt} onRetry={retry} />}>
          <div className="space-y-4 pb-3">
            <div>
              <label htmlFor="sec-summary" className="mb-1 block text-sm font-medium">Headline</label>
              <input id="sec-summary" className={inputClass} maxLength={300} value={form.summary} onFocus={focus("summary")}
                onChange={(e) => set("summary", e.target.value)} placeholder="For example: Move the idle cash into a low-cost index fund" />
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-medium">Trades</legend>
              <ul className="space-y-3">
                {form.legs.map((l, i) => (
                  <li key={i} className="rounded-lg border border-line p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium">{l.name}</p>
                      <button type="button" aria-label={`Remove ${l.name}`} onClick={() => set("legs", form.legs.filter((_, j) => j !== i))} className="rounded p-1 text-ink-3 hover:bg-surface-2"><Trash2 className="size-4" /></button>
                    </div>
                    <div className="mt-2 grid items-start gap-2 sm:grid-cols-[120px_1fr]">
                      <select aria-label="Buy or sell" className={inputClass} value={l.side} onFocus={focus("trades")} onChange={(e) => setLeg(i, { side: e.target.value as "buy" | "sell" })}>
                        <option value="buy">Buy</option><option value="sell">Sell</option>
                      </select>
                      {l.unit === "shares" ? (
                        <div>
                          <input aria-label="Number of shares" className={inputClass} inputMode="numeric" value={l.quantity} onFocus={focus("trades")} onChange={(e) => setLeg(i, { quantity: e.target.value })} placeholder="Number of shares" />
                          <p className="mt-1 text-xs text-ink-3">
                            {!l.quantity ? `Traded in whole shares · ${inr2(l.price)} a share now`
                              : Number.isFinite(wholeShares(l.quantity)) && wholeShares(l.quantity) > 0
                                ? `${wholeShares(l.quantity).toLocaleString("en-IN")} × ${inr2(l.price)} ≈ ${inr2(wholeShares(l.quantity) * l.price)}`
                                : "Enter a whole number of shares"}
                          </p>
                        </div>
                      ) : (
                        <div>
                          <input aria-label="Amount in rupees" className={inputClass} inputMode="decimal" value={l.amount} onFocus={focus("trades")} onChange={(e) => setLeg(i, { amount: e.target.value })} placeholder="Amount in ₹" />
                          <p className="mt-1 text-xs text-ink-3">{l.amount ? (Number.isFinite(parseRupees(l.amount)) ? `${rupeesReadback(parseRupees(l.amount))} · units allotted at the day's NAV` : "Enter an amount in rupees") : "Mutual funds are bought for an amount"}</p>
                        </div>
                      )}
                    </div>
                    <input aria-label="Why" className={`${inputClass} mt-2`} maxLength={300} value={l.reason} onFocus={focus("trades")} onChange={(e) => setLeg(i, { reason: e.target.value })} placeholder="Why this trade" />
                  </li>
                ))}
              </ul>
              <div className="mt-3" id="sec-trades" tabIndex={-1}>
                <InstrumentPicker onPick={(ins) => {
                  setSection("trades");
                  const unit = SHARE_KINDS.includes(ins.kind) ? "shares" : "rupees";
                  set("legs", [...form.legs, { instrument_id: ins.instrument_id, name: ins.name, side: "buy", amount: "", quantity: "", unit, price: ins.price, reason: "" }]);
                }} />
              </div>
            </fieldset>

            <div>
              <label htmlFor="sec-rationale" className="mb-1 block text-sm font-medium">Rationale <span className="font-normal text-ink-3">(required)</span></label>
              <textarea id="sec-rationale" rows={5} maxLength={4000} className={inputClass} value={form.rationale} onFocus={focus("rationale")}
                onChange={(e) => set("rationale", e.target.value)} placeholder="Why this is right for this client: their goals, risk profile and situation." />
              {rationaleShort && form.rationale && <p className="mt-1 text-xs text-ink-3">At least 20 characters.</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="sec-risks" className="mb-1 block text-sm font-medium">Material risks</label>
                <textarea id="sec-risks" rows={4} maxLength={4000} className={inputClass} value={form.risks} onFocus={focus("risks")} onChange={(e) => set("risks", e.target.value)} />
              </div>
              <div>
                <label htmlFor="sec-assumptions" className="mb-1 block text-sm font-medium">Assumptions</label>
                <textarea id="sec-assumptions" rows={4} maxLength={4000} className={inputClass} value={form.assumptions} onFocus={focus("assumptions")} onChange={(e) => set("assumptions", e.target.value)} />
              </div>
            </div>
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="sec-note" className="block text-sm font-medium">Note in plain words <span className="font-normal text-ink-3">(required; the client reads this first)</span></label>
                <Button size="sm" variant="ghost" icon={Sparkles} busy={busy === "note"} disabled={!!busy || !form.legs.length} onClick={writeNote}>
                  {form.client_note.trim() ? "Draft it again" : "Draft it for me"}
                </Button>
              </div>
              <textarea id="sec-note" rows={5} maxLength={4000} className={inputClass} value={form.client_note} onFocus={focus("note")}
                onChange={(e) => { set("client_note", e.target.value); setNoteDrafted(false); }} />
              {noteDrafted && <p className="mt-1 text-xs text-ink-3">Drafted by the AI from the trades. Read it and correct anything before you publish: you are responsible for what the client reads.</p>}
            </div>
          </div>
        </Card>
        {error && <ErrorNote message={error} />}
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card title="Before you publish">
          <div className="space-y-2 pb-3">
            <Button variant="secondary" className="w-full" icon={Calculator} busy={busy === "impact"} disabled={!!busy || !form.legs.length} onClick={estimate}>Estimate impact</Button>
            <Button variant="secondary" className="w-full" icon={ShieldCheck} busy={busy === "checks"} disabled={!!busy || !form.legs.length} onClick={preview}>Run compliance checks</Button>
            {!confirming ? (
              <Button className="w-full" icon={Send} disabled={!!busy || !form.legs.length || rationaleShort || noNote} onClick={() => setConfirming(true)}>Publish to client</Button>
            ) : (
              <div className="rounded-lg border border-brand-line bg-brand-soft/50 p-3 text-sm">
                <p>The client will be notified and can approve, decline or ask a question. Publishing places no trade.</p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" busy={busy === "publish"} onClick={publish}>Publish</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
                </div>
              </div>
            )}
            {!form.legs.length ? <p className="text-xs text-ink-3">Add at least one trade.</p>
              : rationaleShort ? <p className="text-xs text-ink-3">Write the rationale: at least 20 characters.</p>
              : noNote && <p className="text-xs text-ink-3">Add the note in plain words, or have it drafted and read it.</p>}
          </div>
        </Card>
        {impact && <Card title="Expected impact"><div className="pb-3"><ImpactPanel impact={impact} /></div></Card>}
        {checks && (
          <Card title="Compliance checks" description="Checks marked as client steps pass only when the client approves.">
            <ul className="space-y-1.5 pb-3 text-sm">
              {checks.map((c) => (
                <li key={c.code} className="flex gap-2">
                  <Badge tone={c.passed ? "good" : c.code === "CLIENT_CONFIRMATION" || c.code === "ADVISER_APPROVAL" ? "neutral" : "critical"}>{c.passed ? "Pass" : "Open"}</Badge>
                  <span><span className="font-medium">{c.label}.</span> <span className="text-ink-2">{c.detail}</span></span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Published({ rec, onChange }: { rec: Recommendation; onChange: (r: Recommendation) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const revise = async () => {
    setBusy(true);
    setError("");
    try {
      onChange(await api<Recommendation>(`/recommendations/${rec.id}/revise`, { method: "POST" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card title="What the client sees"><div className="pb-4"><RecommendationBody rec={rec} /></div></Card>
      <div className="space-y-4">
        {rec.status === "adviser_approved" && (
          <Card title="Waiting for the client">
            <div className="pb-3 text-sm">
              <p className="text-ink-2">You can take it back to change it. The client keeps seeing this version until you publish again.</p>
              <Button className="mt-3" variant="secondary" icon={RotateCcw} busy={busy} onClick={revise}>Revise</Button>
              {error && <div className="mt-2"><ErrorNote message={error} /></div>}
            </div>
          </Card>
        )}
        <Card title="Versions sent" icon={History}>
          <ul className="space-y-1.5 pb-3 text-sm">
            {rec.versions?.map((v) => <li key={v.version}>v{v.version} · {v.published_by} · {dateTime(v.published_at)}</li>)}
          </ul>
        </Card>
        <MessageThread rec={rec} onChange={onChange} canWrite={rec.status === "adviser_approved"} />
      </div>
    </div>
  );
}

export default function RecommendationPage() {
  const id = useQueryParam("id");
  const { data, error, status, loading, setData } = useApi<Recommendation>(id ? `/recommendations/${id}` : null, { live: true });
  const update = useCallback((r: Recommendation) => setData(r), [setData]);
  return (
    <PageState loading={loading || !data} error={error} status={status}>
      {data && (
        <>
          <PageHeader back={{ href: `/advisor/client/?id=${data.client_id}&tab=advice`, label: data.client_name }}
            title={data.status === "proposed" ? (data.version ? "Revise recommendation" : "Draft recommendation") : data.summary}
            subtitle={data.status !== "proposed" ? `For ${data.client_name}. Version ${data.version}, as the client sees it.`
              : data.origin === "system" ? "Started from a system proposal. Review it, explain it and publish it, or leave it."
              : `For ${data.client_name}. Drafts are private until you publish.`}
            action={<RecommendationBadge rec={data} />} />
          {data.status === "proposed" ? <Editor rec={data} onSaved={update} /> : <Published rec={data} onChange={update} />}
        </>
      )}
    </PageState>
  );
}

