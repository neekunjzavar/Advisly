// Staff on the phone: the daily overview, approving proposals, client files, identity decisions and agreements.
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { api } from "../api";
import type { StaffStack } from "../nav";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import type { ClientDetail, GateCheck, Proposal } from "../types";
import {
  AllocationBar, Badge, Body, Button, Card, DriftBands, Empty, ErrorNote, Field, H1, inr, inrShort, Loading, Notice, Rows, Screen, Segmented,
  Stat, StatusBadge, titleCase,
} from "../ui";

type Nav = NativeStackNavigationProp<StaffStack>;

interface Dashboard {
  aua: number; active_clients: number; onboarding_clients: number; pending_approval: number; awaiting_client: number;
  breached_clients: number; open_alerts: number; open_grievances: number;
}
interface Alert { id: string; severity: string; message: string; created_at: string }

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function StaffOverview() {
  const { session } = useSession();
  const navigation = useNavigation<Nav>();
  const isAdviser = ["adviser", "admin"].includes(session!.user.role);
  const { data, error, refreshing, reload } = useLoad(() => api<Dashboard>("/dashboard"));
  const alerts = useLoad(() => api<Alert[]>("/alerts").catch(() => [] as Alert[]));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const sweep = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await api("/agents/orchestrator/run", { method: "POST" });
      setNote(`Sweep finished: ${r.rebalance_proposals.length} rebalance and ${r.tax_proposals} tax proposals, ${plural(r.research.news_processed, "news item")} read, ${plural(r.sentinel.new_alerts, "new alert")}.`);
      await Promise.all([reload(), alerts.reload()]);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Screen>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  return (
    <Screen onRefresh={() => { void reload(); void alerts.reload(); }} refreshing={refreshing}>
      <H1 sub="What the agents found, and what needs a person.">Hello, {session!.user.name.split(" ")[0]}</H1>
      {isAdviser && <Button label="Run daily sweep" icon="play-outline" busy={busy} onPress={sweep} style={{ marginBottom: 14 }} />}
      {!!note && <Notice>{note}</Notice>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <Stat icon="wallet-outline" label="Assets under advice" value={inrShort(data.aua)} hint={plural(data.active_clients, "active client")} />
        <Stat icon="clipboard-outline" label="Awaiting approval" value={String(data.pending_approval)} attention={data.pending_approval > 0}
          hint={`${data.awaiting_client} waiting on clients`} />
        <Stat icon="speedometer-outline" label="Outside bands" value={String(data.breached_clients)} attention={data.breached_clients > 0}
          hint={`${data.onboarding_clients} onboarding`} />
        <Stat icon="shield-checkmark-outline" label="Compliance items" value={String(data.open_alerts + data.open_grievances)}
          attention={data.open_alerts + data.open_grievances > 0} hint={`${plural(data.open_alerts, "alert")}, ${plural(data.open_grievances, "grievance")}`} />
      </View>
      {data.pending_approval > 0 && isAdviser && (
        <Button label={`Review ${plural(data.pending_approval, "proposal")}`} variant="secondary" icon="arrow-forward"
          onPress={() => navigation.navigate("StaffTabs", { screen: "Approvals" } as never)} />
      )}
      <Card title="Open alerts" icon="alert-circle-outline" style={{ marginTop: 14 }}>
        {(alerts.data ?? []).length === 0 ? <Empty icon="checkmark-done-outline">Nothing open.</Empty> : alerts.data!.slice(0, 10).map((a) => (
          <View key={a.id} style={{ paddingVertical: 8, gap: 4 }}>
            <Badge tone={a.severity === "high" ? "critical" : "warning"} label={titleCase(a.severity)} />
            <Body>{a.message}</Body>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

export function ApprovalsScreen() {
  const navigation = useNavigation<Nav>();
  const [filter, setFilter] = useState<"proposed" | "adviser_approved" | "all">("proposed");
  const { data, error, refreshing, reload } = useLoad(() => api<Proposal[]>(filter === "all" ? "/proposals" : `/proposals?status=${filter}`), [filter]);
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState("");
  const scan = async () => {
    setScanning(true);
    try {
      const r = await api("/agents/rebalancer/run", { method: "POST" });
      setNote(r.proposals ? `${r.proposals} new proposals.` : "All clients are in band, or already have an open proposal.");
      await reload();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setScanning(false);
    }
  };
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Agents propose, you approve, the client confirms. Nothing trades before all three.">Proposals</H1>
      <Button label="Scan for drift" icon="scan-outline" busy={scanning} onPress={scan} style={{ marginBottom: 12 }} />
      {!!note && <Notice>{note}</Notice>}
      <Segmented value={filter} onChange={setFilter}
        options={[{ value: "proposed", label: "To approve" }, { value: "adviser_approved", label: "With client" }, { value: "all", label: "All" }]} />
      {!!error && <ErrorNote message={error} />}
      {!data ? <Loading /> : data.length === 0 ? <Empty icon="document-text-outline">Nothing here. Run the daily sweep to look for drift.</Empty> : data.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" onPress={() => navigation.navigate("ProposalReview", { id: p.id })}>
          <Card title={p.client_name} sub={`${titleCase(p.kind)} · ${new Date(p.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
            right={<StatusBadge status={p.status} />}>
            <Body>{p.summary}</Body>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

function GateList({ checks }: { checks: GateCheck[] }) {
  const { c } = useTheme();
  return (
    <View>
      {checks.map((k) => (
        <View key={k.code} style={{ flexDirection: "row", gap: 8, paddingVertical: 6 }}>
          <Text style={{ color: k.passed ? c.good : c.critical, fontWeight: "700" }}>{k.passed ? "✓" : "✕"}</Text>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.ink, fontWeight: "600" }}>{k.label}</Text>
            <Text style={{ color: c.ink3, fontSize: 13 }}>{k.detail}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export function ProposalReview({ route, navigation }: NativeStackScreenProps<StaffStack, "ProposalReview">) {
  const { c } = useTheme();
  const { session } = useSession();
  const canApprove = ["adviser", "admin"].includes(session!.user.role);
  const { data, error, refreshing, reload } = useLoad(() => api<Proposal>(`/proposals/${route.params.id}`), [route.params.id]);
  const [preview, setPreview] = useState<GateCheck[] | null>(null);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");

  const act = async (name: "approve" | "reject" | "preview") => {
    setBusy(name);
    setActionError("");
    try {
      if (name === "preview") setPreview((await api(`/proposals/${route.params.id}/preview-gate`, { method: "POST" })).checks);
      else if (name === "approve") await api(`/proposals/${route.params.id}/approve`, { method: "POST" });
      else await api(`/proposals/${route.params.id}/reject`, { body: { reason: "Adviser declined in the app" } });
      await reload();
      if (name !== "preview") setTimeout(() => navigation.goBack(), 600);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  const checks = data.gate_result?.checks ?? preview;
  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <Text style={{ color: c.brand, fontSize: 12, fontWeight: "700", letterSpacing: 1 }}>{titleCase(data.kind).toUpperCase()} PROPOSAL</Text>
      <H1 sub={data.summary}>{data.client_name}</H1>
      <View style={{ marginBottom: 12 }}><StatusBadge status={data.status} /></View>
      {data.status === "proposed" && canApprove && (
        <Card title="Your decision" icon="hammer-outline" tone="brand" sub="Approving sends this to the client to confirm. It does not trade.">
          {!!actionError && <ErrorNote message={actionError} />}
          <Button label="Approve and send to client" icon="checkmark" busy={busy === "approve"} disabled={!!busy} onPress={() => act("approve")} />
          <Button label="Decline" variant="secondary" busy={busy === "reject"} disabled={!!busy} onPress={() => act("reject")} />
          <Button label="Check compliance gate" variant="ghost" icon="shield-checkmark-outline" busy={busy === "preview"} disabled={!!busy} onPress={() => act("preview")} />
        </Card>
      )}
      <Card title="Trades" icon="list-outline" sub={plural(data.legs.length, "trade")}>
        {data.legs.map((l) => (
          <View key={l.leg_id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: c.ink, fontWeight: "600", flex: 1 }}>{l.side === "sell" ? "Sell" : "Buy"} · {l.name}</Text>
              <Text style={{ color: c.ink, fontWeight: "600" }}>{inr(l.amount)}</Text>
            </View>
            {!!l.reason && <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{l.reason}</Text>}
          </View>
        ))}
      </Card>
      {data.analysis?.drift && (
        <Card title="Why this was proposed" icon="speedometer-outline">
          <DriftBands rows={data.analysis.drift.rows} />
          {data.analysis.estimated_tax != null && <Body style={{ marginTop: 8 }}>Estimated tax on this basket: {inr(data.analysis.estimated_tax)}, including surcharge and cess.</Body>}
        </Card>
      )}
      {data.analysis?.estimated_saving != null && (
        <Card title="Tax effect" icon="calculator-outline">
          <Rows items={[["Tax before", inr(data.analysis.tax_before ?? 0)], ["Tax after", inr(data.analysis.tax_after ?? 0)], ["Net saving", inr(data.analysis.estimated_saving)]]} />
        </Card>
      )}
      {!!data.client_note && <Card title="Note to the client" icon="chatbox-ellipses-outline" sub="Drafted by the Client Communications Agent, checked by the prohibited-claims filter"><Body>{data.client_note}</Body></Card>}
      {checks && (
        <Card title="Segregation gatekeeper" icon="shield-checkmark-outline" sub={`${checks.filter((k) => k.passed).length} of ${checks.length} checks passed · no override`}>
          <GateList checks={checks} />
        </Card>
      )}
    </Screen>
  );
}

interface MoneyPlan {
  set: boolean; monthly_income: number; monthly_expenses: number; monthly_emi: number; surplus: number; emergency_months: number;
  goals: { name: string; target_amount: number; target_year: number }[];
}

interface ClientRow { id: string; name: string; email: string; status: string; family: string; value: number; risk_category: string | null }

export function ClientsScreen() {
  const navigation = useNavigation<Nav>();
  const { c } = useTheme();
  const { data, error, refreshing, reload } = useLoad(() => api<ClientRow[]>("/clients"));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "onboarding">("all");
  const rows = useMemo(() => (data ?? []).filter((r) => (filter === "all" || r.status === filter)
    && (!query.trim() || [r.name, r.email, r.family].some((v) => v?.toLowerCase().includes(query.trim().toLowerCase())))), [data, query, filter]);
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1>Clients</H1>
      <TextInput accessibilityLabel="Search clients" value={query} onChangeText={setQuery} placeholder="Search name, email or family" placeholderTextColor={c.ink3}
        style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, color: c.ink, backgroundColor: c.surface, marginBottom: 12, fontSize: 15 }} />
      <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "onboarding", label: "Onboarding" }]} />
      {!!error && <ErrorNote message={error} />}
      {!data ? <Loading /> : rows.length === 0 ? <Empty icon="people-outline">No clients match.</Empty> : rows.map((r) => (
        <Pressable key={r.id} accessibilityRole="button" onPress={() => navigation.navigate("ClientDetail", { id: r.id })}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.brandSoft, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: c.brand, fontWeight: "700" }}>{r.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.ink, fontWeight: "600" }}>{r.name}</Text>
            <Text style={{ color: c.ink3, fontSize: 13 }}>{r.status === "active" ? inr(r.value) : r.email}</Text>
          </View>
          <StatusBadge status={r.status} />
        </Pressable>
      ))}
    </Screen>
  );
}

function KycDecision({ client, onDone }: { client: ClientDetail; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const record = client.kyc!;
  const decide = async (approve: boolean) => {
    setBusy(approve ? "approve" : "reject");
    setError("");
    try {
      await api(`/clients/${client.client.id}/kyc/records/${record.id}/decision`, { body: { approve, note } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <View style={{ marginTop: 14 }}>
      <Field label="Decision note" value={note} onChangeText={setNote} placeholder="What you checked, for the audit ledger"
        hint="Recorded on the audit ledger. At least 3 characters." />
      {!!error && <ErrorNote message={error} />}
      <Button label="Approve identity" busy={busy === "approve"} disabled={note.trim().length < 3 || !!busy} onPress={() => decide(true)} />
      <Button label="Reject" variant="danger" busy={busy === "reject"} disabled={note.trim().length < 3 || !!busy} onPress={() => decide(false)} />
    </View>
  );
}

function DraftAgreement({ id, onDone }: { id: string; onDone: () => void }) {
  const [mode, setMode] = useState<"aua" | "flat">("aua");
  const [value, setValue] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const draft = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/clients/${id}/agreement`, { body: { fee_mode: mode, fee_value: Number(value), advance_months: 3 } });
      onDone();
    } catch (e) {
      const detail = (e as { detail?: { problems?: string[] } }).detail;
      setError(detail?.problems?.join(" ") ?? (e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <Segmented value={mode} onChange={(m) => { setMode(m); setValue(m === "aua" ? "1" : "100000"); }}
        options={[{ value: "aua", label: "Percent of assets" }, { value: "flat", label: "Fixed fee" }]} />
      <Field label={mode === "aua" ? "Percent per year" : "Rupees per year"} value={value} onChangeText={setValue} keyboardType="decimal-pad"
        hint="Checked against SEBI's family-level limit before drafting" />
      {!!error && <ErrorNote message={error} />}
      <Button label="Draft and send for eSign" busy={busy} onPress={draft} />
    </>
  );
}

interface Durable {
  engine: "temporal" | "database"; workflow_id: string; reminder_after_minutes: number; ui_url: string | null;
  state: { status: string; current_step: string; reminders_sent: number; stalled: boolean; execution_status: string } | null;
}

/** Temporal follows an onboarding across days: reminders to a quiet client, then an alert to the adviser. */
function DurableCard({ id, step }: { id: string; step?: string }) {
  const { data } = useLoad(() => api<Durable>(`/clients/${id}/onboarding/durable?s=${step ?? ""}`), [id, step]);
  if (!data || data.engine !== "temporal" || !data.state) return null;
  const days = data.reminder_after_minutes / 1440;
  const wait = days >= 1 ? `${+days.toFixed(1)} days` : `${Math.round(data.reminder_after_minutes)} minutes`;
  return (
    <Card title="Durable workflow" icon="git-network-outline" style={{ marginTop: 14 }}
      sub={`Temporal follows this onboarding across days. If the client is quiet for ${wait}, it sends a reminder; after several, it alerts the adviser.`}
      right={<Badge tone={data.state.stalled ? "serious" : "info"} label={data.state.stalled ? "Stalled" : titleCase(data.state.execution_status.toLowerCase())} />}>
      <Rows items={[["Workflow", data.workflow_id], ["Waiting at", titleCase(data.state.current_step)], ["Reminders sent", String(data.state.reminders_sent)]]} />
    </Card>
  );
}

export function ClientDetailScreen({ route }: NativeStackScreenProps<StaffStack, "ClientDetail">) {
  const { session } = useSession();
  const role = session!.user.role;
  const { data, error, refreshing, reload } = useLoad(() => api<ClientDetail>(`/clients/${route.params.id}`), [route.params.id]);
  const money = useLoad(() => api<MoneyPlan>(`/clients/${route.params.id}/finances`), [route.params.id]);
  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  const v = data.valuation;
  const k = data.kyc;
  const ob = data.onboarding;
  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <H1 sub={`${titleCase(data.client.category)} · ${data.client.family} family · PAN ${data.client.pan_masked || "not on file"}`}>{data.client.name}</H1>
      <View style={{ marginBottom: 12 }}><StatusBadge status={data.client.status} /></View>
      {!!data.segregation_issue && <ErrorNote message={`Segregation hold: ${data.segregation_issue}`} />}
      {ob && ob.status !== "completed" && (
        <Card title="Onboarding" icon="list-outline" sub={`Now at: ${ob.steps.find((s) => s.key === ob.current_step)?.label ?? titleCase(ob.current_step)}`}>
          {ob.current_step === "agreement" && ["adviser", "admin"].includes(role)
            ? <DraftAgreement id={data.client.id} onDone={reload} />
            : <Body>{ob.status === "failed" ? `Blocked: ${ob.blocked_reason}`
              : ob.current_step === "kyc" && k?.status === "review" ? "Waiting for the compliance decision on identity, below."
              : ob.current_step === "agreement" ? "Waiting for the adviser to draft the agreement." : "Waiting for the client."}</Body>}
        </Card>
      )}
      {k && (
        <Card title="Identity verification" icon="finger-print-outline"
          right={<Badge tone={k.status === "verified" ? "good" : k.status === "review" ? "serious" : "critical"} label={k.status === "review" ? "Needs review" : titleCase(k.status)} />}>
          <Rows items={[["Name", k.extraction.name || "—"], ["Born", k.extraction.date_of_birth || "—"], ["PAN", k.extraction.pan_masked || "—"],
            ["Aadhaar", k.extraction.aadhaar_last4 ? `XXXX XXXX ${k.extraction.aadhaar_last4}` : "—"], ["CKYC", k.ckyc || "—"]]} />
          {Object.entries(k.checks).filter(([, x]) => x.pass !== true).map(([key, x]) => <Body key={key} style={{ marginTop: 6 }}>• {x.detail}</Body>)}
          {k.status === "review" && ["compliance", "admin"].includes(role) && <KycDecision client={data} onDone={reload} />}
          {k.status === "review" && !["compliance", "admin"].includes(role) && <Body muted style={{ marginTop: 8 }}>Waiting for the compliance officer to decide.</Body>}
        </Card>
      )}
      {v.total_value > 0 && (
        <>
          <Card title="Portfolio" icon="pie-chart-outline" sub={inr(v.total_value)}><AllocationBar byClass={v.by_class} total={v.total_value} /></Card>
          {data.drift && <Card title="Against agreed bands" icon="speedometer-outline"><DriftBands rows={data.drift.rows} /></Card>}
        </>
      )}
      {money.data?.set && (
        <Card title="Money plan" icon="flag-outline" sub="Declared by the client">
          <Rows items={[["Monthly income", inr(money.data.monthly_income)], ["Expenses and loans", inr(money.data.monthly_expenses + money.data.monthly_emi)],
            ["Left over each month", inr(money.data.surplus)], ["Emergency fund", `${money.data.emergency_months} months`],
            ...money.data.goals.map((g) => [g.name, `${inr(g.target_amount)} by ${g.target_year}`] as [string, string])]} />
        </Card>
      )}
      {data.proposals.length > 0 && (
        <Card title="Proposals" icon="document-text-outline">
          {data.proposals.slice(0, 8).map((p) => (
            <View key={p.id} style={{ paddingVertical: 6, gap: 4 }}><Body>{p.summary}</Body><StatusBadge status={p.status} /></View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
