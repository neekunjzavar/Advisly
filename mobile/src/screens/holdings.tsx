// A client's own investments: see every purchase, add one, remove one, set cash, or import a statement.
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { api } from "../api";
import type { ClientStack } from "../nav";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, Empty, ErrorNote, Field, H1, inr, Loading, Notice, Screen, titleCase, type ViewHandle } from "../ui";
import { SHARE_KINDS, wholeShares } from "../legs";
import { parsePastDate, parseRupees, readableDate, rupeesReadback } from "../validation";

interface Lot {
  id: string; instrument_id: string; name: string; asset_class: string; plan: string | null;
  unit?: "shares" | "units"; quantity: number; unit_cost: number; source?: string; symbol?: string | null;
  invested: number; value: number; gain: number; acquired_on: string;
}
interface Holdings { cash: number; lots: Lot[] }

const KIND: Record<string, string> = { mutual_fund: "Mutual fund", equity: "Share", bond: "Bond", gold: "Gold ETF", aif: "AIF" };

/** The statement import and "add" actions, shown on the home screen while the portfolio is empty and here. */
export function StartPortfolio({ clientId, onChanged }: { clientId: string; onChanged: () => void }) {
  const navigation = useNavigation<NativeStackNavigationProp<ClientStack>>();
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
    <Card title="Add your investments" icon="add-circle-outline" tone="brand"
      sub="Tell us what you already hold. Your adviser's recommendations start from your real portfolio.">
      <Button label="Import a statement" icon="cloud-download-outline" busy={busy} onPress={importSample} />
      <Body muted small style={{ marginTop: 6 }}>
        Sandbox: this loads a sample statement. In production it reads your Consolidated Account Statement (CAMS, KFintech, NSDL, CDSL) or the Account Aggregator network, with your consent.
      </Body>
      {!!error && <View style={{ marginTop: 8 }}><ErrorNote message={error} /></View>}
      <Button label="Add a holding yourself" variant="secondary" icon="create-outline" onPress={() => navigation.navigate("AddHolding")} />
      <Button label="I only have cash to invest" variant="ghost" onPress={() => navigation.navigate("Holdings")} />
    </Card>
  );
}

interface LotGroup {
  instrument_id: string; name: string; plan: string | null; unit: "shares" | "units"; symbol?: string | null;
  quantity: number; invested: number; value: number; gain: number; lots: Lot[]; fromBroker: boolean;
}

function groupLots(lots: Lot[]): LotGroup[] {
  const by = new Map<string, LotGroup>();
  for (const lot of lots) {
    const g = by.get(lot.instrument_id) ?? { instrument_id: lot.instrument_id, name: lot.name, plan: lot.plan, symbol: lot.symbol,
      unit: lot.unit === "shares" ? "shares" : "units", quantity: 0, invested: 0, value: 0, gain: 0, lots: [], fromBroker: false };
    g.quantity += lot.quantity;
    g.invested += lot.invested;
    g.value += lot.value;
    g.gain += lot.gain;
    g.fromBroker = g.fromBroker || lot.source === "angelone";
    g.lots.push(lot);
    by.set(lot.instrument_id, g);
  }
  for (const g of by.values()) g.lots.sort((a, b) => a.acquired_on.localeCompare(b.acquired_on));
  return [...by.values()];
}

const qtyText = (q: number, unit: "shares" | "units") =>
  unit === "shares" ? `${Math.round(q)} ${Math.round(q) === 1 ? "share" : "shares"}` : `${q.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units`;
const price2 = (v: number) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One investment: the total, and (tap) every purchase of it with its date, quantity and price. */
function HoldingGroup({ g, canEdit, removing, onAskRemove, onRemove }: {
  g: LotGroup; canEdit: boolean; removing: string | null; onAskRemove: (id: string | null) => void; onRemove: (lot: Lot) => void;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const many = g.lots.length > 1;
  const one = g.lots[0];
  const summary = g.fromBroker ? `${qtyText(g.quantity, g.unit)} · average ${price2(g.invested / (g.quantity || 1))} · from Angel One`
    : many ? `${qtyText(g.quantity, g.unit)} · average ${price2(g.invested / (g.quantity || 1))} · ${g.lots.length} purchases`
      : `${qtyText(one.quantity, g.unit)} at ${price2(one.unit_cost)} · bought ${readableDate(one.acquired_on)}`;
  const removeControl = (lot: Lot, label: string) => !canEdit ? null : removing === lot.id ? (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
      <Button label="Yes, remove it" variant="danger" style={{ flex: 1 }} onPress={() => onRemove(lot)} />
      <Button label="Keep" variant="secondary" style={{ flex: 1 }} onPress={() => onAskRemove(null)} />
    </View>
  ) : (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => onAskRemove(lot.id)} hitSlop={8} style={{ marginTop: 6, alignSelf: "flex-start" }}>
      <Text style={{ color: c.ink3, fontSize: 13 }}>Remove</Text>
    </Pressable>
  );
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 10 }}>
      <Pressable disabled={!many} onPress={() => setOpen((o) => !o)} accessibilityRole={many ? "button" : undefined}
        accessibilityState={many ? { expanded: open } : undefined} accessibilityHint={many ? "Shows each purchase" : undefined}
        style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.ink, fontWeight: "600" }}>{many ? (open ? "▾ " : "▸ ") : ""}{g.name}{g.symbol ? `  ${g.symbol}` : ""}</Text>
          <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>{summary}</Text>
          {g.plan === "regular" && <View style={{ marginTop: 4 }}><Badge tone="serious" label="Regular plan" /></View>}
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={{ color: c.ink, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{inr(g.value)}</Text>
          <Text style={{ color: c.ink3, fontSize: 12 }}>invested {inr(g.invested)}</Text>
          <Text style={{ color: g.gain < 0 ? c.critical : c.good, fontSize: 12, fontVariant: ["tabular-nums"] }}>{g.gain < 0 ? "" : "+"}{inr(g.gain)}</Text>
        </View>
      </Pressable>
      {!many && removeControl(one, `Remove ${g.name}`)}
      {many && open && g.lots.map((lot) => (
        <View key={lot.id} style={{ marginTop: 8, marginLeft: 14, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: c.line }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: c.ink2, fontSize: 13, flex: 1 }}>{readableDate(lot.acquired_on)} · {qtyText(lot.quantity, g.unit)} at {price2(lot.unit_cost)}</Text>
            <Text style={{ color: lot.gain < 0 ? c.critical : c.good, fontSize: 12, fontVariant: ["tabular-nums"] }}>{lot.gain < 0 ? "" : "+"}{inr(lot.gain)}</Text>
          </View>
          <Text style={{ color: c.ink3, fontSize: 12 }}>invested {inr(lot.invested)} · worth {inr(lot.value)}</Text>
          {removeControl(lot, `Remove the ${readableDate(lot.acquired_on)} purchase of ${g.name}`)}
        </View>
      ))}
    </View>
  );
}

interface BrokerStatus {
  available: boolean; status: "not_connected" | "pending" | "connected" | "expired"; account: string | null;
  last_synced_at: string | null; holdings_synced: number; set_aside: number;
}

/** The client's own Angel One account. Sign-in happens on Angel One's page; Advisly never sees the MPIN or OTP. */
function AngelOneCard({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useLoad(() => api<BrokerStatus>("/me/broker"));
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [fail, setFail] = useState("");
  const [confirming, setConfirming] = useState(false);
  if (!data) return null;
  const run = async (what: string, step: () => Promise<void>) => {
    setBusy(what);
    setFail("");
    setNote("");
    try { await step(); } catch (e) { setFail((e as Error).message); } finally { setBusy(""); }
  };
  const connect = () => run("connect", async () => {
    const { url } = await api<{ url: string }>("/me/broker/angelone/start", { body: { app: "mobile" } });
    const result = await WebBrowser.openAuthSessionAsync(url, "magellan://holdings");
    if (result.type === "success") {
      const q = new URLSearchParams(result.url.split("?")[1] ?? "");
      if (q.get("broker") === "connected") setNote("Angel One is connected. Your holdings and cash now come from your Angel One account.");
      else setFail(q.get("reason") || "Angel One did not complete the connection. Try again.");
    }
    await reload();
    onChanged();
  });
  const sync = () => run("sync", async () => {
    const r = await api<{ holdings: number; skipped: string[] }>("/me/broker/sync", { method: "POST" });
    setNote(`Synced ${r.holdings} holding${r.holdings === 1 ? "" : "s"} from Angel One.${r.skipped.length ? ` Not listed on NSE, so left out: ${r.skipped.join(", ")}.` : ""}`);
    await reload();
    onChanged();
  });
  const disconnect = () => run("disconnect", async () => {
    await api("/me/broker", { method: "DELETE" });
    setConfirming(false);
    setNote("Angel One is disconnected. The holdings and cash you had entered here are back.");
    await reload();
    onChanged();
  });
  const connected = data.status === "connected" || data.status === "expired";
  return (
    <Card title="Angel One" icon="link-outline" style={{ marginBottom: 14 }}
      right={connected ? <Badge tone={data.status === "connected" ? "good" : "warning"} label={data.status === "connected" ? "Connected" : "Session ended"} /> : undefined}
      sub={connected ? `Account ${data.account} · last synced ${data.last_synced_at ? new Date(data.last_synced_at).toLocaleString("en-IN") : "never"}` : "Bring in your holdings and cash from your Angel One account."}>
      {!!note && <Notice tone="good">{note}</Notice>}
      {!!fail && <ErrorNote message={fail} />}
      {!data.available ? (
        <Body muted small>Connecting Angel One is not switched on for this installation yet. Add your holdings below in the meantime.</Body>
      ) : !connected ? (
        <>
          <Body muted small>You sign in on Angel One&apos;s own page; Advisly never sees your MPIN or OTP and cannot place orders in your account. While connected, your holdings here come from Angel One, and the ones you entered are set aside (not deleted).</Body>
          <Button label="Connect Angel One" icon="link-outline" busy={busy === "connect"} onPress={connect} style={{ marginTop: 10 }} />
        </>
      ) : (
        <>
          {data.status === "expired" && <Body small>Angel One sessions end at midnight. Connect again to refresh your holdings.</Body>}
          <Body muted small>{`${data.holdings_synced} holding${data.holdings_synced === 1 ? "" : "s"} from Angel One${data.set_aside ? ` · ${data.set_aside} entered here, set aside while connected` : ""}.`}</Body>
          {data.status === "expired"
            ? <Button label="Connect again" icon="link-outline" busy={busy === "connect"} onPress={connect} style={{ marginTop: 10 }} />
            : <Button label="Sync now" icon="refresh-outline" busy={busy === "sync"} onPress={sync} style={{ marginTop: 10 }} />}
          {!confirming
            ? <Button label="Disconnect" variant="secondary" onPress={() => setConfirming(true)} />
            : (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button label="Disconnect" variant="danger" busy={busy === "disconnect"} onPress={disconnect} style={{ flex: 1 }} />
                <Button label="Keep" variant="secondary" onPress={() => setConfirming(false)} style={{ flex: 1 }} />
              </View>
            )}
        </>
      )}
    </Card>
  );
}

export function HoldingsScreen() {
  const { c } = useTheme();
  const { session } = useSession();
  const navigation = useNavigation<NativeStackNavigationProp<ClientStack>>();
  const route = useRoute<RouteProp<ClientStack, "Holdings">>();
  const id = session!.user.client_id!;
  const { data, error, refreshing, reload, setData } = useLoad(() => api<Holdings>(`/clients/${id}/holdings`), [id]);
  // Opened from the dashboard's Holdings title: the page opens at the holdings list, not the top.
  const holdingsList = useRef<ViewHandle>(null);
  const anchor = route.params?.focus === "holdings" ? holdingsList : undefined;
  const [cash, setCash] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [cashError, setCashError] = useState("");
  const [cashSaved, setCashSaved] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState("");

  // Reload whenever this screen comes back into view, such as after adding a holding.
  useEffect(() => navigation.addListener("focus", () => { void reload(); }), [navigation, reload]);
  useEffect(() => { if (data && !cash) setCash(data.cash ? String(Math.round(data.cash)) : ""); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const amount = parseRupees(cash || "0");
  const saveCash = async () => {
    setCashError("");
    setCashSaved(false);
    if (Number.isNaN(amount)) return setCashError("Enter an amount in rupees, using numbers only.");
    setCashBusy(true);
    try {
      setData(await api<Holdings>(`/clients/${id}/cash`, { method: "PUT", body: { amount } }));
      setCashSaved(true);
    } catch (e) {
      setCashError((e as Error).message);
    } finally {
      setCashBusy(false);
    }
  };

  const remove = async (lot: Lot) => {
    setRemoveError("");
    try {
      setData(await api<Holdings>(`/clients/${id}/holdings/${lot.id}`, { method: "DELETE" }));
      setRemoving(null);
    } catch (e) {
      setRemoveError((e as Error).message);
    }
  };

  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  const invested = data.lots.reduce((s, x) => s + x.invested, 0);
  const value = data.lots.reduce((s, x) => s + x.value, 0);
  const groups = groupLots(data.lots);
  // While Angel One supplies the holdings and cash, they are changed there, not here.
  const fromBroker = data.lots.some((x) => x.source === "angelone");

  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing} anchor={anchor}>
      <H1 sub="Every purchase you have told us about. Each one keeps its own date and cost, because tax depends on them.">Your investments</H1>
      <AngelOneCard onChanged={reload} />
      {!fromBroker && <Button label="Add a holding" icon="add" onPress={() => navigation.navigate("AddHolding")} style={{ marginBottom: 14 }} />}

      {fromBroker ? (
        <Card title="Cash to invest" icon="cash-outline" sub="Available funds in your Angel One account">
          <Text style={{ color: c.ink, fontSize: 20, fontWeight: "700" }}>{inr(data.cash)}</Text>
        </Card>
      ) : (
        <Card title="Cash to invest" icon="cash-outline" sub="Money in your bank that you want advice on">
          <Field label="Amount in rupees" value={cash} onChangeText={(v) => { setCash(v); setCashSaved(false); }} keyboardType="number-pad"
            placeholder="0" error={cashError || undefined}
            hint={!Number.isNaN(amount) && cash ? `Reads as ${rupeesReadback(amount)}` : "For example 75000"} />
          {cashSaved && <Notice tone="good">Saved.</Notice>}
          <Button label="Save cash" variant="secondary" busy={cashBusy} onPress={saveCash} />
        </Card>
      )}

      {data.lots.length === 0 ? (
        <>
          <Empty icon="layers-outline">No holdings yet.</Empty>
          <StartPortfolio clientId={id} onChanged={reload} />
        </>
      ) : (
        <View ref={holdingsList} collapsable={false}>
        <Card title="Holdings" icon="layers-outline" sub={`${groups.length} ${groups.length === 1 ? "investment" : "investments"} · invested ${inr(invested)} · worth ${inr(value)}`}>
          {!!removeError && <ErrorNote message={removeError} />}
          {groups.map((g) => (
            <HoldingGroup key={g.instrument_id} g={g} canEdit={!fromBroker} removing={removing} onAskRemove={setRemoving} onRemove={remove} />
          ))}
          <Body muted small style={{ marginTop: 8 }}>
            {fromBroker ? "These holdings come from Angel One. Angel One gives an average price, not each purchase date, so the date shown is the day they were synced."
              : "Removing only corrects your record here. It does not sell anything."}
          </Body>
        </Card>
        </View>
      )}
    </Screen>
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
    : i.source === "nse" ? ` · ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : "";
  return `${PRICE_SOURCE[i.source] ?? i.source}${when}`;
}

const pct = (v: number | null) => (v == null ? "" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

export function AddHoldingScreen() {
  const { c } = useTheme();
  const { session } = useSession();
  const navigation = useNavigation<NativeStackNavigationProp<ClientStack>>();
  const id = session!.user.client_id!;
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);
  const { data: found, error: loadError } = useLoad(() => api<SearchResult>(`/market/search?q=${encodeURIComponent(search)}&limit=30`), [search]);
  const [picked, setPicked] = useState<Listing | null>(null);
  const [picking, setPicking] = useState("");
  const [amount, setAmount] = useState("");
  const [shares, setShares] = useState("");
  const [paid, setPaid] = useState("");
  const [bought, setBought] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ name: string; note: string } | null>(null);

  // While something is picked, keep its price current (NSE prices move every few seconds in market hours).
  useEffect(() => {
    if (!picked?.instrument_id) return;
    const iid = picked.instrument_id;
    const t = setInterval(() => {
      api<Listing>(`/market/price/${iid}`).then((row) => setPicked((p) => (p && p.instrument_id === iid ? row : p))).catch(() => undefined);
    }, 15000);
    return () => clearInterval(t);
  }, [picked?.instrument_id]);

  const pick = async (i: Listing) => {
    setError("");
    setDone(null);
    if (i.instrument_id) return setPicked(i);
    setPicking(i.symbol ?? i.name);
    try {
      setPicked(await api<Listing>(`/market/listed/${encodeURIComponent(i.symbol ?? "")}`, { method: "POST" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPicking("");
    }
  };

  // Shares and ETFs are bought in whole shares; funds for a rupee amount.
  const byShares = !!picked && SHARE_KINDS.includes(picked.kind);
  const rupees = parseRupees(amount);
  const count = wholeShares(shares);
  const perShare = paid.trim() ? parseRupees(paid) : null;
  const date = parsePastDate(bought, "purchase date");
  const problems = {
    picked: picked ? "" : "Choose what you bought from the list.",
    amount: byShares
      ? (!shares ? "Enter how many shares you bought." : !(count > 0) ? "Enter a whole number of shares, for example 15."
        : perShare !== null && !(perShare > 0) ? "Enter the price per share in rupees, or leave it blank." : "")
      : !amount ? "Enter how much you invested." : Number.isNaN(rupees) || rupees <= 0 ? "Enter an amount in rupees, using numbers only." : "",
    bought: date.problem,
  };

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (problems.picked || problems.amount || problems.bought || !picked?.instrument_id) return;
    setBusy(true);
    try {
      const body = byShares
        ? { instrument_id: picked.instrument_id, quantity: count, ...(perShare ? { price: perShare } : {}), acquired_on: date.iso }
        : { instrument_id: picked.instrument_id, amount: rupees, acquired_on: date.iso };
      const r = await api<{ note: string }>(`/clients/${id}/holdings`, { body });
      setDone({ name: picked.name, note: r.note });
      setPicked(null);
      setAmount("");
      setShares("");
      setPaid("");
      setBought("");
      setSubmitted(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const results = found?.results ?? [];
  return (
    <Screen edges={["bottom"]}>
      <H1 sub="One purchase at a time: what you bought, how much you put in, and when.">Add a holding</H1>
      {done && (
        <Notice tone="good">
          Added {done.name}.{done.note ? ` ${done.note}` : ""} Add another below, or go back to see your portfolio.
        </Notice>
      )}
      {done && <Button label="Done, show my investments" variant="secondary" onPress={() => navigation.navigate("Holdings")} style={{ marginBottom: 14 }} />}

      {picked ? (
        <Card title={picked.name} icon="checkmark-circle-outline" tone="brand"
          sub={`${picked.symbol ? `${picked.symbol} · ` : ""}${KIND[picked.kind] ?? titleCase(picked.kind)} · now ${picked.price != null ? `₹${picked.price.toFixed(2)}` : "—"} ${pct(picked.change_pct)} · ${priceLine(picked)}`}
          right={<Pressable accessibilityRole="button" accessibilityLabel="Choose a different investment" onPress={() => setPicked(null)} hitSlop={8}><Text style={{ color: c.brand, fontWeight: "600" }}>Change</Text></Pressable>}>
          {byShares ? (
            <>
              <Field label="Number of shares" value={shares} onChangeText={setShares} keyboardType="number-pad" placeholder="For example 15"
                error={submitted ? problems.amount || undefined : undefined} hint="Shares trade in whole numbers" />
              <Field label="Price per share (optional)" value={paid} onChangeText={setPaid} keyboardType="decimal-pad" placeholder="Blank: that day's closing price"
                hint={count > 0 && perShare && perShare > 0 ? `${count} × ₹${perShare.toFixed(2)} = ₹${(count * perShare).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                  : "From your contract note"} />
            </>
          ) : (
            <Field label="Amount you invested" value={amount} onChangeText={setAmount} keyboardType="number-pad" placeholder="For example 50000"
              error={submitted ? problems.amount || undefined : undefined}
              hint={!Number.isNaN(rupees) && amount ? `Reads as ${rupeesReadback(rupees)}` : "In rupees, for this one purchase"} />
          )}
          <Field label="When you bought it" value={bought} onChangeText={setBought} keyboardType="numbers-and-punctuation" placeholder="DD/MM/YYYY"
            maxLength={10} autoCorrect={false} error={submitted ? problems.bought || undefined : undefined}
            hint={date.iso ? `Reads as ${readableDate(date.iso)}` : "The price on that day becomes your cost"} />
          {!!error && <ErrorNote message={error} />}
          <Button label="Add this holding" icon="add" busy={busy} onPress={submit} />
        </Card>
      ) : (
        <Card title="What did you buy?" icon="search-outline" sub="Every stock and ETF listed on NSE, with live NSE prices. Mutual funds use AMFI's daily NAV.">
          {submitted && !!problems.picked && <ErrorNote message={problems.picked} />}
          <TextInput accessibilityLabel="Search investments" value={query} onChangeText={setQuery} placeholder="Name or NSE symbol, e.g. RELIANCE" placeholderTextColor={c.ink3}
            autoCorrect={false} autoCapitalize="characters" style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, color: c.ink, backgroundColor: c.surface, fontSize: 15, marginBottom: 10 }} />
          {!!loadError && <ErrorNote message={loadError} />}
          {!!error && <ErrorNote message={error} />}
          {!!found?.error && <Body muted small>{found.error}</Body>}
          {!found && !loadError && <Loading />}
          {found && results.length === 0 && <Empty icon="search-outline">Nothing matches. Try the NSE symbol, for example RELIANCE.</Empty>}
          {results.map((i) => (
            <Pressable key={i.instrument_id ?? i.symbol ?? i.name} accessibilityRole="button" accessibilityLabel={`Choose ${i.name}`} disabled={!!picking}
              onPress={() => pick(i)}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, borderTopWidth: 1, borderTopColor: c.line, opacity: pressed || !!picking ? 0.6 : 1 })}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.ink, fontWeight: "600" }} numberOfLines={1}>{i.name}{i.symbol ? `  ${i.symbol}` : ""}</Text>
                <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>
                  {KIND[i.kind] ?? titleCase(i.kind)}{i.plan ? ` · ${titleCase(i.plan)} plan` : ""} · {picking === (i.symbol ?? i.name) ? "Getting the live price…" : priceLine(i)}
                </Text>
              </View>
              {i.price != null && (
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={{ color: c.ink, fontWeight: "600" }}>₹{i.price.toFixed(2)}</Text>
                  {i.change_pct != null && <Text style={{ color: i.change_pct < 0 ? c.critical : c.good, fontSize: 12 }}>{pct(i.change_pct)}</Text>}
                </View>
              )}
              <Ionicons name="chevron-forward" size={18} color={c.ink3} />
            </Pressable>
          ))}
          {!!found && <Body muted small>{`${found.total.toLocaleString("en-IN")} ${search ? "matches" : "shown"}.`}</Body>}
        </Card>
      )}
    </Screen>
  );
}
