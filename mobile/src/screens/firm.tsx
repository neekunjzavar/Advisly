// Firm-wide oversight on the phone, for compliance officers and administrators: the More menu, compliance (identity
// reviews, alerts, grievances, rule pack), agents, fees, the audit ledger, the team and the developer API.
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { api } from "../api";
import type { StaffStack } from "../nav";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, Checkbox, Empty, ErrorNote, Field, H1, inr, Loading, Notice, Screen, Segmented, StatusBadge, titleCase } from "../ui";
import { dateTime, ListRow, Pair } from "./tools";

type Nav = NativeStackNavigationProp<StaffStack>;

// --- The More menu: everything that does not fit in the tab bar, filtered by role like the website's menu ----

const MORE: { group: string; items: { screen: keyof StaffStack; label: string; sub: string; icon: React.ComponentProps<typeof Ionicons>["name"]; roles?: string[] }[] }[] = [
  { group: "Advice", items: [
    { screen: "FirmTax", label: "Tax harvesting", sub: "Losses worth booking across the firm", icon: "trending-down-outline" },
  ] },
  { group: "Intelligence", items: [
    { screen: "Research", label: "Research", sub: "Universe, prices, SEBI updates and news", icon: "flask-outline" },
    { screen: "Agents", label: "Agents", sub: "What each agent may do, and every run step by step", icon: "hardware-chip-outline" },
    { screen: "Copilot", label: "Copilot", sub: "Ask about a client, a rule or your queue", icon: "chatbubbles-outline" },
  ] },
  { group: "Oversight", items: [
    { screen: "Compliance", label: "Compliance", sub: "Identity reviews, alerts, grievances and the rule pack", icon: "shield-checkmark-outline" },
    { screen: "Billing", label: "Fees", sub: "Family limits and invoices", icon: "receipt-outline" },
    { screen: "FirmAudit", label: "Audit ledger", sub: "Every step on record, chain and outside record checks", icon: "document-lock-outline" },
  ] },
  { group: "Platform", items: [
    { screen: "Team", label: "Team", sub: "Adviser applications and staff invitations", icon: "person-add-outline", roles: ["admin"] },
    { screen: "Developer", label: "Developer API", sub: "Scoped API keys for partners", icon: "key-outline", roles: ["admin"] },
  ] },
];

export function MoreScreen() {
  const navigation = useNavigation<Nav>();
  const { session } = useSession();
  const role = session!.user.role;
  return (
    <Screen>
      <H1 sub="Everything else your role can open.">More</H1>
      {MORE.map(({ group, items }) => {
        const mine = items.filter((i) => !i.roles || i.roles.includes(role));
        if (!mine.length) return null;
        return (
          <Card key={group} title={group} style={{ marginBottom: 14 }}>
            {mine.map((i) => (
              <ListRow key={i.screen} title={i.label} sub={i.sub} onPress={() => navigation.navigate(i.screen as never)} />
            ))}
          </Card>
        );
      })}
    </Screen>
  );
}

// --- Compliance ------------------------------------------------------------------------------------------

interface ReviewItem { id: string; client_id: string; client_name: string; checks: Record<string, { pass: boolean | null; detail: string }> }
interface Alert { id: string; code: string; severity: string; message: string }
interface Grievance { id: string; scores_ref: string; text: string; category: string; severity: string; route_to: string; status: string; draft_atr: string; due_on: string }
interface Pack { id: string; flat_cap_rupees: number; aua_cap_pct: number; advance_fee_max_months: number; retention_years: number; atr_days: number }

function GrievanceItem({ g, onDone }: { g: Grievance; onDone: () => void }) {
  const { c } = useTheme();
  const [text, setText] = useState(g.draft_atr);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const left = Math.ceil((new Date(g.due_on).getTime() - Date.now()) / 86_400_000);
  const file = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/grievances/${g.id}/file-atr`, { body: { text } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 10, gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        <Text style={{ color: c.ink3, fontSize: 12 }}>{g.scores_ref}</Text>
        <Badge label={g.category} />
        <Badge label={`Routed to ${g.route_to}`} />
        <StatusBadge status={g.status} />
      </View>
      {g.status !== "atr_filed" && <Body muted small>Due {new Date(g.due_on).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ({left} days left)</Body>}
      <Body>{g.text}</Body>
      {g.status !== "atr_filed" && (
        <>
          <Text style={{ color: c.ink, fontWeight: "600", marginTop: 4 }}>Action Taken Report, drafted by the agent. A person must complete and file it.</Text>
          <TextInput accessibilityLabel="Action Taken Report" value={text} onChangeText={setText} multiline
            style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, color: c.ink, backgroundColor: c.surface, padding: 10, minHeight: 90, textAlignVertical: "top" }} />
          {!!error && <ErrorNote message={error} />}
          <Button label="File with SCORES" variant="secondary" busy={busy} onPress={file} />
        </>
      )}
    </View>
  );
}

export function ComplianceScreen() {
  const navigation = useNavigation<Nav>();
  const reviews = useLoad(() => api<ReviewItem[]>("/kyc/reviews"));
  const alerts = useLoad(() => api<Alert[]>("/alerts"));
  const grievances = useLoad(() => api<Grievance[]>("/grievances"));
  const pack = useLoad(() => api<Pack>("/rule-packs/current"));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const run = async (agent: string) => {
    setBusy(agent);
    setError("");
    try {
      await api(`/agents/${agent}/run`, { method: "POST" });
      await Promise.all([alerts.reload(), grievances.reload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const reloadAll = () => { void reviews.reload(); void alerts.reload(); void grievances.reload(); };

  return (
    <Screen edges={["bottom"]} onRefresh={reloadAll} refreshing={reviews.refreshing}>
      <H1 sub="The sentinel watches obligations continuously. People resolve what it raises.">Compliance</H1>
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
        <Button label="Run sentinel" icon="pulse-outline" busy={busy === "sentinel"} disabled={!!busy} onPress={() => run("sentinel")} style={{ flex: 1 }} />
        <Button label="Sync SCORES" variant="secondary" busy={busy === "grievance"} disabled={!!busy} onPress={() => run("grievance")} style={{ flex: 1 }} />
      </View>
      {!!error && <ErrorNote message={error} />}
      <Card title="Identity reviews" icon="person-circle-outline" sub="e-KYC files where a check failed or needs a person">
        {!reviews.data ? (reviews.error ? <ErrorNote message={reviews.error} /> : <Loading />) : reviews.data.length === 0 ? <Empty icon="checkmark-done-outline">Nothing waiting.</Empty> : reviews.data.map((r) => (
          <ListRow key={r.id} title={r.client_name} onPress={() => navigation.navigate("ClientDetail", { id: r.client_id })}
            sub={Object.values(r.checks).filter((k) => k.pass !== true).map((k) => k.detail).join(" · ")} right={<Badge tone="warning" label="Review" />} />
        ))}
      </Card>
      <Card title="Open alerts" icon="alert-circle-outline" style={{ marginTop: 14 }}>
        {!alerts.data ? <Loading /> : alerts.data.length === 0 ? <Empty icon="checkmark-done-outline">No open alerts. Run the sentinel to check.</Empty> : alerts.data.map((a) => (
          <View key={a.id} style={{ paddingVertical: 8, gap: 4 }}>
            <StatusBadge status={a.severity} />
            <Body>{a.message}</Body>
          </View>
        ))}
      </Card>
      <Card title="Grievances" icon="chatbox-ellipses-outline" sub="Sandbox SCORES feed. The 21-day clock starts on receipt" style={{ marginTop: 14 }}>
        {!grievances.data ? <Loading /> : grievances.data.length === 0 ? <Empty>No complaints. Sync SCORES to pull one.</Empty>
          : grievances.data.map((g) => <GrievanceItem key={g.id} g={g} onDone={grievances.reload} />)}
      </Card>
      {pack.data && (
        <Card title="Rule pack in force" icon="book-outline" sub={pack.data.id} style={{ marginTop: 14 }}>
          <Pair label="Fixed fee limit" value={`${inr(pack.data.flat_cap_rupees)} / family / year`} />
          <Pair label="AUA fee limit" value={`${pack.data.aua_cap_pct}% / family / year`} />
          <Pair label="Advance fee" value={`${pack.data.advance_fee_max_months} months`} />
          <Pair label="Record retention" value={`${pack.data.retention_years} years`} />
          <Pair label="ATR deadline" value={`${pack.data.atr_days} days`} />
          <Body muted small style={{ marginTop: 6 }}>Limits are versioned data with citations. Have a compliance professional review them before production use.</Body>
        </Card>
      )}
    </Screen>
  );
}

// --- Agents ----------------------------------------------------------------------------------------------

interface Agent { key: string; title: string; module: string; purpose: string; authority: string; uses_llm: boolean; deterministic_core: string; runs: number; last_run: string | null }
interface Run { id: string; agent: string; trigger: string; status: string; llm_mode: string; duration_ms: number; started_at: string; steps: number }
interface Trace extends Run { trace: { name: string; detail: string }[]; input_tokens: number; output_tokens: number }

const AUTHORITY: Record<string, [string, "good" | "warning" | "critical" | "info"]> = {
  autonomous: ["Acts alone", "info"], human_approval: ["Adviser approves", "warning"], client_signoff: ["Client signs", "warning"], hard_gate: ["Hard gate", "critical"],
};
const RUNNABLE = new Set(["orchestrator", "research", "rebalancer", "tax_harvester", "fee_billing", "grievance", "sentinel"]);
const MODULES = ["Orchestration", "Onboarding", "Advisory", "Execution", "Compliance"];

export function AgentsScreen() {
  const { c } = useTheme();
  const agents = useLoad(() => api<Agent[]>("/agents"));
  const runs = useLoad(() => api<Run[]>("/agents/runs?limit=30"));
  const [module, setModule] = useState(MODULES[0]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [trace, setTrace] = useState<Trace | null>(null);

  const run = async (key: string) => {
    setBusy(key);
    setError("");
    try {
      await api(`/agents/${key}/run`, { method: "POST" });
      await Promise.all([agents.reload(), runs.reload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const open = async (id: string) => {
    try {
      setTrace(await api<Trace>(`/agents/runs/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!agents.data) return <Screen>{agents.error ? <ErrorNote message={agents.error} /> : <Loading />}</Screen>;
  return (
    <Screen edges={["bottom"]} onRefresh={() => { void agents.reload(); void runs.reload(); }} refreshing={agents.refreshing}>
      <H1 sub={`${agents.data.length} agents. Each states what it may do alone and which part of its work is fixed rules. Models never set a regulatory number.`}>Agents</H1>
      {!!error && <ErrorNote message={error} />}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 8 }}>
        {MODULES.map((m) => (
          <Pressable key={m} onPress={() => setModule(m)} accessibilityRole="button" accessibilityState={{ selected: m === module }}
            style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: m === module ? c.brand : c.line, backgroundColor: m === module ? c.brandSoft : "transparent" }}>
            <Text style={{ color: m === module ? c.brand : c.ink2, fontWeight: m === module ? "700" : "500" }}>{m}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {agents.data.filter((a) => a.module === module).map((a) => (
        <Card key={a.key} title={a.title} right={<Badge tone={AUTHORITY[a.authority]?.[1] ?? "neutral"} label={AUTHORITY[a.authority]?.[0] ?? a.authority} />} style={{ marginBottom: 12 }}>
          <Body>{a.purpose}</Body>
          <Pair label="Fixed rules" value={a.deterministic_core} />
          <Pair label="Uses a model" value={a.uses_llm ? "Yes" : "No"} />
          <Pair label="Runs" value={String(a.runs)} />
          {RUNNABLE.has(a.key) && <Button label="Run now" variant="secondary" busy={busy === a.key} disabled={!!busy} onPress={() => run(a.key)} />}
        </Card>
      ))}
      <Card title="Recent runs" icon="time-outline" sub="Tap a run to see each step it took" style={{ marginTop: 4 }}>
        {!runs.data ? <Loading /> : runs.data.length === 0 ? <Empty>No runs yet.</Empty> : runs.data.map((r) => (
          <ListRow key={r.id} title={titleCase(r.agent)} onPress={() => open(r.id)} right={<StatusBadge status={r.status} />}
            sub={`${r.trigger} · ${r.llm_mode} · ${r.duration_ms} ms · ${dateTime(r.started_at)}`} />
        ))}
      </Card>
      <Modal visible={!!trace} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setTrace(null)}>
        {trace && (
          <View style={{ flex: 1, backgroundColor: c.bg }}>
            <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 28 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <Text style={{ color: c.ink, fontSize: 20, fontWeight: "700" }}>{titleCase(trace.agent)}</Text>
                <Pressable onPress={() => setTrace(null)} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}>
                  <Ionicons name="close" size={24} color={c.ink2} />
                </Pressable>
              </View>
              <Body muted small>{trace.duration_ms} ms · {trace.llm_mode} · {trace.input_tokens + trace.output_tokens} tokens</Body>
              <View style={{ marginTop: 14, borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 14, gap: 12 }}>
                {trace.trace.map((s, i) => (
                  <View key={i}>
                    <Text style={{ color: c.ink, fontWeight: "600" }}>{titleCase(s.name)}</Text>
                    {!!s.detail && <Text style={{ color: c.ink2, fontSize: 13, marginTop: 2 }}>{s.detail}</Text>}
                  </View>
                ))}
              </View>
            </ScrollView>
          </View>
        )}
      </Modal>
    </Screen>
  );
}

// --- Fees, firm-wide ---------------------------------------------------------------------------------------

interface Monitor { financial_year: string; pack: string; families: { family: string; members: number; mode: string; cap: number | null; billed: number; used_pct: number | null; cap_applies: boolean }[] }
interface Invoice { id: string; number: string; client_name: string; period: string; requested_fee: number; fee: number; gst: number; status: string; capped: boolean }

function Meter({ used }: { used: number }) {
  const { c } = useTheme();
  const tone = used >= 90 ? c.critical : used >= 70 ? c.serious : c.good;
  return (
    <View style={{ marginTop: 6 }}>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.surface2, overflow: "hidden" }}>
        <View style={{ width: `${Math.min(100, used)}%`, height: 6, backgroundColor: tone }} />
      </View>
      <Text style={{ color: c.ink3, fontSize: 12, marginTop: 3 }}>{used.toFixed(0)}% of the yearly limit used</Text>
    </View>
  );
}

export function BillingScreen() {
  const { c } = useTheme();
  const monitor = useLoad(() => api<Monitor>("/fees/families"));
  const invoices = useLoad(() => api<Invoice[]>("/invoices"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const run = async () => {
    setBusy(true);
    try {
      const r = await api("/agents/fee_billing/run", { method: "POST" });
      setNote(r.invoices ? `${r.invoices} invoices raised for ${r.period}. ${r.capped} reduced to fit the family limit.` : `Invoices for ${r.period} already exist.`);
      await Promise.all([monitor.reload(), invoices.reload()]);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={() => { void monitor.reload(); void invoices.reload(); }} refreshing={monitor.refreshing}>
      <H1 sub="The limit binds across a family, not per person, so each invoice is checked against everything billed to that family this year.">Fees</H1>
      <Button label="Run quarterly billing" icon="receipt-outline" busy={busy} onPress={run} style={{ marginBottom: 14 }} />
      {!!note && <Notice>{note}</Notice>}
      {!!monitor.error && <ErrorNote message={monitor.error} />}
      {monitor.data && (
        <Card title={`Family limits, FY ${monitor.data.financial_year}`} icon="scale-outline" sub={`Rule pack ${monitor.data.pack}`}>
          {monitor.data.families.map((f) => (
            <View key={f.family} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 10 }}>
              <Text style={{ color: c.ink, fontWeight: "600" }}>{f.family}</Text>
              <Body muted small>{f.members} member{f.members === 1 ? "" : "s"} · {f.mode === "aua" ? "% of assets" : "Fixed fee"} · billed {inr(f.billed)} · limit {f.cap_applies ? inr(f.cap ?? 0) : "contractual"}</Body>
              {f.used_pct != null ? <Meter used={f.used_pct} /> : <View style={{ marginTop: 6 }}><Badge label="Outside the cap" /></View>}
            </View>
          ))}
        </Card>
      )}
      <Card title="Invoices" icon="document-text-outline" sub="GST is charged on top and does not count towards the limit" style={{ marginTop: 14 }}>
        {!invoices.data ? <Loading /> : invoices.data.length === 0 ? <Empty>No invoices yet.</Empty> : invoices.data.map((i) => (
          <ListRow key={i.id} title={`${i.client_name} · ${i.period}`} right={<StatusBadge status={i.status} />}
            sub={`${i.number} · fee ${inr(i.fee)}${i.capped ? ` (reduced from ${inr(i.requested_fee)})` : ""} · GST ${inr(i.gst)}`} />
        ))}
      </Card>
    </Screen>
  );
}

// --- Audit ledger, firm-wide --------------------------------------------------------------------------------

interface Event { seq: number; ts: string; actor: string; agent: string; action: string; subject: string; payload: string; hash: string }
interface AnchorResult {
  configured: boolean; backend: string | null; checkpoints: number; anchored: number; missing: string[]; mismatched: string[]; bad_signatures: string[]; valid: boolean;
}
const ACTIONS: { value: string; label: string }[] = [
  { value: "", label: "All" }, { value: "llm.", label: "AI calls" }, { value: "risk.", label: "Risk" }, { value: "proposal.", label: "Advice" },
  { value: "gate.", label: "Checks" }, { value: "orders.", label: "Orders" }, { value: "invoice.", label: "Invoices" }, { value: "grievance.", label: "Grievances" },
];

export function FirmAuditScreen() {
  const { c } = useTheme();
  const [filter, setFilter] = useState("");
  const events = useLoad(() => api<{ total: number; events: Event[] }>(`/audit/events?limit=60${filter ? `&action=${filter}` : ""}`), [filter]);
  const [verify, setVerify] = useState<{ valid: boolean; checked: number; head?: string; checkpoints?: { count: number } } | null>(null);
  const [tamper, setTamper] = useState<{ detected: boolean; altered_seq: number; altered_action: string; verification?: { broken_at_seq: number; reason: string } } | null>(null);
  const [anchors, setAnchors] = useState<AnchorResult | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const act = async (name: string, task: () => Promise<void>) => {
    setBusy(name);
    setError("");
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={events.reload} refreshing={events.refreshing}>
      <H1 sub="Every prompt, analysis step, signature and order, chained by SHA-256. The database rejects edits and deletions.">Audit ledger</H1>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        <Button label="Verify chain" icon="link-outline" busy={busy === "verify"} disabled={!!busy} style={{ flexGrow: 1 }}
          onPress={() => act("verify", async () => setVerify(await api("/audit/verify")))} />
        <Button label="Check outside record" variant="secondary" busy={busy === "anchors"} disabled={!!busy} style={{ flexGrow: 1 }}
          onPress={() => act("anchors", async () => setAnchors(await api("/audit/anchors")))} />
        <Button label="Seal checkpoint" variant="secondary" busy={busy === "seal"} disabled={!!busy} style={{ flexGrow: 1 }}
          onPress={() => act("seal", async () => { await api("/audit/checkpoints", { method: "POST" }); await events.reload(); })} />
        <Button label="Simulate tampering" variant="secondary" busy={busy === "tamper"} disabled={!!busy} style={{ flexGrow: 1 }}
          onPress={() => act("tamper", async () => setTamper(await api("/audit/tamper-demo", { method: "POST" })))} />
      </View>
      {!!error && <ErrorNote message={error} />}
      {verify && (
        <Card title="Chain verification" icon="link-outline" right={<Badge tone={verify.valid ? "good" : "critical"} label={verify.valid ? "Intact" : "Broken"} />} style={{ marginBottom: 14 }}>
          <Body>{verify.checked} events recomputed. Checkpoints matching: {verify.checkpoints?.count ?? 0}.</Body>
          {!!verify.head && <Body muted small>Head {verify.head}</Body>}
        </Card>
      )}
      {anchors && (
        <Card title="Outside record" icon="business-outline" style={{ marginBottom: 14 }}
          right={anchors.configured ? <Badge tone={anchors.valid ? "good" : "critical"} label={anchors.valid ? "Matches" : "Rewrite detected"} /> : undefined}>
          {!anchors.configured ? <Body>No witness or S3 Object Lock bucket is configured, so checkpoints are kept only in this database.</Body> : (
            <Body>
              {anchors.anchored} of {anchors.checkpoints} checkpoints match the {anchors.backend === "witness" ? "independent witness service" : "S3 Object Lock bucket"}.
              {anchors.mismatched.length > 0 ? ` ${anchors.mismatched.length} were changed in this database after they were recorded.` : ""}
              {anchors.bad_signatures.length > 0 ? ` ${anchors.bad_signatures.length} receipts have invalid signatures.` : ""}
              {anchors.missing.length > 0 ? ` ${anchors.missing.length} not recorded yet.` : ""}
            </Body>
          )}
        </Card>
      )}
      {tamper && (
        <Card title="Tampering test" icon="flask-outline" right={<Badge tone={tamper.detected ? "good" : "critical"} label={tamper.detected ? "Detected" : "Missed"} />} style={{ marginBottom: 14 }}>
          <Body>Changed event #{tamper.altered_seq} ({tamper.altered_action}) in a throwaway copy. Verification stopped at #{tamper.verification?.broken_at_seq}: {tamper.verification?.reason}.</Body>
          <Body muted small>The real ledger was not touched.</Body>
        </Card>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 8 }}>
        {ACTIONS.map((a) => (
          <Pressable key={a.value} onPress={() => setFilter(a.value)} accessibilityRole="button" accessibilityState={{ selected: a.value === filter }}
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: a.value === filter ? c.brand : c.line, backgroundColor: a.value === filter ? c.brandSoft : "transparent" }}>
            <Text style={{ color: a.value === filter ? c.brand : c.ink2, fontWeight: a.value === filter ? "700" : "500" }}>{a.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Card title={`${events.data?.total ?? 0} events`} icon="document-lock-outline" sub="Tap an event to see what was recorded">
        {!events.data ? <Loading /> : events.data.events.map((e) => (
          <View key={e.seq}>
            <ListRow title={`#${e.seq} · ${e.action}`} sub={`${dateTime(e.ts)} · ${e.agent || e.actor.split(":")[0]} · ${e.hash.slice(0, 12)}…`}
              onPress={() => setOpen(open === e.seq ? null : e.seq)} />
            {open === e.seq && (
              <Text selectable style={{ color: c.ink2, fontSize: 12, fontFamily: "monospace", backgroundColor: c.surface2, padding: 10, borderRadius: 8, marginBottom: 8 }}>{e.payload}</Text>
            )}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

// --- Team (administrators) ----------------------------------------------------------------------------------

interface Invitation { id: string; email: string; name: string; role: string; status: string; expires_at: string; created_at: string }
interface Application {
  id: string; name: string; email: string; status: string; nism_xa: string; nism_xb: string; experience_years: number;
  created_at: string; decided_by: string; simulated: boolean; decision_note: string;
}
const INVITE_TONE: Record<string, "good" | "warning" | "neutral"> = { accepted: "good", pending: "warning", revoked: "neutral", expired: "neutral" };

function ApplicationItem({ a, onDone }: { a: Application; onDone: () => void }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const decide = async (what: "approve" | "reject") => {
    setBusy(what);
    setError("");
    try {
      await api(`/firm/adviser-applications/${a.id}/${what}`, { body: { note } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 10, gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: c.ink, fontWeight: "600", flex: 1 }}>{a.name}</Text>
        <Badge tone={a.status === "approved" ? "good" : a.status === "pending" ? "warning" : "neutral"} label={a.simulated ? "Approved (simulated)" : titleCase(a.status)} />
      </View>
      <Body muted small>{a.email}</Body>
      <Body muted small>NISM X-A {a.nism_xa} · X-B {a.nism_xb} · {a.experience_years} years · applied {dateTime(a.created_at)}</Body>
      {a.status !== "pending" && <Body muted small>{titleCase(a.status)} by {a.decided_by}{a.decision_note ? `: ${a.decision_note}` : ""}</Body>}
      {a.status === "pending" && !rejecting && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button label="Approve" busy={busy === "approve"} disabled={!!busy} onPress={() => decide("approve")} style={{ flex: 1 }} />
          <Button label="Reject" variant="secondary" disabled={!!busy} onPress={() => setRejecting(true)} style={{ flex: 1 }} />
        </View>
      )}
      {rejecting && (
        <>
          <Field label="Reason, shown to the applicant" value={note} onChangeText={setNote} maxLength={500} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Reject" variant="danger" busy={busy === "reject"} disabled={note.trim().length < 3 || !!busy} onPress={() => decide("reject")} style={{ flex: 1 }} />
            <Button label="Cancel" variant="ghost" onPress={() => setRejecting(false)} style={{ flex: 1 }} />
          </View>
        </>
      )}
      {!!error && <ErrorNote message={error} />}
    </View>
  );
}

export function TeamScreen() {
  const applications = useLoad(() => api<Application[]>("/firm/adviser-applications"));
  const invitations = useLoad(() => api<Invitation[]>("/firm/invitations"));
  const [form, setForm] = useState<{ name: string; email: string; role: "adviser" | "compliance" }>({ name: "", email: "", role: "adviser" });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const [note, setNote] = useState("");
  const [mail, setMail] = useState<{ to: string; body: string } | null>(null);

  const problems = {
    name: form.name.trim().length < 2 ? "Enter the person's full name." : "",
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) ? "" : "Enter a valid work email.",
  };
  const invite = async () => {
    setSubmitted(true);
    if (problems.name || problems.email) return;
    setBusy("invite");
    setFail("");
    setMail(null);
    try {
      const r = await api<Invitation & { sandbox_message?: { to: string; body: string } }>("/firm/invitations",
        { body: { name: form.name.trim(), email: form.email.trim().toLowerCase(), role: form.role } });
      setNote(`Invitation sent to ${r.email}. It works for 7 days.`);
      setMail(r.sandbox_message ?? null);
      setForm({ name: "", email: "", role: "adviser" });
      setSubmitted(false);
      await invitations.reload();
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const revoke = async (id: string) => {
    setBusy(id);
    setFail("");
    try {
      await api(`/firm/invitations/${id}`, { method: "DELETE" });
      await invitations.reload();
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={() => { void applications.reload(); void invitations.reload(); }} refreshing={applications.refreshing}>
      <H1 sub="Advisers join your firm by applying and being approved, or by invitation. Client sign-up never grants staff access.">Team</H1>
      {!!note && <Notice tone="good">{note}</Notice>}
      {mail && (
        <Card title={`Sandbox mailbox: ${mail.to}`} icon="mail-open-outline" sub="No email service is set up, so the invitation is shown here." style={{ marginBottom: 14 }}>
          <Body>{mail.body}</Body>
        </Card>
      )}
      <Card title="Adviser applications" icon="briefcase-outline" sub="They cannot sign in until you approve them. NISM numbers are as entered and not checked with NISM in the sandbox.">
        {!applications.data ? (applications.error ? <ErrorNote message={applications.error} /> : <Loading />) : applications.data.length === 0
          ? <Empty>No applications yet.</Empty> : applications.data.map((a) => <ApplicationItem key={a.id} a={a} onDone={applications.reload} />)}
      </Card>
      <Card title="Invite someone" icon="mail-outline" style={{ marginTop: 14 }}>
        <Field label="Full name" value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} maxLength={120} error={submitted ? problems.name || undefined : undefined} />
        <Field label="Work email" value={form.email} onChangeText={(v) => setForm({ ...form, email: v })} autoCapitalize="none" keyboardType="email-address"
          maxLength={200} error={submitted ? problems.email || undefined : undefined} />
        <Segmented value={form.role} onChange={(v) => setForm({ ...form, role: v })}
          options={[{ value: "adviser", label: "Adviser" }, { value: "compliance", label: "Compliance officer" }]} />
        {!!fail && <ErrorNote message={fail} />}
        <Button label="Send invitation" busy={busy === "invite"} onPress={invite} />
      </Card>
      <Card title="Invitations" icon="people-outline" style={{ marginTop: 14 }}>
        {!invitations.data ? <Loading /> : invitations.data.length === 0 ? <Empty>No invitations yet.</Empty> : invitations.data.map((i) => (
          <View key={i.id}>
            <ListRow title={i.name} sub={`${i.email} · ${titleCase(i.role)} · sent ${dateTime(i.created_at)}`} right={<Badge tone={INVITE_TONE[i.status] ?? "neutral"} label={titleCase(i.status)} />} />
            {i.status === "pending" && <Button label="Revoke" variant="ghost" icon="person-remove-outline" busy={busy === i.id} onPress={() => revoke(i.id)} />}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

// --- Developer API (administrators) --------------------------------------------------------------------------

interface Keys { available_scopes: string[]; keys: { id: string; name: string; prefix: string; scopes: string[]; revoked: boolean; last_used_at: string | null }[] }

export function DeveloperScreen() {
  const { c } = useTheme();
  const { data, error, refreshing, reload } = useLoad(() => api<Keys>("/developer/keys"));
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["clients:read", "portfolios:read"]);
  const [secret, setSecret] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState("");

  const create = async () => {
    setFormError("");
    if (name.trim().length < 2) return setFormError("Give the key a name, like Partner CRM.");
    if (!scopes.length) return setFormError("Choose at least one scope.");
    setBusy("create");
    try {
      const r = await api("/developer/keys", { body: { name: name.trim(), scopes } });
      setSecret(r.secret);
      setName("");
      await reload();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const revoke = async (id: string) => {
    setBusy(id);
    try {
      await api(`/developer/keys/${id}`, { method: "DELETE" });
      await reload();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Build on Advisly with scoped keys. Keys can read and start analysis, but never approve or execute.">Developer API</H1>
      {!!error && <ErrorNote message={error} />}
      {!!secret && (
        <Card title="Copy this key now" icon="key-outline" tone="brand" sub="It will not be shown again. Press and hold it to copy." style={{ marginBottom: 14 }}>
          <Text selectable style={{ color: c.ink, fontFamily: "monospace", fontSize: 13 }}>{secret}</Text>
        </Card>
      )}
      {!data ? <Loading /> : (
        <>
          <Card title="Create a key" icon="key-outline">
            <Field label="Name" value={name} onChangeText={setName} placeholder="Partner CRM" />
            <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 6 }}>Scopes</Text>
            {data.available_scopes.map((s) => (
              <Checkbox key={s} checked={scopes.includes(s)} onChange={(on) => setScopes(on ? [...scopes, s] : scopes.filter((x) => x !== s))}>
                <Text style={{ color: c.ink2, fontFamily: "monospace", fontSize: 13 }}>{s}</Text>
              </Checkbox>
            ))}
            {!!formError && <ErrorNote message={formError} />}
            <Button label="Create key" busy={busy === "create"} onPress={create} />
          </Card>
          <Card title="Keys" icon="lock-closed-outline" style={{ marginTop: 14 }}>
            {data.keys.length === 0 ? <Empty>No keys yet.</Empty> : data.keys.map((k) => (
              <View key={k.id}>
                <ListRow title={k.name} sub={`${k.prefix}… · ${k.scopes.join(", ")} · last used ${k.last_used_at ? dateTime(k.last_used_at) : "never"}`}
                  right={k.revoked ? <Badge label="Revoked" /> : undefined} />
                {!k.revoked && <Button label="Revoke" variant="ghost" busy={busy === k.id} onPress={() => revoke(k.id)} />}
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}
