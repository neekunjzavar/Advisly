// Fees, the audit ledger and grievances for the adviser's own clients. The same scoped API as the web app:
// an adviser never sees another adviser's clients here.
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { Platform, Pressable, ScrollView, Share, Text, View } from "react-native";
import { api } from "../api";
import type { AdvisorStack } from "../nav";
import { useLoad } from "../session";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, Empty, ErrorNote, Field, inr, Loading, Notice, Rows, Screen, StatusBadge } from "../ui";

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// --- Fees ---------------------------------------------------------------------------------------------

interface Fees {
  financial_year: string; period: string; pack: string; collections: string;
  limits: { flat_cap_rupees: number; aua_cap_pct: number; gst_pct: number; applies_to: string[]; source: string };
  families: { family: string; clients: string[]; mode: string; fee_value: number | null; agreement_signed: boolean; cap: number | null; billed: number; used_pct: number | null; cap_applies: boolean }[];
  invoices: { id: string; number: string; client_name: string; period: string; requested_fee: number; fee: number; gst: number; capped: boolean; status: string; collection_ref: string }[];
}

export function AdvisorFeesScreen() {
  const { c } = useTheme();
  const { data, error, refreshing, reload } = useLoad(() => api<Fees>("/advisor/fees"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");

  const run = async () => {
    setBusy(true);
    setNote("");
    setProblem("");
    try {
      const r = await api<{ period: string; invoices: number; capped: number; clients_billable: number }>("/advisor/fees/run", { method: "POST" });
      setNote(r.invoices ? `${r.invoices} invoice${r.invoices === 1 ? "" : "s"} raised for ${r.period}. ${r.capped} reduced to fit the family limit.`
        : r.clients_billable ? `Invoices for ${r.period} already exist. Billing runs once a quarter.`
          : "None of your clients can be billed yet. A client needs to be active with a signed agreement.");
      await reload();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <Body muted>The billing agent raises each quarter&apos;s invoice and checks it against everything already billed to the client&apos;s family this year, so the regulatory limit is never crossed.</Body>
      <Button label={`Run billing for ${data.period}`} icon="receipt-outline" busy={busy} onPress={run} style={{ marginVertical: 12 }} />
      {!!note && <Notice>{note}</Notice>}
      {!!problem && <ErrorNote message={problem} />}
      <Card title={`Family limits, FY ${data.financial_year}`} icon="scale-outline" sub={`Rule pack ${data.pack}`}>
        {data.families.length === 0 ? <Empty icon="people-outline">You have no clients yet.</Empty> : data.families.map((f, n) => (
          <View key={n} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <Text style={{ color: c.ink, fontWeight: "600", fontSize: 15 }}>{f.family}</Text>
            <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{f.clients.join(", ")}</Text>
            <Rows items={[
              ["Fee agreed", !f.agreement_signed ? "No signed agreement" : f.mode === "aua" ? `${f.fee_value}% of assets a year` : `${inr(f.fee_value ?? 0)} a year, fixed`],
              ["Billed this year", inr(f.billed)],
              ["Limit", f.cap_applies && f.cap != null ? inr(f.cap) : "Contractual (outside the cap)"],
              ["Used", f.used_pct != null ? <Badge tone={f.used_pct >= 100 ? "critical" : f.used_pct >= 80 ? "warning" : "good"} label={`${f.used_pct}%`} /> : "-"],
            ]} />
          </View>
        ))}
        <Body muted small style={{ marginTop: 10 }}>
          {`Limit per family per year: ${data.limits.aua_cap_pct}% of assets under advice, or ${inr(data.limits.flat_cap_rupees)} fixed. Applies to ${data.limits.applies_to.join(" and ")} clients.`}
        </Body>
      </Card>
      <Card title="Invoices" icon="receipt-outline" sub={`GST at ${data.limits.gst_pct}% is on top of the fee`} style={{ marginTop: 14 }}>
        {data.invoices.length === 0 ? <Empty>No invoices yet. Run billing to raise this quarter&apos;s.</Empty> : data.invoices.map((i) => (
          <View key={i.id} style={{ paddingVertical: 10, flexDirection: "row", gap: 10, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.ink, fontWeight: "600", fontSize: 15 }}>{i.client_name}</Text>
              <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{`${i.number} · ${i.period}`}</Text>
              <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{`Fee ${inr(i.fee)} + GST ${inr(i.gst)}${i.capped ? ` · reduced from ${inr(i.requested_fee)} to fit the limit` : ""}`}</Text>
            </View>
            <View style={{ alignItems: "flex-end", gap: 4 }}>
              <Text style={{ color: c.ink, fontWeight: "600" }}>{inr(i.fee + i.gst)}</Text>
              <StatusBadge status={i.status} />
              {i.capped && <Badge tone="warning" label="Capped" />}
            </View>
          </View>
        ))}
        <Body muted small style={{ marginTop: 10 }}>{`Collections: ${data.collections}`}</Body>
      </Card>
    </Screen>
  );
}

// --- Audit ledger --------------------------------------------------------------------------------------

interface Event { seq: number; ts: string; actor: string; agent: string; action: string; subject: string; payload: string; prev_hash: string; hash: string }
interface Verify { valid: boolean; checked: number; head: string; broken_at_seq: number | null; reason: string | null; entries_in_scope: number }

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: on ? c.brand : c.line, backgroundColor: on ? c.brand : "transparent", marginRight: 8 }}>
      <Text style={{ color: on ? c.brandInk : c.ink2, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

const KINDS: [string, string][] = [["", "All"], ["llm.", "AI calls"], ["agent.", "Agent steps"], ["risk.", "Risk"], ["proposal.", "Advice"], ["gate.", "Checks"], ["orders.", "Orders"], ["invoice.", "Invoices"], ["grievance.", "Grievances"]];

export function AdvisorAuditScreen({ route }: NativeStackScreenProps<AdvisorStack, "AuditLedger">) {
  const { c } = useTheme();
  const [client, setClient] = useState(route.params?.client ?? "");
  const [kind, setKind] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const clients = useLoad(() => api<{ id: string; name: string }[]>("/advisor/clients"));
  const { data, error, refreshing, reload } = useLoad(
    () => api<{ total: number; events: Event[] }>(`/advisor/audit/events?limit=80${client ? `&client_id=${client}` : ""}${kind ? `&action=${kind}` : ""}`), [client, kind]);
  const name = clients.data?.find((x) => x.id === client)?.name;

  const [exporting, setExporting] = useState(false);
  /** The complete trail for one client, as a JSON evidence pack: downloaded in a browser, shared on a phone. */
  const exportPack = async () => {
    setExporting(true);
    setProblem("");
    try {
      const pack = await api(`/advisor/clients/${client}/audit/export`);
      const text = JSON.stringify(pack, null, 2);
      const file = `audit-trail-${(name ?? client).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`;
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = file;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        await Share.share({ title: file, message: text });
      }
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const check = async () => {
    setBusy(true);
    setProblem("");
    try {
      setVerify(await api<Verify>(`/advisor/audit/verify${client ? `?client_id=${client}` : ""}`, { method: "POST" }));
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <Body muted>Every AI prompt, analysis step, signature, recommendation and order for your clients, chained by SHA-256. Nobody can edit or delete an entry, including you.</Body>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
        <Chip label="All my clients" on={!client} onPress={() => { setClient(""); setVerify(null); }} />
        {clients.data?.map((x) => <Chip key={x.id} label={x.name} on={client === x.id} onPress={() => { setClient(x.id); setVerify(null); }} />)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
        {KINDS.map(([v, label]) => <Chip key={v} label={label} on={kind === v} onPress={() => setKind(v)} />)}
      </ScrollView>
      <Button label="Verify chain" icon="link-outline" busy={busy} onPress={check} style={{ marginTop: 12 }} />
      {client ? <Button label={`Export ${name ?? "this client"}'s full trail`} variant="secondary" icon="download-outline" busy={exporting} onPress={exportPack} />
        : <Body muted small style={{ marginTop: 6 }}>Choose a client above to export their full trail.</Body>}
      <View style={{ height: 12 }} />
      {!!problem && <ErrorNote message={problem} />}
      {verify && (
        <Card title="Chain verification" icon="link-outline" right={<Badge tone={verify.valid ? "good" : "critical"} label={verify.valid ? "Intact" : "Broken"} />} style={{ marginBottom: 12 }}>
          <Body small>{verify.valid
            ? `All ${verify.checked} entries in the firm's ledger were recomputed and every hash matches. ${verify.entries_in_scope} are about ${name ?? "your clients and your own actions"}; none has been altered.`
            : `The chain breaks at entry #${verify.broken_at_seq}: ${verify.reason}. Tell the compliance officer.`}</Body>
          <Text selectable style={{ color: c.ink3, fontSize: 11, marginTop: 6, fontFamily: "monospace" }}>{`Head ${verify.head}`}</Text>
        </Card>
      )}
      <Card title={`${data?.total ?? 0} entries${name ? ` for ${name}` : ""}`} icon="reader-outline">
        {error ? <ErrorNote message={error} /> : !data ? <Loading /> : data.events.length === 0 ? <Empty>No entries match.</Empty> : data.events.map((e) => (
          <Pressable key={e.seq} onPress={() => setOpen(open === e.seq ? null : e.seq)} accessibilityRole="button"
            style={{ paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Text style={{ color: c.ink3, fontSize: 12, width: 44 }}>{`#${e.seq}`}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.ink, fontSize: 13, fontWeight: "600", fontFamily: "monospace" }}>{e.action}</Text>
                <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>{`${stamp(e.ts)} · ${e.agent || e.actor.split(":")[0]} · ${e.hash.slice(0, 12)}…`}</Text>
              </View>
            </View>
            {open === e.seq && (
              <View style={{ marginTop: 8, padding: 10, borderRadius: 8, backgroundColor: c.surface2 }}>
                <Text selectable style={{ color: c.ink2, fontSize: 11, fontFamily: "monospace" }}>{e.payload.length > 1500 ? `${e.payload.slice(0, 1500)}…` : e.payload}</Text>
                <Text selectable style={{ color: c.ink3, fontSize: 10, marginTop: 8, fontFamily: "monospace" }}>{`prev ${e.prev_hash}\nhash ${e.hash}`}</Text>
              </View>
            )}
          </Pressable>
        ))}
        {!!data && data.total > data.events.length && <Body muted small style={{ marginTop: 10 }}>{`Showing the newest ${data.events.length} of ${data.total}. Choose a client and export to get the full trail.`}</Body>}
      </Card>
    </Screen>
  );
}

// --- Grievances ----------------------------------------------------------------------------------------

interface Grievance {
  id: string; scores_ref: string; client_id: string; client_name: string; text: string; category: string; severity: string; route_to: string;
  status: string; draft_atr: string; due_on: string; filed_on: string | null;
}
interface Complaints { atr_days: number; feed: string; grievances: Grievance[]; alerts: { id: string; severity: string; message: string; client_name: string }[] }

function Complaint({ g, onFiled, openTrail }: { g: Grievance; onFiled: () => void; openTrail: () => void }) {
  const [text, setText] = useState(g.draft_atr);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const filed = g.status === "atr_filed";
  const left = Math.ceil((new Date(g.due_on).getTime() - Date.now()) / 86_400_000);
  const file = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/grievances/${g.id}/file-atr`, { body: { text } });
      onFiled();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={g.client_name} sub={`${g.scores_ref} · ${filed ? `filed ${day(g.filed_on)}` : `due ${day(g.due_on)} (${left} days left)`}`}
      right={<StatusBadge status={g.status} />} style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        <Badge label={g.category} />
        <Badge label={`Routed to ${g.route_to}`} />
        <StatusBadge status={g.severity} />
      </View>
      <Body small>{g.text}</Body>
      {filed ? <Body muted small style={{ marginTop: 8 }}>{g.draft_atr}</Body> : (
        <>
          <Field label="Action Taken Report" hint="The agent drafted the neutral summary. You write the facts, the records reviewed and the action taken."
            value={text} onChangeText={setText} multiline style={{ minHeight: 150, textAlignVertical: "top" }} />
          {!!error && <ErrorNote message={error} />}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            <Button label="File with SCORES" busy={busy} onPress={file} style={{ flex: 1 }} />
            <Button label="Audit trail" variant="secondary" onPress={openTrail} style={{ flex: 1 }} />
          </View>
        </>
      )}
    </Card>
  );
}

export function AdvisorGrievancesScreen({ navigation }: NativeStackScreenProps<AdvisorStack, "Grievances">) {
  const { data, error, refreshing, reload } = useLoad(() => api<Complaints>("/advisor/grievances"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");

  const sync = async () => {
    setBusy(true);
    setNote("");
    setProblem("");
    try {
      const r = await api<{ new: number; clients: number }>("/advisor/grievances/sync", { method: "POST" });
      setNote(r.clients === 0 ? "You have no active clients, so there is nothing to pull."
        : r.new ? `${r.new} new complaint pulled, classified and routed. A draft report is ready for you to complete.` : "No new complaints.");
      await reload();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <Body muted>{`Complaints your clients raise on SEBI's SCORES system. The agent captures, classifies and routes each one and drafts the report; you complete and file it within ${data.atr_days} days.`}</Body>
      <Button label="Sync SCORES" icon="refresh-outline" busy={busy} onPress={sync} style={{ marginVertical: 12 }} />
      {!!note && <Notice>{note}</Notice>}
      {!!problem && <ErrorNote message={problem} />}
      <Body muted small style={{ marginBottom: 10 }}>{data.feed}</Body>
      {data.grievances.length === 0 ? <Empty icon="chatbox-ellipses-outline">No complaints. Sync SCORES to check for new ones.</Empty>
        : data.grievances.map((g) => <Complaint key={`${g.id}-${g.status}`} g={g} onFiled={reload} openTrail={() => navigation.navigate("AuditLedger", { client: g.client_id })} />)}
      <Card title="Open compliance alerts" icon="warning-outline" sub="Raised by the compliance sentinel on your clients" style={{ marginTop: 4 }}>
        {data.alerts.length === 0 ? <Empty>No open alerts on your clients.</Empty> : data.alerts.map((a) => (
          <View key={a.id} style={{ paddingVertical: 8, flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
            <View style={{ flex: 1 }}><Body small>{`${a.client_name}: ${a.message}`}</Body></View>
            <StatusBadge status={a.severity} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}
