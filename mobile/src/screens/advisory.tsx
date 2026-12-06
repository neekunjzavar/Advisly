// The adviser-client relationship on the phone. Clients choose an adviser and ask them; advisers accept, review an
// account and publish advice; clients see their adviser and respond to advice. Same API as the web app.
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api, ApiError } from "../api";
import type { AdvisorStack, ClientStack } from "../nav";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import { isShareLeg, orderText, SHARE_KINDS, wholeShares } from "../legs";
import { parseRupees, rupeesReadback } from "../validation";
import { AllocationBar, Badge, Body, Button, Card, DriftBands, Empty, ErrorNote, Field, H1, inr, inrShort, Loading, Notice, Rows, Screen, Segmented, Stat, StatSheet, titleCase, type DriftRow } from "../ui";

// --- Shapes ------------------------------------------------------------------------------------------

interface Adviser { id: string; name: string; firm: string; sebi_reg_no: string; clients: number; experience_years: number | null; on_advisly_since: string }
export interface Assignment {
  id: string; status: string; message: string; requested_at: string; responded_at: string | null; ended_at: string | null; end_reason: string;
  adviser: Adviser; client?: { id: string; display_name: string; category: string; stage: string }; will_see?: string[]; stale?: boolean;
}
interface Leg {
  leg_id?: string; instrument_id: string; name: string; side: string; amount: number; reason: string;
  quantity?: number; unit?: "shares" | "rupees"; kind?: string; price?: number;
}
interface Impact {
  before: Record<string, number>; after: Record<string, number>; bands: Record<string, { low: number; high: number }> | null;
  drift_after?: boolean; estimated_tax: number; estimated_exit_loads: number; estimates_note: string;
  suitability_problems?: string[]; holdings_problems?: string[];
}
export interface Recommendation {
  id: string; client_id: string; client_name: string; status: string; summary: string; client_note: string; legs: Leg[]; origin: string;
  rationale: string; risks: string; assumptions: string; version: number; published_at: string | null; created_at: string; client_response: string;
  impact?: Impact | null; versions?: { version: number; published_by: string; published_at: string; sha256: string }[];
  messages?: { id: string; author: string; role: string; body: string; created_at: string }[]; published_by?: string | null; can_respond?: boolean;
}
interface ClientCard { id: string; name: string; stage: string; value: number; risk_category: string | null; attention: string[] }

type AdvisorNav = NativeStackNavigationProp<AdvisorStack>;
type ClientNav = NativeStackNavigationProp<ClientStack>;

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const STATUS: Record<string, [string, "good" | "warning" | "neutral" | "critical" | "info"]> = {
  requested: ["Requested", "warning"], active: ["Active", "good"], declined: ["Declined", "neutral"], withdrawn: ["Cancelled by client", "neutral"], ended: ["Ended", "neutral"],
  proposed: ["Draft", "neutral"], being_revised: ["Being revised", "warning"], adviser_approved: ["Waiting for client", "warning"],
  executed: ["Approved and carried out", "good"], client_confirmed: ["Approved", "good"], blocked: ["Approved, stopped by checks", "critical"],
  rejected: ["Declined", "neutral"], superseded: ["Replaced", "neutral"], routing_failed: ["Not yet carried out", "critical"],
};
function StateBadge({ status, question }: { status: string; question?: boolean }) {
  if (question && status === "adviser_approved") return <Badge tone="info" label="Client asked a question" />;
  const [label, tone] = STATUS[status] ?? [titleCase(status), "neutral"];
  return <Badge tone={tone} label={label} />;
}

/** The screen-level error, with a clear message when access has ended. */
function Failure({ error, status }: { error: string; status?: number }) {
  if (status === 403) return <Card title="You do not have access" icon="lock-closed-outline"><Body muted>{error}</Body></Card>;
  return <ErrorNote message={error} />;
}

function useGuarded<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [status, setStatus] = useState<number | undefined>();
  const r = useLoad(async () => {
    try {
      const out = await load();
      setStatus(undefined);
      return out;
    } catch (e) {
      setStatus(e instanceof ApiError ? e.status : undefined);
      throw e;
    }
  }, deps);
  return { ...r, status };
}

function Row({ title, sub, right, onPress }: { title: string; sub?: string; right?: React.ReactNode; onPress?: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => ({ paddingVertical: 10, flexDirection: "row", gap: 10, alignItems: "center", opacity: pressed ? 0.6 : 1 })}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontWeight: "600", fontSize: 15 }}>{title}</Text>
        {!!sub && <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2 }}>{sub}</Text>}
      </View>
      {right}
    </Pressable>
  );
}

// --- Adviser: dashboard -------------------------------------------------------------------------------

interface Dashboard {
  adviser: { name: string; firm: string };
  counts: { clients: number; pending_requests: number; needs_attention: number; awaiting_response: number; drafts: number };
  needs_attention: ClientCard[]; pending_requests: Assignment[]; awaiting_response: Recommendation[]; drafts: Recommendation[];
}

export function AdvisorHome() {
  const navigation = useNavigation<AdvisorNav>();
  // The dashboard is a tab, so its navigator can switch to the sibling tabs behind each number.
  const openTab = (name: "MyClients" | "Requests" | "Recommendations") => (navigation as unknown as { navigate: (n: string) => void }).navigate(name);
  const { data, error, status, refreshing, reload } = useGuarded(() => api<Dashboard>("/advisor/dashboard"));
  if (!data) return <Screen>{error ? <Failure error={error} status={status} /> : <Loading />}</Screen>;
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub={data.adviser.firm}>Hello, {data.adviser.name.split(" ")[0]}</H1>
      <Button label="Run portfolio check" icon="scan-outline" onPress={() => navigation.navigate("PortfolioCheck")} style={{ marginBottom: 14 }} />
      <StatSheet style={{ marginBottom: 14 }}>
        <Stat icon="people-outline" label="My clients" value={String(data.counts.clients)} onPress={() => openTab("MyClients")} />
        <Stat icon="mail-unread-outline" label="Client requests" value={String(data.counts.pending_requests)} onPress={() => openTab("Requests")} />
        <Stat icon="alert-circle-outline" label="Need attention" value={String(data.counts.needs_attention)} attention={data.counts.needs_attention > 0}
          onPress={data.counts.needs_attention ? () => openTab("MyClients") : undefined} />
        <Stat icon="document-text-outline" label="Awaiting client" value={String(data.counts.awaiting_response)} onPress={() => openTab("Recommendations")} />
      </StatSheet>
      {data.pending_requests.length > 0 && (
        <Card title="Clients asking for you" icon="mail-unread-outline" sub="They chose you and are waiting for your answer." tone="brand" style={{ marginBottom: 14 }}>
          {data.pending_requests.map((a) => <IncomingRequest key={a.id} a={a} onDone={reload} />)}
        </Card>
      )}
      <Card title="Needs attention" icon="alert-circle-outline">
        {data.needs_attention.length === 0 ? <Empty icon="checkmark-done-outline">Nothing needs you right now.</Empty> : data.needs_attention.map((c) => (
          <Row key={c.id} title={c.name} sub={c.attention.join(" · ")} onPress={() => navigation.navigate("Workspace", { id: c.id })} />
        ))}
      </Card>
      <Card title="Waiting for the client" icon="time-outline" style={{ marginTop: 14 }}>
        {data.awaiting_response.length === 0 ? <Empty>No recommendations are waiting.</Empty> : data.awaiting_response.map((r) => (
          <Row key={r.id} title={r.client_name} sub={r.summary} right={<StateBadge status={r.status} question={r.client_response === "question"} />}
            onPress={() => navigation.navigate("Recommendation", { id: r.id })} />
        ))}
      </Card>
      <Card title="Drafts" icon="create-outline" style={{ marginTop: 14 }}>
        {data.drafts.length === 0 ? <Empty>No drafts.</Empty> : data.drafts.map((r) => (
          <Row key={r.id} title={r.client_name} sub={`${r.origin === "system" ? "System proposal: " : ""}${r.summary}`} onPress={() => navigation.navigate("Recommendation", { id: r.id })} />
        ))}
      </Card>
      <Card title="Compliance" icon="shield-checkmark-outline" sub="For your own clients" style={{ marginTop: 14 }}>
        <Row title="Fees" sub="Family limits, invoices and this quarter's billing" onPress={() => navigation.navigate("Fees")} />
        <Row title="Audit ledger" sub="Every recorded step for your clients, and chain verification" onPress={() => navigation.navigate("AuditLedger")} />
        <Row title="Grievances" sub="SCORES complaints, routing and the Action Taken Report" onPress={() => navigation.navigate("Grievances")} />
      </Card>
      <Card title="Tools" icon="construct-outline" style={{ marginTop: 14 }}>
        <Row title="Tax-loss harvesting" sub="Losses worth booking for your clients. You review before anything is drafted" onPress={() => navigation.navigate("TaxHarvest")} />
        <Row title="Research" sub="Universe, prices, SEBI updates and company news" onPress={() => navigation.navigate("Research")} />
        <Row title="Copilot" sub="Ask about a client, a rule or your queue" onPress={() => navigation.navigate("Copilot")} />
      </Card>
    </Screen>
  );
}

// --- Adviser: portfolio check. The analysis is reviewed first; nothing is drafted until the adviser approves ---

interface Finding {
  client: { id: string; name: string }; outcome: string; note: string; category?: string; total_value?: number;
  drift?: { rows: DriftRow[] }; legs?: Leg[]; estimated_tax?: number; summary?: string; uncurable?: string[]; proposal_id?: string;
}
const OUTCOME: Record<string, [string, "good" | "warning" | "neutral" | "critical" | "info"]> = {
  suggestion: ["Basket suggested", "warning"], no_trades: ["Needs your judgement", "critical"], open_proposal: ["Already open", "info"],
  in_band: ["Within bands", "good"], no_profile: ["No signed profile", "neutral"], no_holdings: ["No holdings", "neutral"],
};

export function PortfolioCheckScreen({ navigation }: NativeStackScreenProps<AdvisorStack, "PortfolioCheck">) {
  const [rows, setRows] = useState<Finding[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const run = async (key: string, step: () => Promise<void>) => {
    setBusy(key);
    setError("");
    try { await step(); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  const scan = () => run("scan", async () => { setRows((await api<{ results: Finding[] }>("/advisor/rebalance/scan", { method: "POST" })).results); });

  return (
    <Screen edges={["bottom"]}>
      <Body muted>The rebalancing agent measures each client against their agreed bands and suggests a basket. You review it first: nothing is drafted, sent or traded until you approve.</Body>
      <Button label={rows ? "Run again" : "Run check for my clients"} icon="scan-outline" busy={busy === "scan"} onPress={scan} style={{ marginVertical: 12 }} />
      {!!error && <ErrorNote message={error} />}
      {rows && rows.length === 0 && <Empty icon="people-outline">You have no clients yet.</Empty>}
      {rows?.map((f) => {
        const [label, tone] = OUTCOME[f.outcome] ?? [titleCase(f.outcome), "neutral"];
        return (
          <Card key={f.client.id} title={f.client.name} sub={f.category ? `${f.category} · ${inrShort(f.total_value ?? 0)}` : undefined}
            right={<Badge tone={tone} label={label} />} style={{ marginBottom: 12 }}>
            <Body muted small>{f.note}</Body>
            {f.outcome === "suggestion" && (
              <>
                {f.drift && <View style={{ marginTop: 8 }}><DriftBands rows={f.drift.rows} /></View>}
                {f.legs?.map((l, i) => <Row key={i} title={`${titleCase(l.side)} ${l.name}`} sub={`${orderText(l)} · ${l.reason}`} />)}
                <Body small>{`Estimated tax ${inr(f.estimated_tax ?? 0)} (estimate at today's prices)`}</Body>
                {!!f.uncurable?.length && <Notice tone="warning">{f.summary}</Notice>}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                  <Button label="Approve and draft" busy={busy === `a${f.client.id}`} style={{ flex: 1 }}
                    onPress={() => run(`a${f.client.id}`, async () => {
                      const r = await api<{ id: string }>(`/advisor/clients/${f.client.id}/rebalance/accept`, { method: "POST" });
                      navigation.navigate("Recommendation", { id: r.id });
                    })} />
                  <Button label="Not now" variant="secondary" busy={busy === `d${f.client.id}`} style={{ flex: 1 }}
                    onPress={() => run(`d${f.client.id}`, async () => {
                      await api(`/advisor/clients/${f.client.id}/rebalance/dismiss`, { body: { reason: "" } });
                      setRows((x) => x?.filter((y) => y.client.id !== f.client.id) ?? null);
                    })} />
                </View>
              </>
            )}
            {f.outcome === "open_proposal" && !!f.proposal_id && <Button label="Open it" variant="secondary" onPress={() => navigation.navigate("Recommendation", { id: f.proposal_id! })} />}
            {f.outcome === "no_trades" && <Button label="Open client" variant="secondary" onPress={() => navigation.navigate("Workspace", { id: f.client.id })} />}
          </Card>
        );
      })}
    </Screen>
  );
}

// --- Adviser: clients who asked for you -----------------------------------------------------------------

/** A client's request with Accept and Decline (and an optional reason the client sees). */
function IncomingRequest({ a, onDone }: { a: Assignment; onDone: (note: string) => Promise<unknown> }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const name = a.client?.display_name ?? "This client";
  const act = async (what: "accept" | "decline") => {
    setBusy(what);
    setFail("");
    try {
      await api(`/assignments/${a.id}/${what}`, what === "accept" ? { method: "POST" } : { body: { reason } });
      await onDone(what === "accept" ? `${name} is now your client.` : `You declined ${name}'s request.`);
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return (
    <View style={{ paddingVertical: 10 }}>
      <Row title={name} sub={`${a.client?.stage ?? ""} · asked ${when(a.requested_at)}${a.stale ? " · waiting more than 3 days" : ""}`}
        right={a.status !== "requested" ? <StateBadge status={a.status} /> : undefined} />
      {!!a.message && <Body>{`"${a.message}"`}</Body>}
      {a.status === "requested" && !declining && (
        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <Button label="Accept" icon="checkmark-outline" busy={busy === "accept"} disabled={!!busy} onPress={() => act("accept")} style={{ flex: 1 }} />
          <Button label="Decline" variant="secondary" disabled={!!busy} onPress={() => setDeclining(true)} style={{ flex: 1 }} />
        </View>
      )}
      {declining && (
        <View style={{ marginTop: 8 }}>
          <Field label="Reason for the client (optional)" value={reason} onChangeText={setReason} maxLength={500} placeholder="For example, my client book is full" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Decline request" variant="danger" busy={busy === "decline"} onPress={() => act("decline")} style={{ flex: 1 }} />
            <Button label="Back" variant="secondary" disabled={!!busy} onPress={() => setDeclining(false)} style={{ flex: 1 }} />
          </View>
        </View>
      )}
      {a.status !== "requested" && !!a.end_reason && <Body muted small>{a.end_reason}</Body>}
      {!!fail && <ErrorNote message={fail} />}
    </View>
  );
}

export function ClientRequests() {
  const { data, error, status, refreshing, reload } = useGuarded(() => api<Assignment[]>("/advisor/requests"));
  const [note, setNote] = useState("");
  const done = async (n: string) => {
    setNote(n);
    await reload();
  };
  const waiting = data?.filter((a) => a.status === "requested") ?? [];
  const answered = data?.filter((a) => a.status !== "requested") ?? [];
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Clients who chose you and asked you to be their adviser. Their records open once you accept.">Client requests</H1>
      {!!note && <Notice>{note}</Notice>}
      {error ? <Failure error={error} status={status} /> : !data ? <Loading /> : (
        <>
          <Card title="Waiting for your answer" icon="mail-unread-outline">
            {waiting.length === 0 ? <Empty icon="mail-open-outline">No requests right now.</Empty>
              : waiting.map((a) => <IncomingRequest key={a.id} a={a} onDone={done} />)}
          </Card>
          {answered.length > 0 && (
            <Card title="Earlier requests" icon="time-outline" style={{ marginTop: 14 }}>
              {answered.map((a) => <IncomingRequest key={a.id} a={a} onDone={done} />)}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

// --- Adviser: my clients and recommendations ----------------------------------------------------------

export function MyClients() {
  const navigation = useNavigation<AdvisorNav>();
  const { data: rows, error, status, refreshing, reload } = useGuarded(() => api<ClientCard[]>("/advisor/clients"));
  const data = rows ? [...rows].sort((a, b) => Number(b.attention.length > 0) - Number(a.attention.length > 0)) : rows;
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Clients who chose you as their adviser.">My clients</H1>
      {error ? <Failure error={error} status={status} /> : !data ? <Loading /> : data.length === 0 ? <Empty icon="people-outline">No clients yet. Clients choose their adviser; accept a request under Requests to start.</Empty> : (
        <Card>
          {data.map((c) => (
            <Row key={c.id} title={c.name} sub={`${c.stage} · ${inrShort(c.value)}${c.attention.length ? ` · Needs attention: ${c.attention.join("; ")}` : ""}`}
              onPress={() => navigation.navigate("Workspace", { id: c.id })} />
          ))}
        </Card>
      )}
    </Screen>
  );
}

export function AdvisorRecommendations() {
  const navigation = useNavigation<AdvisorNav>();
  const [state, setState] = useState<"all" | "drafts" | "awaiting" | "answered">("all");
  const { data, error, status, refreshing, reload } = useGuarded(() => api<Recommendation[]>(`/advisor/recommendations?state=${state}`), [state]);
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Drafts are private until you publish.">Recommendations</H1>
      <Segmented value={state} onChange={setState} options={[{ value: "all", label: "All" }, { value: "drafts", label: "Drafts" }, { value: "awaiting", label: "Waiting" }, { value: "answered", label: "Answered" }]} />
      <View style={{ height: 12 }} />
      {error ? <Failure error={error} status={status} /> : !data ? <Loading /> : data.length === 0 ? <Empty>Nothing here yet.</Empty> : (
        <Card>
          {data.map((r) => (
            <Row key={r.id} title={r.client_name} sub={r.summary} right={<StateBadge status={r.status} question={r.client_response === "question"} />}
              onPress={() => navigation.navigate("Recommendation", { id: r.id })} />
          ))}
        </Card>
      )}
    </Screen>
  );
}

// --- Adviser: one client's workspace ------------------------------------------------------------------

interface Workspace {
  client: { id: string; name: string; category: string; stage: string };
  kyc: { status: string; checks_passed: number; checks_total: number; open: string[] } | null;
  risk_profile: { category: string; capacity_score: number; appetite_score: number } | null;
  risk_profile_signed: boolean;
  agreement: { status: string } | null;
  finances: { set: boolean; surplus: number; emergency_months: number; goals: { name: string; target_amount: number; target_year: number }[] };
  valuation: { total_value: number; cash: number; by_class: Record<string, number> };
  drift: { rows: DriftRow[]; breached: boolean } | null;
  prerequisites: { key: string; label: string; met: boolean; how: string }[];
  recommendations: Recommendation[];
}

export function WorkspaceScreen({ route, navigation }: NativeStackScreenProps<AdvisorStack, "Workspace">) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data, error: loadError, status, refreshing, reload } = useGuarded(() => api<Workspace>(`/advisor/clients/${route.params.id}/workspace`), [route.params.id]);
  useEffect(() => { if (data) navigation.setOptions({ title: data.client.name }); }, [data, navigation]);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api<Recommendation>(`/advisor/clients/${route.params.id}/recommendations`, { body: { summary: "", legs: [] } });
      navigation.navigate("Recommendation", { id: r.id });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Screen edges={["bottom"]}>{loadError ? <Failure error={loadError} status={status} /> : <Loading />}</Screen>;
  return (
    <Screen edges={["bottom"]} onRefresh={reload} refreshing={refreshing}>
      <Body muted>{`${titleCase(data.client.category)} · ${data.client.stage}`}</Body>
      <Button label="New recommendation" icon="add-circle-outline" busy={busy} onPress={start} style={{ marginVertical: 12 }} />
      {!!error && <ErrorNote message={error} />}
      <Card title="Before advice can be acted on" icon="shield-checkmark-outline">
        {data.prerequisites.map((p) => (
          <View key={p.key} style={{ paddingVertical: 6 }}>
            <Text style={{ color: p.met ? c.ink : c.ink, fontWeight: p.met ? "400" : "600" }}>{p.met ? "✓ " : "✗ "}{p.label}</Text>
            {!!p.how && <Text style={{ color: c.ink3, fontSize: 13 }}>{p.how}</Text>}
          </View>
        ))}
      </Card>
      <Card title="Summary" icon="person-outline" style={{ marginTop: 14 }}>
        <Rows items={[
          ["Identity", data.kyc ? `${titleCase(data.kyc.status)} (${data.kyc.checks_passed}/${data.kyc.checks_total} checks)` : "Not started"],
          ["Risk profile", data.risk_profile ? `${titleCase(data.risk_profile.category)}${data.risk_profile_signed ? ", signed" : ", unsigned"}` : "Not answered"],
          ["Scores", data.risk_profile ? `Capacity ${data.risk_profile.capacity_score}, appetite ${data.risk_profile.appetite_score}` : "—"],
          ["Agreement", data.agreement ? titleCase(data.agreement.status) : "Not drafted"],
          ["Left to invest monthly", data.finances.set ? inr(data.finances.surplus) : "Not given"],
          ["Goals", data.finances.goals.length ? data.finances.goals.map((g) => `${g.name} (${inrShort(g.target_amount)} by ${g.target_year})`).join(", ") : "None"],
        ]} />
      </Card>
      <Card title="Portfolio" icon="pie-chart-outline" sub={inr(data.valuation.total_value)} style={{ marginTop: 14 }}>
        {data.valuation.total_value ? <AllocationBar byClass={data.valuation.by_class} total={data.valuation.total_value} /> : <Empty>No holdings yet.</Empty>}
        {data.drift && <View style={{ marginTop: 10 }}><DriftBands rows={data.drift.rows} /></View>}
      </Card>
      <Card title="Recommendations" icon="document-text-outline" style={{ marginTop: 14 }}>
        {data.recommendations.length === 0 ? <Empty>None yet.</Empty> : data.recommendations.map((r) => (
          <Row key={r.id} title={r.summary} sub={r.published_at ? `Published ${when(r.published_at)}` : "Not published"} right={<StateBadge status={r.status} />}
            onPress={() => navigation.navigate("Recommendation", { id: r.id })} />
        ))}
      </Card>
    </Screen>
  );
}

// --- Shared: what a recommendation says ---------------------------------------------------------------

function Body2({ heading, text }: { heading: string; text: string }) {
  const { c } = useTheme();
  if (!text) return null;
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 2 }}>{heading}</Text>
      <Text style={{ color: c.ink2, lineHeight: 20 }}>{text}</Text>
    </View>
  );
}

function ImpactView({ impact }: { impact?: Impact | null }) {
  // An empty estimate is a version published without one, not a portfolio of zeros.
  if (!impact?.before) return null;
  const pct = (n: number | undefined) => `${(n ?? 0).toFixed(1)}%`;
  const problems = [...(impact.suitability_problems ?? []), ...(impact.holdings_problems ?? [])];
  return (
    <Card title="Expected effect (estimates)" icon="calculator-outline" style={{ marginTop: 14 }}>
      <Rows items={[
        ...["equity", "debt", "alternatives", "cash"].map((k) => [titleCase(k), `${pct(impact.before?.[k])} → ${pct(impact.after?.[k])}`] as [string, string]),
        ["Estimated tax", inr(impact.estimated_tax)], ["Estimated exit loads", inr(impact.estimated_exit_loads)],
        ["Within risk bands after", impact.bands ? (impact.drift_after ? "No" : "Yes") : "Unknown"],
      ]} />
      {problems.length > 0 && <ErrorNote message={problems.join(" ")} />}
      <Body muted small>{impact.estimates_note}</Body>
    </Card>
  );
}

function RecommendationView({ rec }: { rec: Recommendation }) {
  return (
    <>
      <Card title="Suggested action" icon="swap-horizontal-outline">
        {rec.legs.map((l, i) => <Row key={l.leg_id ?? i} title={`${titleCase(l.side)} ${l.name}`} sub={`${orderText(l)}${l.reason ? ` · ${l.reason}` : ""}`} />)}
        <Body2 heading="Why" text={rec.rationale} />
        <Body2 heading="In plain words" text={rec.client_note} />
        <Body2 heading="Material risks" text={rec.risks} />
        <Body2 heading="Assumptions" text={rec.assumptions} />
      </Card>
      <ImpactView impact={rec.impact} />
      {!!rec.versions?.length && <Body muted small style={{ marginTop: 8 }}>{`Version ${rec.versions[0].version}, published by ${rec.versions[0].published_by} on ${when(rec.versions[0].published_at)}.`}</Body>}
    </>
  );
}

function Thread({ rec, onChange, canWrite }: { rec: Recommendation; onChange: (r: Recommendation) => void; canWrite: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      onChange(await api<Recommendation>(`/recommendations/${rec.id}/messages`, { body: { body: text } }));
      setText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Questions" icon="chatbubbles-outline" style={{ marginTop: 14 }}>
      {(rec.messages ?? []).length === 0 && <Body muted>No questions yet.</Body>}
      {(rec.messages ?? []).map((m) => <Row key={m.id} title={m.body} sub={`${m.author} · ${when(m.created_at)}`} />)}
      {canWrite && (
        <>
          <Field label="Your message" value={text} onChangeText={setText} multiline maxLength={2000} />
          <Button label="Send" icon="send-outline" busy={busy} disabled={text.trim().length < 2} onPress={send} />
        </>
      )}
      {!!error && <ErrorNote message={error} />}
    </Card>
  );
}

// --- Adviser: draft, publish, revise -------------------------------------------------------------------

interface DraftLeg { instrument_id: string; name: string; side: string; amount: string; quantity: string; unit: "shares" | "rupees"; price: number; reason: string }
interface DraftForm { summary: string; rationale: string; risks: string; assumptions: string; client_note: string; legs: DraftLeg[] }
interface Listing { instrument_id: string | null; symbol: string | null; name: string; kind: string; price: number | null }

function formOf(r: Recommendation): DraftForm {
  return { summary: r.summary === "Recommendation from your adviser" ? "" : r.summary, rationale: r.rationale, risks: r.risks, assumptions: r.assumptions,
    client_note: r.client_note ?? "",
    legs: r.legs.map((l) => {
      const unit = isShareLeg(l) ? "shares" : "rupees";
      return { instrument_id: l.instrument_id, name: l.name, side: l.side, unit, reason: l.reason,
        amount: unit === "rupees" ? String(l.amount) : "", quantity: unit === "shares" ? String(Math.round(l.quantity ?? 0)) : "",
        price: l.price ?? (l.quantity ? l.amount / l.quantity : 0) };
    }) };
}

export function RecommendationScreen({ route, navigation }: NativeStackScreenProps<AdvisorStack, "Recommendation">) {
  const { data, error, status, setData } = useGuarded(() => api<Recommendation>(`/recommendations/${route.params.id}`), [route.params.id]);
  useEffect(() => { if (data) navigation.setOptions({ title: data.client_name }); }, [data, navigation]);
  if (!data) return <Screen edges={["bottom"]}>{error ? <Failure error={error} status={status} /> : <Loading />}</Screen>;
  return data.status === "proposed" ? <DraftEditor rec={data} onSaved={setData} /> : <PublishedView rec={data} onChange={setData} />;
}

function DraftEditor({ rec, onSaved }: { rec: Recommendation; onSaved: (r: Recommendation) => void }) {
  const [f, setF] = useState<DraftForm>(() => formOf(rec));
  const [section, setSection] = useState("summary");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [restored, setRestored] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [impact, setImpact] = useState<Impact | null>(null);
  const [noteDrafted, setNoteDrafted] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Listing[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const first = useRef(true);
  const target = useMemo(() => ({ kind: "recommendation", ref_id: rec.id, client_id: rec.client_id }), [rec.id, rec.client_id]);

  // Reopen the saved draft and the section being edited. Restoring never publishes or submits anything.
  useEffect(() => {
    api<{ payload: DraftForm; section: string; updated_at: string } | null>(`/drafts?kind=recommendation&ref_id=${rec.id}&client_id=${rec.client_id}`)
      .then((d) => { if (d?.payload) { setF({ ...formOf(rec), ...d.payload }); setSection(d.section); setRestored(when(d.updated_at)); } })
      .catch(() => undefined).finally(() => setReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready) return;
    if (first.current) { first.current = false; return; }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setSaveState("saving");
      api("/drafts", { method: "PUT", body: { ...target, section, payload: f } }).then(() => setSaveState("saved")).catch(() => setSaveState("failed"));
    }, 900);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [JSON.stringify(f), section, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => api<{ results: Listing[] }>(`/market/search?q=${encodeURIComponent(q)}&limit=15`)
      .then((r) => setFound(r.results)).catch(() => setFound([])), 250);
    return () => clearTimeout(t);
  }, [q]);

  const set = <K extends keyof DraftForm>(k: K, v: DraftForm[K], s: string) => { setF((x) => ({ ...x, [k]: v })); setSection(s); };
  const body = () => ({ summary: f.summary, rationale: f.rationale, risks: f.risks, assumptions: f.assumptions, client_note: f.client_note,
    // Shares and ETFs: a whole number of shares. Funds: a rupee amount.
    legs: f.legs.filter((l) => (l.unit === "shares" ? wholeShares(l.quantity) > 0 : parseRupees(l.amount) > 0))
      .map((l) => (l.unit === "shares"
        ? { instrument_id: l.instrument_id, side: l.side, quantity: wholeShares(l.quantity), reason: l.reason }
        : { instrument_id: l.instrument_id, side: l.side, amount: parseRupees(l.amount), reason: l.reason })) });

  const run = async (what: string, step: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try { await step(); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  };
  const persist = async () => { const r = await api<Recommendation>(`/recommendations/${rec.id}`, { method: "PATCH", body: body() }); return r; };

  return (
    <Screen edges={["bottom"]}>
      <Body muted>{rec.origin === "system" ? "Started from a system proposal. Drafts are private until you publish." : "Drafts are private until you publish."}</Body>
      <SaveNote state={saveState} />
      {!!restored && <Notice>{`Restored your unsaved changes from ${restored}.`}</Notice>}
      <Field label="Headline" value={f.summary} onChangeText={(v) => set("summary", v, "summary")} maxLength={300} />
      <Card title="Trades" icon="swap-horizontal-outline">
        {f.legs.map((l, i) => (
          <Boxed key={i}>
            <Body style={{ fontWeight: "600", marginBottom: 10 }}>{l.name}</Body>
            <Segmented value={l.side as "buy" | "sell"} onChange={(v) => set("legs", f.legs.map((x, j) => (j === i ? { ...x, side: v } : x)), "trades")}
              options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} />
            {l.unit === "shares" ? (
              <Field label="Number of shares" value={l.quantity} keyboardType="number-pad"
                hint={wholeShares(l.quantity) > 0 ? `${wholeShares(l.quantity)} × ₹${l.price.toFixed(2)} ≈ ₹${Math.round(wholeShares(l.quantity) * l.price).toLocaleString("en-IN")}`
                  : `Whole shares only · ₹${l.price.toFixed(2)} a share now`}
                onChangeText={(v) => set("legs", f.legs.map((x, j) => (j === i ? { ...x, quantity: v } : x)), "trades")} />
            ) : (
              <Field label="Amount in ₹" value={l.amount} keyboardType="decimal-pad"
                hint={l.amount ? `${rupeesReadback(parseRupees(l.amount))} · units allotted at the day's NAV` : "Mutual funds are bought for an amount"}
                onChangeText={(v) => set("legs", f.legs.map((x, j) => (j === i ? { ...x, amount: v } : x)), "trades")} />
            )}
            <Field label="Why" value={l.reason} onChangeText={(v) => set("legs", f.legs.map((x, j) => (j === i ? { ...x, reason: v } : x)), "trades")} />
            <Button label="Remove" variant="secondary" onPress={() => set("legs", f.legs.filter((_, j) => j !== i), "trades")} />
          </Boxed>
        ))}
        <Field label="Add an investment" value={q} onChangeText={setQ} placeholder="Any NSE stock or ETF, or a fund" autoCorrect={false} />
        {found.map((i) => (
          <Row key={i.instrument_id ?? i.symbol ?? i.name} title={i.name} sub={`${i.symbol ?? "Fund"}${i.price != null ? ` · ₹${i.price.toFixed(2)}` : ""}`}
            onPress={() => run("pick", async () => {
              // A stock not tracked yet is added first, with its live NSE price.
              const row = i.instrument_id ? i : await api<Listing>(`/market/listed/${encodeURIComponent(i.symbol ?? "")}`, { method: "POST" });
              const unit = SHARE_KINDS.includes(row.kind) ? "shares" : "rupees";
              set("legs", [...f.legs, { instrument_id: row.instrument_id!, name: row.name, side: "buy", amount: "", quantity: "", unit, price: row.price ?? 0, reason: "" }], "trades");
              setQ("");
            })} />
        ))}
      </Card>
      <Field label="Rationale (required)" value={f.rationale} onChangeText={(v) => set("rationale", v, "rationale")} multiline maxLength={4000} autoFocus={section === "rationale"} />
      <Field label="Material risks" value={f.risks} onChangeText={(v) => set("risks", v, "risks")} multiline maxLength={4000} autoFocus={section === "risks"} />
      <Field label="Assumptions" value={f.assumptions} onChangeText={(v) => set("assumptions", v, "assumptions")} multiline maxLength={4000} autoFocus={section === "assumptions"} />
      <Field label="Note in plain words (required)" value={f.client_note} multiline maxLength={4000} autoFocus={section === "note"}
        onChangeText={(v) => { set("client_note", v, "note"); setNoteDrafted(false); }}
        hint={noteDrafted ? "Drafted by the AI from the trades. Read it and correct anything before you publish: you are responsible for what the client reads."
          : "The client reads this first. Write it, or have it drafted and read it."} />
      <Button label={f.client_note.trim() ? "Draft the note again" : "Draft the note for me"} variant="secondary" icon="sparkles-outline"
        busy={busy === "note"} disabled={!f.legs.length}
        onPress={() => run("note", async () => {
          await persist();
          const r = await api<Recommendation>(`/recommendations/${rec.id}/note`, { method: "POST" });
          set("client_note", r.client_note, "note");
          setNoteDrafted(true);
        })} />
      {!!error && <ErrorNote message={error} />}
      <View style={{ gap: 8, marginTop: 8 }}>
        <Button label="Estimate impact" variant="secondary" icon="calculator-outline" busy={busy === "impact"} disabled={!f.legs.length}
          onPress={() => run("impact", async () => { await persist(); setImpact(await api<Impact>(`/recommendations/${rec.id}/impact`)); })} />
        <Button label="Publish to client" icon="send-outline" busy={busy === "publish"} disabled={!f.legs.length || f.rationale.trim().length < 20 || !f.client_note.trim()}
          onPress={() => run("publish", async () => { await persist(); onSaved(await api<Recommendation>(`/recommendations/${rec.id}/publish`, { method: "POST" })); })} />
        <Body muted small>Publishing notifies the client. It places no trade.</Body>
      </View>
      <ImpactView impact={impact} />
    </Screen>
  );
}

function PublishedView({ rec, onChange }: { rec: Recommendation; onChange: (r: Recommendation) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const revise = async () => {
    setBusy(true);
    setError("");
    try { onChange(await api<Recommendation>(`/recommendations/${rec.id}/revise`, { method: "POST" })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Screen edges={["bottom"]}>
      <View style={{ marginBottom: 10 }}><StateBadge status={rec.status} question={rec.client_response === "question"} /></View>
      <RecommendationView rec={rec} />
      {rec.status === "adviser_approved" && <Button label="Revise" variant="secondary" icon="refresh-outline" busy={busy} onPress={revise} style={{ marginTop: 12 }} />}
      {!!error && <ErrorNote message={error} />}
      <Thread rec={rec} onChange={onChange} canWrite={rec.status === "adviser_approved"} />
    </Screen>
  );
}

// --- Client: choosing an adviser, and my adviser -------------------------------------------------------

export interface MyAdvisor { active: Assignment | null; requests: Assignment[]; declined: Assignment[]; history: Assignment[]; ever_asked: boolean; will_see: string[] }
interface AdviserListing extends Adviser { my_request: { id: string; status: string } | null }

const clientsLabel = (n: number) => (n === 0 ? "no clients yet" : n === 1 ? "1 client" : `${n} clients`);

function useAct(reload: () => Promise<unknown>) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [fail, setFail] = useState("");
  const act = async (key: string, run: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setFail("");
    try {
      await run();
      setNote(done);
      await reload();
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  return { busy, note, fail, act };
}

/** The request the client is waiting on, with a way to take it back. */
function WaitingCard({ a, busy, onCancel }: { a: Assignment; busy: boolean; onCancel: () => void }) {
  return (
    <Card title={`Waiting for ${a.adviser.name} to reply`} icon="hourglass-outline" sub={`${a.adviser.firm} · asked ${when(a.requested_at)}`} tone="brand" style={{ marginBottom: 14 }}>
      {!!a.message && <Body>{`"${a.message}"`}</Body>}
      <Body muted small>We will let you know when they answer. To ask someone else, cancel this request first.</Body>
      <Button label="Cancel request" variant="secondary" icon="close-outline" busy={busy} onPress={onCancel} style={{ marginTop: 10 }} />
    </Card>
  );
}

/** Every adviser at the firm with how many clients each advises now. The client picks one and asks. */
function ChooseAdviser({ my, onSent }: { my: MyAdvisor; onSent: (note: string) => Promise<unknown> }) {
  const { c } = useTheme();
  const { data, error, reload } = useLoad(() => api<AdviserListing[]>("/advisers"));
  const [open, setOpen] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState("");
  const canAsk = !my.active && my.requests.length === 0;
  const send = async (a: AdviserListing) => {
    setBusy(true);
    setFail("");
    try {
      await api(`/advisers/${a.id}/request`, { body: { message } });
      setOpen("");
      setMessage("");
      await reload();
      await onSent(`Request sent to ${a.name}. You will hear back once they reply.`);
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Choose your adviser" icon="people-outline"
      sub={canAsk ? "Every adviser here is SEBI-registered with this firm. Ask one to take you on; they accept or decline." : "You can ask one adviser at a time."}>
      {!!error && <ErrorNote message={error} />}
      {!data ? (!error && <Loading />) : data.length === 0 ? <Empty icon="people-outline">No advisers are taking clients at the moment.</Empty> : data.map((a) => {
        const status = a.my_request?.status;
        return (
          <View key={a.id} style={{ paddingVertical: 12, borderTopWidth: a === data[0] ? 0 : 1, borderTopColor: c.line }}>
            <Row title={a.name} sub={`Advising ${clientsLabel(a.clients)} · ${a.experience_years != null ? `${a.experience_years} years' experience` : `on Advisly since ${when(a.on_advisly_since)}`}`}
              right={status === "active" ? <Badge tone="good" label="Your adviser" /> : status === "requested" ? <Badge tone="warning" label="Request sent" /> : undefined} />
            <Body muted small>{`${a.firm} · SEBI ${a.sebi_reg_no}`}</Body>
            {!status && open !== a.id && (
              <Button label="Ask to be my adviser" icon="paper-plane-outline" disabled={!canAsk} onPress={() => { setOpen(a.id); setFail(""); }} style={{ marginTop: 8 }} />
            )}
            {open === a.id && (
              <View style={{ marginTop: 10 }}>
                <Field label={`A note for ${a.name.split(" ")[0]} (optional)`} value={message} onChangeText={setMessage} multiline maxLength={600}
                  placeholder="What you would like help with" />
                <Body small>If they accept, they will see:</Body>
                {my.will_see.map((w) => <Body key={w} muted small>{`• ${w}`}</Body>)}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                  <Button label="Send request" icon="send-outline" busy={busy} onPress={() => send(a)} style={{ flex: 1 }} />
                  <Button label="Not now" variant="secondary" disabled={busy} onPress={() => setOpen("")} style={{ flex: 1 }} />
                </View>
                {!!fail && <ErrorNote message={fail} />}
              </View>
            )}
          </View>
        );
      })}
    </Card>
  );
}

function LatestDecline({ my }: { my: MyAdvisor }) {
  const last = my.declined[0];
  if (!last || my.active || my.requests.length) return null;
  return <Notice>{`${last.adviser.name} could not take you on${last.end_reason ? `: "${last.end_reason}"` : "."} Choose another adviser below.`}</Notice>;
}

export function MyAdviserScreen() {
  const { data, error, refreshing, reload } = useLoad(() => api<MyAdvisor>("/me/advisor"));
  const { busy, note, fail, act } = useAct(reload);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState("");
  if (!data) return <Screen>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  const waiting = data.requests[0];
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="You choose who advises you. Your records open to an adviser only once they accept.">My adviser</H1>
      {!!(note || (sent && data.requests.length)) && <Notice>{note || sent}</Notice>}
      {!!fail && <ErrorNote message={fail} />}
      {data.active && (
        <Card title={data.active.adviser.name} icon="person-circle-outline" sub={`${data.active.adviser.firm} · since ${when(data.active.responded_at)}`} style={{ marginBottom: 14 }}>
          {!!data.active.will_see?.length && <Body style={{ fontWeight: "600", marginBottom: 4 }}>What your adviser can see</Body>}
          {data.active.will_see?.map((w) => <Body key={w} muted small>{`• ${w}`}</Body>)}
          <Body muted small style={{ marginTop: 10, marginBottom: 4 }}>You can end the relationship at any time. Their access stops at once; advice they sent you stays in your Advice inbox.</Body>
          <Field label="To end this relationship, say why" value={reason} onChangeText={setReason} />
          <Button label="End relationship" variant="secondary" disabled={reason.trim().length < 3} busy={busy === "end"}
            onPress={() => act("end", () => api(`/assignments/${data.active!.id}/end`, { body: { reason } }), "Your adviser can no longer see your records. Their advice stays in Advice.")} />
        </Card>
      )}
      {waiting && <WaitingCard a={waiting} busy={busy === "cancel"}
        onCancel={() => act("cancel", () => api(`/assignments/${waiting.id}/cancel`, { method: "POST" }), `You cancelled your request to ${waiting.adviser.name}.`)} />}
      <LatestDecline my={data} />
      {!data.active && <ChooseAdviser my={data} onSent={async (n) => { setSent(n); await reload(); }} />}
      {data.history.length > 0 && (
        <Card title="Past advisers" icon="time-outline" style={{ marginTop: 14 }}>
          {data.history.map((a) => <Row key={a.id} title={a.adviser.name} sub={`Ended ${when(a.ended_at)}${a.end_reason ? ` · ${a.end_reason}` : ""}`} />)}
        </Card>
      )}
    </Screen>
  );
}

/**
 * Clients choose their adviser after set-up. This shows on the set-up screen only when the agreement is waiting for an
 * adviser to set the fee, because without one nobody can draft it.
 */
export function AdviserDuringSetup() {
  const { data, reload } = useLoad(() => api<MyAdvisor>("/me/advisor"));
  const { busy, note, fail, act } = useAct(reload);
  const [sent, setSent] = useState("");
  if (!data) return null;
  const waiting = data.requests[0];
  return (
    <View style={{ marginBottom: 14 }}>
      {!!(note || (sent && data.requests.length)) && <Notice>{note || sent}</Notice>}
      {!!fail && <ErrorNote message={fail} />}
      {data.active ? (
        <Card title={`Your adviser: ${data.active.adviser.name}`} icon="person-circle-outline" sub={data.active.adviser.firm}>
          <Body muted small>They will set your fee and draft your agreement.</Body>
        </Card>
      ) : waiting ? (
        <WaitingCard a={waiting} busy={busy === "cancel"}
          onCancel={() => act("cancel", () => api(`/assignments/${waiting.id}/cancel`, { method: "POST" }), `You cancelled your request to ${waiting.adviser.name}.`)} />
      ) : (
        <>
          <Notice>Your agreement needs an adviser to set your fee. Choose your adviser now so they can draft it.</Notice>
          <LatestDecline my={data} />
          <ChooseAdviser my={data} onSent={async (n) => { setSent(n); await reload(); }} />
        </>
      )}
    </View>
  );
}

/** Set when a client goes on to the dashboard because no adviser was taking clients, so Home does not send them back. */
export const adviserStep = { passed: false };

/**
 * The step between a finished set-up and the dashboard: the client asks one of the firm's advisers to take them on.
 * The dashboard opens once they have asked (the adviser may reply later), or straight away if nobody is taking clients.
 */
export function ChooseAdviserStepScreen() {
  const navigation = useNavigation<ClientNav>();
  const { session, refreshUser } = useSession();
  const { data, error, refreshing, reload } = useLoad(() => api<MyAdvisor>("/me/advisor"));
  const advisers = useLoad(() => api<AdviserListing[]>("/advisers"));
  const { busy, note, fail, act } = useAct(reload);
  const [sent, setSent] = useState("");
  const [opening, setOpening] = useState(false);
  if (!data) return <Screen>{error ? <><ErrorNote message={error} /><Button label="Try again" onPress={reload} /></> : <Loading />}</Screen>;
  const waiting = data.requests[0];
  const chosen = !!data.active || !!waiting;
  const noneTaking = advisers.data?.length === 0;
  const toDashboard = async () => {
    if (!chosen) adviserStep.passed = true;
    if (session?.user.client_status === "onboarding") {
      // The rest of the app opens once the server confirms the account is active.
      setOpening(true);
      await refreshUser().finally(() => setOpening(false));
    } else navigation.navigate("ClientTabs");
  };
  return (
    <Screen edges={["bottom"]} onRefresh={() => { void reload(); void advisers.reload(); }} refreshing={refreshing}>
      <H1 sub="Your account is set up. One last step before your dashboard: ask an adviser to take you on. Your records open to them only once they accept.">
        Choose your adviser
      </H1>
      {!!(note || (sent && data.requests.length)) && <Notice>{note || sent}</Notice>}
      {!!fail && <ErrorNote message={fail} />}
      {data.active ? (
        <Card title={`Your adviser: ${data.active.adviser.name}`} icon="person-circle-outline" sub={data.active.adviser.firm} style={{ marginBottom: 14 }}>
          <Body muted small>You can see and manage this under Adviser.</Body>
        </Card>
      ) : waiting ? (
        <WaitingCard a={waiting} busy={busy === "cancel"}
          onCancel={() => act("cancel", () => api(`/assignments/${waiting.id}/cancel`, { method: "POST" }), `You cancelled your request to ${waiting.adviser.name}.`)} />
      ) : (
        <>
          <LatestDecline my={data} />
          <ChooseAdviser my={data} onSent={async (n) => { setSent(n); await reload(); }} />
        </>
      )}
      {(chosen || noneTaking) && (
        <View style={{ marginTop: 14 }}>
          <Body muted small style={{ marginBottom: 8 }}>
            {data.active ? "Your adviser can now send you recommendations."
              : chosen ? "You don't need to wait for their reply."
              : "You can choose an adviser later under Adviser."}
          </Body>
          <Button label="Go to my dashboard" icon="arrow-forward" busy={opening} onPress={toDashboard} />
        </View>
      )}
    </Screen>
  );
}

// --- Client: advice inbox and one recommendation --------------------------------------------------------

export function AdviceInbox() {
  const navigation = useNavigation<ClientNav>();
  const { data, error, refreshing, reload } = useLoad(() => api<Recommendation[]>("/me/advice"));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="Nothing happens unless you approve.">Advice</H1>
      {error ? <ErrorNote message={error} /> : !data ? <Loading /> : data.length === 0 ? <Empty icon="mail-outline">No advice yet.</Empty> : (
        <Card>
          {data.map((r) => (
            <Row key={r.id} title={r.summary} sub={when(r.published_at ?? r.created_at)} right={<StateBadge status={r.status} />}
              onPress={() => navigation.navigate("Advice", { id: r.id })} />
          ))}
        </Card>
      )}
    </Screen>
  );
}

export function AdviceScreen({ route }: NativeStackScreenProps<ClientStack, "Advice">) {
  const { data, error, setData, reload } = useLoad(() => api<Recommendation>(`/recommendations/${route.params.id}`), [route.params.id]);
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const [note, setNote] = useState("");
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [reason, setReason] = useState("");
  const { session } = useSession();
  if (!data) return <Screen edges={["bottom"]}>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;

  const approve = async () => {
    setBusy("approve");
    setFail("");
    try {
      // The existing confirmation path: the gatekeeper runs every check again before anything trades.
      const r = await api(`/proposals/${data.id}/confirm`, { method: "POST" });
      if (r.status === "blocked") setBlocked(r.proposal.gate_result.checks.filter((c: { passed: boolean }) => !c.passed).map((c: { detail: string }) => c.detail));
      else if (r.status === "executed") setNote("Approved and carried out.");
      else setFail("We could not reach the execution venue. Nothing was traded.");
      await reload();
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const decline = async () => {
    setBusy("decline");
    setFail("");
    try {
      await api(`/proposals/${data.id}/reject`, { body: { reason: reason.trim() || "Declined by the client" } });
      setNote("Declined. Your adviser has been told.");
      await reload();
    } catch (e) {
      setFail((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Screen edges={["bottom"]}>
      <H1 sub={data.published_by ? `From ${data.published_by}` : undefined}>{data.summary}</H1>
      <View style={{ marginBottom: 10 }}><StateBadge status={data.status} /></View>
      {!!note && <Notice>{note}</Notice>}
      {data.status === "being_revised" && <Notice tone="warning">Your adviser is revising this. You will be told when it is ready.</Notice>}
      <RecommendationView rec={data} />
      {blocked && <Card title="Nothing was traded" icon="shield-outline" tone="critical" style={{ marginTop: 14 }}>{blocked.map((b) => <Body key={b}>{`• ${b}`}</Body>)}</Card>}
      {data.can_respond && session?.user.client_id === data.client_id && (
        <Card title="Your decision" icon="checkmark-circle-outline" style={{ marginTop: 14 }}>
          <Button label="Approve" busy={busy === "approve"} disabled={!!busy} onPress={approve} />
          <Field label="Reason, if you decline (optional)" value={reason} onChangeText={setReason} />
          <Button label="Decline" variant="secondary" busy={busy === "decline"} disabled={!!busy} onPress={decline} />
          <Body muted small>Approving asks the platform to carry out these trades after its compliance checks pass. Execution is optional. Investments carry market risk.</Body>
        </Card>
      )}
      {!!fail && <ErrorNote message={fail} />}
      <Thread rec={data} onChange={(r) => setData(r)} canWrite={data.status === "adviser_approved"} />
    </Screen>
  );
}


// --- Small layout pieces ---------------------------------------------------------------------------------

/** One trade in the editor, boxed so each trade reads as its own unit. */
function Boxed({ children }: { children: React.ReactNode }) {
  const { c } = useTheme();
  return <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 6, padding: 12, marginBottom: 12, backgroundColor: c.surface2 }}>{children}</View>;
}

function SaveNote({ state }: { state: "idle" | "saving" | "saved" | "failed" }) {
  const { c } = useTheme();
  return (
    <Text accessibilityLiveRegion="polite" style={{ marginTop: 8, marginBottom: 14, fontSize: 12, color: state === "failed" ? c.critical : c.ink3 }}>
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "failed" ? "Save failed. Keep editing to try again." : "Changes save automatically"}
    </Text>
  );
}
