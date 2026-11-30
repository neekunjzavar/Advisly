"use client";
import { CircleCheck, CircleX, FilePlus2, ShieldCheck, Target, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageState, RecommendationBadge, type Assignment, type Recommendation } from "@/components/advisory";
import { AllocationBar, DriftBands, type DriftRow } from "@/components/charts";
import { Badge, Button, Card, Empty, ErrorNote, KeyValues, PageHeader, Table, Td } from "@/components/ui";
import { api, useApi, useQueryParam } from "@/lib/api";
import { clientCategory, cn, dateTime, day, pct, rupees, title } from "@/lib/utils";

interface Workspace {
  client: { id: string; name: string; category: string; status: string; stage: string; family: string; tax_slab_pct: number };
  assignment: Assignment;
  onboarding: { status: string; current_step: string; steps: { key: string; label: string; status: string; note: string }[]; blocked_reason: string | null } | null;
  kyc: { status: string; verified_at: string | null; checks_passed: number; checks_total: number; open: string[] } | null;
  risk_profile: { category: string; capacity_score: number; appetite_score: number; signed_at: string | null; review_due: string | null; rationale: string } | null;
  risk_profile_signed: boolean;
  agreement: { status: string; fee_mode: string; fee_value: number; signed_at: string | null } | null;
  finances: { set: boolean; monthly_income: number; monthly_expenses: number; monthly_emi: number; emergency_fund: number; surplus: number; savings_rate_pct: number; emergency_months: number; goals: { name: string; target_amount: number; target_year: number; years_left: number; monthly_needed_without_growth: number }[] };
  holdings: { cash: number; lots: { id: string; name: string; asset_class: string; quantity: number; invested: number; value: number; gain: number; acquired_on: string }[] };
  valuation: { total_value: number; cash: number; by_class: Record<string, number>; weights: Record<string, number> };
  drift: { rows: DriftRow[]; breached: boolean } | null;
  prerequisites: { key: string; label: string; met: boolean; how: string }[];
  attention: string[];
  alerts: { id: string; severity: string; message: string }[];
  recommendations: Recommendation[];
}

type Tab = "overview" | "portfolio" | "plan" | "advice";
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" }, { key: "portfolio", label: "Holdings" }, { key: "plan", label: "Money plan" }, { key: "advice", label: "Recommendations" },
];

export default function ClientWorkspace() {
  const id = useQueryParam("id");
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, error: loadError, status, loading } = useApi<Workspace>(id ? `/advisor/clients/${id}/workspace` : null, { live: true });

  // The tab is part of the address, so a refresh reopens the same part of the record.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.some((x) => x.key === t)) setTab(t);
  }, []);
  const choose = (t: Tab) => {
    setTab(t);
    const q = new URLSearchParams(window.location.search);
    q.set("tab", t);
    window.history.replaceState(null, "", `?${q.toString()}`);
  };

  const startRecommendation = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api<Recommendation>(`/advisor/clients/${id}/recommendations`, { body: { summary: "", legs: [] } });
      window.location.href = `/advisor/recommendation/?id=${r.id}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <PageState loading={loading || !data} error={loadError} status={status}>
      {data && (
        <>
          <PageHeader back={{ href: "/advisor/clients/", label: "My clients" }} title={data.client.name}
            subtitle={`${clientCategory(data.client.category)} · ${data.client.stage} · your client since ${day(data.assignment.responded_at)}`}
            action={<Button icon={FilePlus2} onClick={startRecommendation} busy={busy}>New recommendation</Button>} />
          {error && <div className="mb-4"><ErrorNote message={error} /></div>}
          <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b border-line text-sm">
            {TABS.map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => choose(t.key)}
                className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 font-medium", tab === t.key ? "border-brand text-brand" : "border-transparent text-ink-3 hover:text-ink")}>
                {t.label}
              </button>
            ))}
          </div>
          {tab === "overview" && <Overview w={data} />}
          {tab === "portfolio" && <Portfolio w={data} />}
          {tab === "plan" && <Plan w={data} />}
          {tab === "advice" && <Advice w={data} />}
        </>
      )}
    </PageState>
  );
}

function Overview({ w }: { w: Workspace }) {
  const missing = w.prerequisites.filter((p) => !p.met);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Before advice can be acted on" icon={ShieldCheck} description={missing.length ? `${missing.length} still to do. The gatekeeper checks these again at the moment of any trade.` : "Everything is in place."}>
        <ul className="space-y-2.5 pb-2">
          {w.prerequisites.map((p) => (
            <li key={p.key} className="flex gap-2 text-sm">
              {p.met ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-[var(--good)]" aria-label="Done" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-[var(--critical-ink)]" aria-label="Missing" />}
              <div>
                <p className={cn(!p.met && "font-medium")}>{p.label}</p>
                {p.how && <p className="text-ink-3">{p.how}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Onboarding">
        {w.onboarding ? (
          <ol className="space-y-1.5 pb-2 text-sm">
            {w.onboarding.steps.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-2">
                <span>{s.label}</span>
                <Badge tone={s.status === "completed" ? "good" : s.status === "failed" ? "critical" : s.key === w.onboarding!.current_step ? "warning" : "neutral"}>{title(s.status)}</Badge>
              </li>
            ))}
            {w.onboarding.blocked_reason && <li className="text-[var(--critical-ink)]">{w.onboarding.blocked_reason}</li>}
          </ol>
        ) : <Empty>The client has not started onboarding.</Empty>}
      </Card>
      <Card title="Identity verification" description="A summary only. Identity documents stay with compliance.">
        {w.kyc ? (
          <KeyValues items={[
            ["Status", <Badge key="s" tone={w.kyc.status === "verified" ? "good" : w.kyc.status === "review" ? "serious" : "warning"}>{title(w.kyc.status)}</Badge>],
            ["Checks passed", `${w.kyc.checks_passed} of ${w.kyc.checks_total}`],
            ["Verified", w.kyc.verified_at ? day(w.kyc.verified_at) : "Not yet"],
            ...(w.kyc.open.length ? [["Open", w.kyc.open.join("; ")] as [string, string]] : []),
          ]} />
        ) : <Empty>No identity verification yet.</Empty>}
      </Card>
      <Card title="Risk profile and agreement">
        <KeyValues items={[
          ["Risk profile", w.risk_profile ? `${title(w.risk_profile.category)}${w.risk_profile_signed ? ", signed" : ", not signed yet"}` : "Not answered"],
          ["Scores", w.risk_profile ? `Capacity ${w.risk_profile.capacity_score}, appetite ${w.risk_profile.appetite_score}` : "—"],
          ["Review due", w.risk_profile?.review_due ? day(w.risk_profile.review_due) : "—"],
          ["Agreement", w.agreement ? `${title(w.agreement.status)}${w.agreement.signed_at ? ` on ${day(w.agreement.signed_at)}` : ""}` : "Not drafted"],
          ["Fee", w.agreement ? (w.agreement.fee_mode === "flat" ? `${rupees(w.agreement.fee_value)} a year` : `${w.agreement.fee_value}% of assets a year`) : "—"],
        ]} />
      </Card>
      {w.alerts.length > 0 && (
        <Card title="Compliance alerts" className="lg:col-span-2">
          <ul className="space-y-1.5 pb-2 text-sm">{w.alerts.map((a) => <li key={a.id}><Badge tone={a.severity === "high" ? "critical" : "warning"}>{title(a.severity)}</Badge> {a.message}</li>)}</ul>
        </Card>
      )}
    </div>
  );
}

function Portfolio({ w }: { w: Workspace }) {
  return (
    <div className="space-y-6">
      <Card title="Allocation" icon={Wallet} description={`${rupees(w.valuation.total_value)} including ${rupees(w.valuation.cash)} cash`}>
        {w.valuation.total_value ? <AllocationBar byClass={w.valuation.by_class} total={w.valuation.total_value} /> : <Empty>No holdings or cash on file yet.</Empty>}
      </Card>
      {w.drift && <Card title={w.drift.breached ? "Drift: outside the agreed bands" : "Drift: within the agreed bands"}><DriftBands rows={w.drift.rows} /></Card>}
      <Card title="Holdings" flush>
        {w.holdings.lots.length === 0 ? <Empty>The client has not added any investments.</Empty> : (
          <Table head={["Investment", "Class", "Bought", "Invested", "Value", "Gain"]} align={["left", "left", "left", "right", "right", "right"]} minWidth={720}>
            {w.holdings.lots.map((l) => (
              <tr key={l.id}>
                <Td className="font-medium">{l.name}</Td>
                <Td>{title(l.asset_class)}</Td>
                <Td className="whitespace-nowrap text-ink-2">{day(l.acquired_on)}</Td>
                <Td right>{rupees(l.invested)}</Td>
                <Td right>{rupees(l.value)}</Td>
                <Td right className={l.gain < 0 ? "text-[var(--critical-ink)]" : ""}>{rupees(l.gain)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

function Plan({ w }: { w: Workspace }) {
  const f = w.finances;
  if (!f.set) return <Card><Empty icon={Target}>The client has not filled in their money plan.</Empty></Card>;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Each month">
        <KeyValues items={[
          ["Income", rupees(f.monthly_income)], ["Spending", rupees(f.monthly_expenses)], ["Loan repayments", rupees(f.monthly_emi)],
          ["Left to invest", rupees(f.surplus)], ["Savings rate", pct(f.savings_rate_pct)],
          ["Emergency fund", `${rupees(f.emergency_fund)} (${f.emergency_months} months)`],
        ]} />
      </Card>
      <Card title="Goals" icon={Target}>
        {f.goals.length === 0 ? <Empty>No goals yet.</Empty> : (
          <ul className="space-y-2 pb-2 text-sm">
            {f.goals.map((g) => (
              <li key={g.name}>
                <p className="font-medium">{g.name}: {rupees(g.target_amount)} by {g.target_year}</p>
                <p className="text-ink-3">{rupees(g.monthly_needed_without_growth)} a month by saving alone, over {g.years_left} years</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Advice({ w }: { w: Workspace }) {
  return (
    <Card flush>
      {w.recommendations.length === 0 ? <Empty>No recommendations yet.</Empty> : (
        <Table head={["Recommendation", "From", "Status", "Published"]} minWidth={640}>
          {w.recommendations.map((r) => (
            <tr key={r.id}>
              <Td><Link prefetch={false} href={`/advisor/recommendation/?id=${r.id}`} className="font-medium hover:underline">{r.summary}</Link></Td>
              <Td className="text-ink-2">{r.origin === "system" ? "System proposal" : "You"}</Td>
              <Td><RecommendationBadge rec={r} /></Td>
              <Td className="text-ink-2">{r.published_at ? dateTime(r.published_at) : "Not published"}{r.version > 1 ? ` · v${r.version}` : ""}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}
