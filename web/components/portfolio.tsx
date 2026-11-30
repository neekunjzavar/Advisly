"use client";
import { Banknote, FileCheck2, Gauge, Layers, PieChart, Receipt, TrendingUp, UserCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { AllocationBar, DriftBands, type DriftRow } from "./charts";
import { Badge, Card, Empty, ErrorNote, Stat, StatusBadge, Table, Td } from "./ui";
import { count, day, pct, rupees, rupeesShort, title } from "@/lib/utils";

export interface Leg {
  leg_id: string;
  code: string;
  name: string;
  side: "buy" | "sell";
  /** Rupee value at the price when drafted. For share orders it is shares x price; the fill price decides the final figure. */
  amount: number;
  /** Shares for stocks and ETFs (always whole), units for funds. */
  quantity: number;
  /** "shares": the order is a number of shares. "rupees": the order is an amount (mutual funds). */
  unit?: "shares" | "rupees";
  kind?: string;
  symbol?: string | null;
  price?: number;
  reason: string;
  plan: string | null;
}

const SHARE_KINDS = ["equity", "gold", "bond"];

/** True when the leg is a number of whole shares, as on the exchange. */
export function isShareLeg(l: Pick<Leg, "unit" | "kind">) {
  return l.unit ? l.unit === "shares" : SHARE_KINDS.includes(l.kind ?? "");
}

/** What is actually ordered: "46 shares at ₹1,084.50", "₹50,000", or "375.300 units". */
export function orderText(l: Leg) {
  if (isShareLeg(l)) {
    const n = Math.round(l.quantity);
    const price = l.price ?? (n ? l.amount / n : 0);
    return `${n.toLocaleString("en-IN")} share${n === 1 ? "" : "s"} at ₹${price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return l.side === "buy" ? rupees(l.amount) : `${l.quantity.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units`;
}

export interface GateCheck {
  code: string;
  label: string;
  passed: boolean;
  detail: string;
  citation: string;
}

export interface Proposal {
  id: string;
  client_id: string;
  client_name: string;
  kind: string;
  status: string;
  summary: string;
  client_note: string;
  legs: Leg[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  analysis: any;
  gate_result: { passed?: boolean; checks?: GateCheck[] };
  created_at: string;
}

export interface Invoice {
  id: string;
  number: string;
  client_name: string;
  period: string;
  requested_fee: number;
  fee: number;
  gst: number;
  total: number;
  capped: boolean;
  status: string;
  notes: string;
}

export interface OnboardingStep {
  key: string;
  label: string;
  status: string;
  note: string;
}

export interface ClientDetail {
  client: { id: string; name: string; email: string; category: string; status: string; pan_masked: string; family: string; tax_slab_pct: number; demo?: boolean; gender?: string; address?: string };
  segregation_issue: string | null;
  valuation: {
    total_value: number;
    cash: number;
    cost_basis: number;
    by_class: Record<string, number>;
    positions: { instrument_id: string; code: string; name: string; asset_class: string; plan: string | null; value: number; cost: number; gain: number; weight: number; research_score: number }[];
  };
  drift: { rows: DriftRow[]; breached: boolean } | null;
  risk_profile: { id: string; category: string; capacity_score: number; appetite_score: number; rationale: string; signed_at: string | null; review_due: string | null; bands: Record<string, { target: number; low: number; high: number }>; answers: { question: string; answer: string }[] } | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  kyc: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agreement: any;
  onboarding: { status: string; current_step: string; steps: OnboardingStep[]; blocked_reason: string | null } | null;
  proposals: Proposal[];
  invoices: Invoice[];
}

export function LegsTable({ legs }: { legs: Leg[] }) {
  return (
    <Table head={["Action", "Instrument", "Order", "Value", "Why"]} align={["left", "left", "right", "right", "left"]}>
      {legs.map((l) => (
        <tr key={l.leg_id}>
          <Td><Badge tone={l.side === "sell" ? "neutral" : "info"}>{title(l.side)}</Badge></Td>
          <Td className="font-medium">{l.name}{l.symbol && <span className="ml-1.5 text-xs font-normal text-ink-3">{l.symbol}</span>}</Td>
          <Td right className="whitespace-nowrap">{orderText(l)}</Td>
          <Td right className="whitespace-nowrap text-ink-2">{isShareLeg(l) || l.side === "sell" ? `≈ ${rupees(l.amount)}` : rupees(l.amount)}</Td>
          <Td className="text-ink-2">{l.reason}</Td>
        </tr>
      ))}
    </Table>
  );
}

export function ClientPortfolio({ detail, staff }: { detail: ClientDetail; staff?: boolean }) {
  const { valuation: v, drift, risk_profile: rp } = detail;
  const gain = v.total_value - v.cash - v.cost_basis;
  // Value, gain and cash are itemised (and cash is set) on the holdings page.
  const holdings = staff ? `/clients/holdings/?id=${detail.client.id}` : "/portal/investments/";
  return (
    <div className="space-y-4">
      {detail.segregation_issue && <ErrorNote message={`Segregation hold: ${detail.segregation_issue}`} />}
      {v.total_value > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={Wallet} label="Portfolio value" value={rupeesShort(v.total_value)} href={holdings} />
          <Stat icon={TrendingUp} label="Unrealised gain" value={rupeesShort(gain)} hint={v.cost_basis ? `${pct((gain / v.cost_basis) * 100)} on cost` : undefined} href={holdings} />
          <Stat icon={Banknote} label="Cash" value={rupeesShort(v.cash)} href={holdings} />
          <Stat icon={Gauge} label="Risk category" value={<span className="text-xl">{rp?.category ?? "Not set"}</span>} hint={rp?.review_due ? `Review by ${day(rp.review_due)}` : undefined} />
        </div>
      )}

      {v.total_value > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Allocation" icon={PieChart}><AllocationBar byClass={v.by_class} total={v.total_value} /></Card>
          {drift && (
            <Card title="Position against agreed bands" icon={Gauge} action={drift.breached ? <Badge tone="serious">Outside band</Badge> : <Badge tone="good">Within bands</Badge>}>
              <DriftBands rows={drift.rows} />
            </Card>
          )}
        </div>
      )}

      {detail.proposals.length > 0 && (
        <Card title="Proposals" icon={FileCheck2} href={staff ? undefined : "/portal/advice/"}>
          <ul className="divide-y divide-line">
            {detail.proposals.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <Link prefetch={false} className="text-sm font-medium hover:underline" href={staff ? `/proposals/view/?id=${p.id}` : `/portal/advice/?id=${p.id}`}>{p.summary}</Link>
                  <p className="text-xs text-ink-3">{title(p.kind)}</p>
                </div>
                <StatusBadge status={p.status} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {v.positions.length > 0 && (
        <Card title="Holdings" icon={Layers} description={`${count(v.positions.length, "position")} · cash ${rupees(v.cash)}`} href={`${holdings}#holdings`}
          action={<Link prefetch={false} href={holdings} className="text-[13px] font-medium text-brand hover:underline">Manage</Link>}>
          <Table head={["Instrument", "Class", "Value", "Weight", "Gain"]} align={["left", "left", "right", "right", "right"]}>
            {v.positions.map((p) => (
              <tr key={p.instrument_id}>
                <Td>
                  <span className="font-medium">{p.name}</span>
                  {p.plan === "regular" && <Badge tone="serious" className="ml-2">Regular plan</Badge>}
                </Td>
                <Td className="text-ink-2">{title(p.asset_class)}</Td>
                <Td right>{rupees(p.value)}</Td>
                <Td right>{pct(p.weight)}</Td>
                <Td right className={p.gain < 0 ? "text-critical" : "text-good"}>{rupees(p.gain)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {rp && (
        <Card title="Risk profile" icon={UserCheck} action={rp.signed_at ? <StatusBadge status="signed" /> : <Badge tone="warning">Unsigned</Badge>}>
          <p className="text-sm text-ink-2">{rp.rationale}</p>
          <dl className="mt-3 flex gap-8 text-sm">
            <div><dt className="text-ink-3">Capacity</dt><dd className="tabular font-medium">{rp.capacity_score}/100</dd></div>
            <div><dt className="text-ink-3">Appetite</dt><dd className="tabular font-medium">{rp.appetite_score}/100</dd></div>
          </dl>
        </Card>
      )}

      {detail.invoices.length > 0 && (
        <Card title="Invoices" icon={Receipt}>
          <Table head={["Number", "Period", "Fee", "GST", "Status"]} align={["left", "left", "right", "right", "left"]}>
            {detail.invoices.map((i) => (
              <tr key={i.id}>
                <Td className="mono text-xs">{i.number}</Td>
                <Td className="text-ink-2">{i.period}</Td>
                <Td right>{rupees(i.fee)}</Td>
                <Td right>{rupees(i.gst)}</Td>
                <Td><StatusBadge status={i.status} /></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {v.total_value === 0 && detail.client.status !== "onboarding" && <Empty>No holdings yet.</Empty>}
    </div>
  );
}
