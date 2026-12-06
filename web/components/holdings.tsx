"use client";
import { ChevronRight, CloudDownload, Layers, Plus, Search, Trash2, Wallet, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DatePicker } from "@/components/date-picker";
import { priceTime } from "@/components/market";
import { Badge, Button, Card, Empty, ErrorNote, inputClass, Loading, Notice, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { amountHint, parseRupees, readableDate } from "@/lib/money";
import { cn, rupees, title } from "@/lib/utils";

interface Lot {
  id: string; instrument_id: string; name: string; asset_class: string; plan: string | null;
  kind?: string; unit?: "shares" | "units"; quantity: number; unit_cost: number; source?: string; symbol?: string | null;
  invested: number; value: number; gain: number; acquired_on: string;
}
interface Holdings { cash: number; lots: Lot[] }

const SHARE_KINDS = ["equity", "gold", "bond"];
const KIND: Record<string, string> = { mutual_fund: "Mutual fund", equity: "Share", bond: "Bond", gold: "Gold ETF", aif: "AIF" };
const today = () => new Date().toISOString().slice(0, 10);
const rupees2 = (v: number) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Shown while a portfolio is empty: import a statement, or add holdings one at a time. */
export function StartPortfolio({ clientId, onChanged, manageHref }: { clientId: string; onChanged: () => void; manageHref: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const importSample = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/clients/${clientId}/holdings/import-sample`, { method: "POST" });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Add your investments" icon={Plus} className="mb-4 border-brand-line bg-brand-soft/40"
      description="Tell us what you already hold. Your adviser's recommendations start from your real portfolio.">
      <div className="flex flex-wrap gap-2">
        <Button icon={CloudDownload} busy={busy} onClick={importSample}>Import a statement</Button>
        <a href={manageHref} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium shadow-card hover:bg-surface-2">
          Add holdings and cash yourself
        </a>
      </div>
      <p className="mt-3 text-xs text-ink-3">
        Sandbox: the import loads a sample statement. In production it reads your Consolidated Account Statement (CAMS, KFintech, NSDL, CDSL) or the Account Aggregator network, with your consent.
      </p>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
    </Card>
  );
}

/** One search result: an investment on file, or any NSE stock or ETF not tracked yet (instrument_id null). */
interface Listing {
  instrument_id: string | null; symbol: string | null; name: string; kind: string; asset_class: string; plan: string | null;
  price: number | null; change_pct: number | null; source: string; price_at: string | null;
}
interface SearchResult { results: Listing[]; total: number; error: string | null }

const PRICE_SOURCE: Record<string, string> = { nse: "NSE", amfi: "AMFI NAV", manual: "Declared NAV", simulated: "Simulated" };

function priceLine(i: Listing) {
  if (i.price == null) return "Live price when you pick it";
  const at = i.price_at ? new Date(i.price_at) : null;
  const when = !at ? "" : i.source === "amfi" ? ` · ${at.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
    : i.source === "nse" ? ` · ${priceTime(at)}` : "";
  return `${PRICE_SOURCE[i.source] ?? i.source}${when}`;
}

function Change({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  return <span className={pct >= 0 ? "text-[var(--good-ink)]" : "text-[var(--critical-ink)]"}>{pct >= 0 ? "+" : ""}{pct.toFixed(2)}%</span>;
}

function AddHolding({ clientId, onAdded }: { clientId: string; onAdded: (h: Holdings, note: string, name: string) => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);
  const { data: found, error: loadError, loading } = useApi<SearchResult>(`/market/search?q=${encodeURIComponent(search)}&limit=30`);
  const [picked, setPicked] = useState<Listing | null>(null);
  const [picking, setPicking] = useState("");
  const [amount, setAmount] = useState("");
  const [shares, setShares] = useState("");
  const [paid, setPaid] = useState("");
  const [bought, setBought] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = found?.results ?? [];

  // While something is picked, keep its price current (NSE prices move every few seconds in market hours).
  useEffect(() => {
    if (!picked?.instrument_id) return;
    const id = picked.instrument_id;
    const t = setInterval(() => {
      api<Listing>(`/market/price/${id}`).then((row) => setPicked((p) => (p && p.instrument_id === id ? row : p))).catch(() => undefined);
    }, 15000);
    return () => clearInterval(t);
  }, [picked?.instrument_id]);

  const pick = async (i: Listing) => {
    setError("");
    if (i.instrument_id) return setPicked(i);
    setPicking(i.symbol ?? i.name);
    try {
      setPicked(await api<Listing>(`/market/listed/${encodeURIComponent(i.symbol ?? "")}`, { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPicking("");
    }
  };

  // Shares and ETFs are bought in whole shares; funds for a rupee amount.
  const byShares = !!picked && SHARE_KINDS.includes(picked.kind);
  const n = parseRupees(amount);
  const count = /^\d+$/.test(shares.trim()) ? Number(shares.trim()) : NaN;
  const perShare = paid.trim() ? parseRupees(paid) : null;
  const problems = {
    picked: picked ? "" : "Choose what you bought from the list.",
    amount: byShares
      ? (!shares ? "Enter how many shares you bought." : !(count > 0) ? "Enter a whole number of shares, for example 15."
        : perShare !== null && !(perShare > 0) ? "Enter the price per share in rupees, or leave it blank." : "")
      : !amount ? "Enter how much you invested." : Number.isNaN(n) || n <= 0 ? "Enter an amount in rupees, using numbers only." : "",
    bought: !bought ? "Enter the date you bought it." : bought > today() ? "The purchase date cannot be in the future." : bought < "1990-01-01" ? "Enter a date from 1990 onwards." : "",
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    if (problems.picked || problems.amount || problems.bought || !picked?.instrument_id) return;
    setBusy(true);
    try {
      const body = byShares
        ? { instrument_id: picked.instrument_id, quantity: count, ...(perShare ? { price: perShare } : {}), acquired_on: bought }
        : { instrument_id: picked.instrument_id, amount: n, acquired_on: bought };
      const r = await api<Holdings & { note: string }>(`/clients/${clientId}/holdings`, { body });
      onAdded(r, r.note, picked.name);
      setPicked(null);
      setAmount("");
      setShares("");
      setPaid("");
      setBought("");
      setQuery("");
      setSubmitted(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const show = (k: keyof typeof problems) => (submitted && problems[k] ? <p role="alert" className="mt-1.5 text-xs text-critical">{problems[k]}</p> : null);

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {picked ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-brand-line bg-brand-soft/40 px-3 py-2.5 text-sm">
          <div>
            <p className="font-medium">{picked.name}{picked.symbol && <span className="ml-1.5 text-xs font-normal text-ink-3">{picked.symbol}</span>}</p>
            <p className="text-xs text-ink-3">
              {KIND[picked.kind] ?? title(picked.kind)} · {title(picked.asset_class)} · now{" "}
              <span className="tabular font-medium text-ink">{picked.price != null ? rupees2(picked.price) : "—"}</span>{" "}
              <Change pct={picked.change_pct} /> · {priceLine(picked)}
            </p>
          </div>
          <button type="button" onClick={() => setPicked(null)} className="text-xs font-medium text-brand hover:underline">Change</button>
        </div>
      ) : (
        <div className="text-sm">
          <label htmlFor="holding-search" className="mb-1.5 block font-medium">What did you buy?</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <input id="holding-search" className={cn(inputClass, "pl-9")} value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Any NSE stock or ETF by name or symbol, or a fund" autoComplete="off" />
          </div>
          {loadError && <div className="mt-2"><ErrorNote message={loadError} /></div>}
          {found?.error && <p className="mt-2 text-xs text-[var(--warning-ink)]">{found.error}</p>}
          {!found && !loadError && <p className="mt-2 text-xs text-ink-3">Loading the list…</p>}
          {found && (
            <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line" role="listbox" aria-label="Investments" aria-busy={loading}>
              {matches.length === 0 && <li className="px-3 py-3 text-ink-3">Nothing matches. Try the NSE symbol, for example RELIANCE.</li>}
              {matches.map((i) => (
                <li key={i.instrument_id ?? i.symbol ?? i.name}>
                  <button type="button" role="option" aria-selected={false} disabled={!!picking} onClick={() => pick(i)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-2 disabled:opacity-60">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{i.name}{i.symbol && <span className="ml-1.5 text-xs font-normal text-ink-3">{i.symbol}</span>}</span>
                      <span className="block text-xs text-ink-3">{KIND[i.kind] ?? title(i.kind)} · {title(i.asset_class)}{i.plan ? ` · ${title(i.plan)} plan` : ""} · {picking === (i.symbol ?? i.name) ? "Getting the live price…" : priceLine(i)}</span>
                    </span>
                    <span className="tabular shrink-0 text-right text-xs">
                      {i.price != null && <span className="block font-medium text-ink">{rupees2(i.price)}</span>}
                      <Change pct={i.change_pct} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1.5 text-xs text-ink-3">
            {found ? `${found.total.toLocaleString("en-IN")} ${search ? "matches" : "shown"}. ` : ""}Every stock and ETF listed on NSE, with live NSE prices; mutual funds use AMFI&apos;s daily NAV.
          </p>
          {show("picked")}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {byShares ? (
          <div className="grid gap-4 text-sm sm:col-span-2 sm:grid-cols-2">
            <div>
              <label htmlFor="holding-shares" className="mb-1.5 block font-medium">Number of shares</label>
              <input id="holding-shares" className={inputClass} inputMode="numeric" value={shares} onChange={(e) => setShares(e.target.value)} placeholder="For example 15" />
              {show("amount") ?? <p className="mt-1.5 text-xs text-ink-3">Shares trade in whole numbers</p>}
            </div>
            <div>
              <label htmlFor="holding-paid" className="mb-1.5 block font-medium">Price per share <span className="font-normal text-ink-3">(optional)</span></label>
              <input id="holding-paid" className={inputClass} inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="Leave blank for that day's close" />
              <p className="mt-1.5 text-xs text-ink-3">
                {count > 0 && perShare && perShare > 0 ? `${count.toLocaleString("en-IN")} × ${rupees2(perShare)} = ${rupees2(count * perShare)}`
                  : "From your contract note. Blank: NSE's closing price that day"}
              </p>
            </div>
          </div>
        ) : (
          <div className="text-sm">
            <label htmlFor="holding-amount" className="mb-1.5 block font-medium">Amount you invested</label>
            <input id="holding-amount" className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="For example 50000" />
            {show("amount") ?? <p className="mt-1.5 text-xs text-ink-3">{amountHint(amount, "In rupees, for this one purchase")}</p>}
          </div>
        )}
        <div className="text-sm">
          <label htmlFor="holding-date" className="mb-1.5 block font-medium">When you bought it</label>
          <DatePicker id="holding-date" value={bought} onChange={setBought} fromYear={1990} toYear={new Date().getFullYear()} noFuture todayButton
            placeholder="Choose the date you bought it" invalid={!!show("bought")} />
          {show("bought") ?? <p className="mt-1.5 text-xs text-ink-3">The price on that day becomes your cost</p>}
        </div>
      </div>
      {error && <ErrorNote message={error} />}
      <Button type="submit" icon={Plus} busy={busy}>Add this holding</Button>
    </form>
  );
}

/** One investment held, with every purchase of it. */
interface LotGroup {
  instrument_id: string; name: string; asset_class: string; plan: string | null; unit: "shares" | "units"; symbol?: string | null;
  quantity: number; invested: number; value: number; gain: number; lots: Lot[]; fromBroker: boolean;
}

function groupLots(lots: Lot[]): LotGroup[] {
  const by = new Map<string, LotGroup>();
  for (const lot of lots) {
    const g = by.get(lot.instrument_id) ?? {
      instrument_id: lot.instrument_id, name: lot.name, asset_class: lot.asset_class, plan: lot.plan, symbol: lot.symbol,
      unit: lot.unit === "shares" ? "shares" : "units", quantity: 0, invested: 0, value: 0, gain: 0, lots: [], fromBroker: false,
    };
    g.quantity += lot.quantity;
    g.invested += lot.invested;
    g.value += lot.value;
    g.gain += lot.gain;
    g.fromBroker ||= lot.source === "angelone";
    g.lots.push(lot);
    by.set(lot.instrument_id, g);
  }
  for (const g of by.values()) g.lots.sort((a, b) => a.acquired_on.localeCompare(b.acquired_on));
  return [...by.values()];
}

const qtyText = (q: number, unit: "shares" | "units" | undefined) =>
  unit === "shares" ? `${Math.round(q).toLocaleString("en-IN")} ${Math.round(q) === 1 ? "share" : "shares"}` : `${q.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units`;

/** What sits under the name: one purchase in full, or the total, the average price and how many purchases. */
function groupSummary(g: LotGroup) {
  if (g.fromBroker) return `${qtyText(g.quantity, g.unit)} · average ${rupees2(g.invested / (g.quantity || 1))} · from Angel One`;
  if (g.lots.length === 1) {
    const lot = g.lots[0];
    return `${qtyText(lot.quantity, g.unit)} at ${rupees2(lot.unit_cost)} · bought ${readableDate(lot.acquired_on)}`;
  }
  return `${qtyText(g.quantity, g.unit)} · average ${rupees2(g.invested / (g.quantity || 1))} · ${g.lots.length} purchases`;
}

function HoldingGroup({ g, canEdit, removing, onAskRemove, onRemove }: {
  g: LotGroup; canEdit: boolean; removing: string | null; onAskRemove: (id: string | null) => void; onRemove: (lot: Lot) => void;
}) {
  const [open, setOpen] = useState(false);
  const many = g.lots.length > 1;
  const gainCell = (v: number) => <span className={v < 0 ? "text-critical" : "text-good"}>{v < 0 ? "" : "+"}{rupees(v)}</span>;
  const removeButton = (lot: Lot, label: string) => canEdit && (removing === lot.id ? (
    <span className="inline-flex gap-1">
      <Button size="sm" variant="danger" onClick={() => onRemove(lot)}>Remove</Button>
      <Button size="sm" variant="ghost" onClick={() => onAskRemove(null)}>Keep</Button>
    </span>
  ) : <Button size="sm" variant="ghost" icon={Trash2} aria-label={label} onClick={() => onAskRemove(lot.id)} />);
  return (
    <>
      <tr className={cn(many && "cursor-pointer hover:bg-surface-2/60")} onClick={many ? () => setOpen((o) => !o) : undefined}>
        <Td>
          <span className="flex items-start gap-1.5">
            {many && <ChevronRight className={cn("mt-0.5 size-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} aria-hidden />}
            <span>
              {many ? (
                <button type="button" aria-expanded={open} className="text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{g.name}</button>
              ) : <span className="font-medium">{g.name}</span>}
              {g.symbol && <span className="ml-1.5 text-xs text-ink-3">{g.symbol}</span>}
              <span className="block text-xs text-ink-3">{groupSummary(g)}</span>
              <span className="block text-xs text-ink-3">{title(g.asset_class)}</span>
              {g.plan === "regular" && <Badge tone="serious" className="mt-1">Regular plan</Badge>}
            </span>
          </span>
        </Td>
        <Td right className="whitespace-nowrap text-ink-2">{qtyText(g.quantity, g.unit)}</Td>
        <Td right>{rupees(g.invested)}</Td>
        <Td right>{rupees(g.value)}</Td>
        <Td right>{gainCell(g.gain)}</Td>
        <Td right>{!many && removeButton(g.lots[0], `Remove ${g.name}`)}</Td>
      </tr>
      {many && open && g.lots.map((lot) => (
        <tr key={lot.id} className="bg-surface-2/40 text-sm">
          <Td className="pl-9 text-ink-2">{readableDate(lot.acquired_on)} · {qtyText(lot.quantity, g.unit)} at {rupees2(lot.unit_cost)}</Td>
          <Td right className="whitespace-nowrap text-ink-3">{qtyText(lot.quantity, g.unit)}</Td>
          <Td right className="text-ink-2">{rupees(lot.invested)}</Td>
          <Td right className="text-ink-2">{rupees(lot.value)}</Td>
          <Td right>{gainCell(lot.gain)}</Td>
          <Td right>{removeButton(lot, `Remove the ${readableDate(lot.acquired_on)} purchase of ${g.name}`)}</Td>
        </tr>
      ))}
    </>
  );
}

/** Every purchase on file, with add, remove and cash. Clients and their adviser can edit; compliance only reads. */
export function HoldingsManager({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useApi<Holdings>(`/clients/${clientId}/holdings`);
  const [local, setLocal] = useState<Holdings | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState("");
  const [cash, setCash] = useState<string | null>(null);
  const [cashBusy, setCashBusy] = useState(false);
  const [cashMsg, setCashMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [importing, setImporting] = useState(false);

  const h = local ?? data;
  // Arriving from a dashboard's Holdings title (#holdings): the card only exists once the data is in, so scroll then.
  const ready = !!h;
  useEffect(() => {
    if (ready && window.location.hash === "#holdings") document.getElementById("holdings")?.scrollIntoView({ block: "start" });
  }, [ready]);
  if (error) return <ErrorNote message={error} />;
  if (loading && !h) return <Loading />;
  if (!h) return null;
  const cashText = cash ?? (h.cash ? String(Math.round(h.cash)) : "");
  const invested = h.lots.reduce((s, x) => s + x.invested, 0);
  // While Angel One supplies the holdings, they are changed there: no adding, removing or cash editing here.
  const fromBroker = h.lots.some((x) => x.source === "angelone");
  const value = h.lots.reduce((s, x) => s + x.value, 0);

  const saveCash = async () => {
    const amount = parseRupees(cashText || "0");
    setCashMsg(null);
    if (Number.isNaN(amount)) return setCashMsg({ ok: false, text: "Enter an amount in rupees, using numbers only." });
    setCashBusy(true);
    try {
      setLocal(await api<Holdings>(`/clients/${clientId}/cash`, { method: "PUT", body: { amount } }));
      setCashMsg({ ok: true, text: "Cash saved." });
    } catch (e) {
      setCashMsg({ ok: false, text: (e as Error).message });
    } finally {
      setCashBusy(false);
    }
  };

  const remove = async (lot: Lot) => {
    setActionError("");
    try {
      setLocal(await api<Holdings>(`/clients/${clientId}/holdings/${lot.id}`, { method: "DELETE" }));
      setRemoving(null);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  const importSample = async () => {
    setImporting(true);
    setActionError("");
    try {
      setLocal(await api<Holdings>(`/clients/${clientId}/holdings/import-sample`, { method: "POST" }));
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {added && <Notice tone="good">{added}</Notice>}
      {canEdit && !fromBroker && (
        <Card title={adding ? "Add a holding" : "Add investments"} icon={Plus}
          description="One purchase at a time: what was bought, for how much, and when. Each keeps its own date and cost, because tax depends on them."
          action={adding ? <Button variant="ghost" size="sm" icon={X} onClick={() => setAdding(false)}>Close</Button> : undefined}>
          {adding ? (
            <AddHolding clientId={clientId} onAdded={(next, note, name) => { setLocal(next); setAdded(`Added ${name}.${note ? ` ${note}` : ""}`); void reload(); }} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button icon={Plus} onClick={() => { setAdding(true); setAdded(""); }}>Add a holding</Button>
              {h.lots.length === 0 && <Button variant="secondary" icon={CloudDownload} busy={importing} onClick={importSample}>Import a statement</Button>}
            </div>
          )}
        </Card>
      )}

      <Card title="Cash to invest" icon={Wallet} description={fromBroker ? "Available funds in your Angel One account" : "Money in the bank that should be part of the advice"}>
        {canEdit && !fromBroker ? (
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-56 flex-1 text-sm">
              <label htmlFor="cash" className="sr-only">Cash in rupees</label>
              <input id="cash" className={inputClass} inputMode="decimal" value={cashText} onChange={(e) => { setCash(e.target.value); setCashMsg(null); }} placeholder="0" />
              <p className="mt-1.5 text-xs text-ink-3">{amountHint(cashText, "For example 75000")}</p>
            </div>
            <Button variant="secondary" busy={cashBusy} onClick={saveCash}>Save cash</Button>
          </div>
        ) : <p className="tabular text-lg font-semibold">{rupees(h.cash)}</p>}
        {cashMsg && <p role={cashMsg.ok ? "status" : "alert"} className={cn("mt-2 text-sm", cashMsg.ok ? "text-good" : "text-critical")}>{cashMsg.text}</p>}
      </Card>

      <Card id="holdings" title="Holdings on file" icon={Layers}
        description={h.lots.length ? `${groupLots(h.lots).length} ${groupLots(h.lots).length === 1 ? "investment" : "investments"} · invested ${rupees(invested)} · worth ${rupees(value)}` : undefined}>
        {actionError && <div className="mb-3"><ErrorNote message={actionError} /></div>}
        {h.lots.length === 0 ? <Empty icon={Layers}>No holdings yet.{canEdit ? " Add one above, or import a statement." : ""}</Empty> : (
          <Table head={["Investment", "Quantity", "Invested", "Worth now", "Gain", ""]} align={["left", "right", "right", "right", "right", "right"]} minWidth={760}>
            {groupLots(h.lots).map((g) => (
              <HoldingGroup key={g.instrument_id} g={g} canEdit={canEdit && !fromBroker}
                removing={removing} onAskRemove={setRemoving} onRemove={remove} />
            ))}
          </Table>
        )}
        {canEdit && !fromBroker && h.lots.length > 0 && <p className="mt-3 text-xs text-ink-3">Removing only corrects the record here. It does not sell anything.</p>}
        {fromBroker && <p className="mt-3 text-xs text-ink-3">These holdings come from Angel One. Angel One gives an average price, not each purchase date, so the date shown is the day they were synced.</p>}
      </Card>
    </div>
  );
}
