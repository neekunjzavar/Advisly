// Shapes of the API responses the app reads.
import type { DriftRow } from "./ui";

export interface Leg {
  leg_id: string; name: string; side: string; amount: number; reason: string;
  quantity?: number; unit?: "shares" | "rupees"; kind?: string; price?: number; symbol?: string | null;
}
export interface GateCheck { code: string; label: string; passed: boolean; detail: string }
export interface Proposal {
  id: string; client_id: string; client_name: string; kind: string; status: string; summary: string; client_note: string;
  legs: Leg[]; created_at: string; gate_result: { checks?: GateCheck[] } | null;
  analysis: { estimated_tax?: number; estimated_saving?: number; tax_before?: number; tax_after?: number; drift?: { rows: DriftRow[] } } | null;
}

export interface ClientDetail {
  client: { id: string; name: string; email: string; category: string; status: string; pan_masked: string; family: string; demo?: boolean; gender?: string | null; address?: string | null };
  segregation_issue: string | null;
  valuation: {
    total_value: number; cash: number; cost_basis: number; by_class: Record<string, number>;
    positions: { instrument_id: string; name: string; asset_class: string; plan: string | null; value: number; gain: number; weight: number }[];
  };
  drift: { rows: DriftRow[]; breached: boolean } | null;
  risk_profile: {
    id: string; category: string; rationale: string; signed_at: string | null; review_due: string | null; capacity_score: number; appetite_score: number;
    bands: Record<string, { target: number; low: number; high: number }>; answers: { question: string; answer: string }[];
  } | null;
  kyc: { id: string; status: string; checks: Record<string, { pass: boolean | null; detail: string }>; extraction: Record<string, string>; ckyc: string } | null;
  agreement: { id: string; status: string; body: string; esign_ref: string; fee_mode: string; fee_value: number } | null;
  onboarding: { status: string; current_step: string; steps: { key: string; label: string; status: string }[]; blocked_reason: string | null } | null;
  proposals: Proposal[];
  invoices: { id: string; number: string; period: string; fee: number; gst: number; status: string }[];
}
