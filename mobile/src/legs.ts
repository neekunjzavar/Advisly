// How a basket line reads. Shares and ETFs are ordered in whole shares (quantity x price); funds by a rupee amount.

export interface TradeLeg {
  side: string;
  amount: number;
  quantity?: number;
  unit?: "shares" | "rupees";
  kind?: string;
  price?: number;
}

export const SHARE_KINDS = ["equity", "gold", "bond"];

export function isShareLeg(l: Pick<TradeLeg, "unit" | "kind">) {
  return l.unit ? l.unit === "shares" : SHARE_KINDS.includes(l.kind ?? "");
}

const money = (v: number, decimals = 0) =>
  `₹${v.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

/** "46 shares at ₹1,084.50 ≈ ₹49,887", "₹50,000", or "375.300 units ≈ ₹50,000". */
export function orderText(l: TradeLeg) {
  if (isShareLeg(l)) {
    const n = Math.round(l.quantity ?? 0);
    const price = l.price ?? (n ? l.amount / n : 0);
    return `${n.toLocaleString("en-IN")} share${n === 1 ? "" : "s"} at ${money(price, 2)} ≈ ${money(l.amount)}`;
  }
  if (l.side === "buy" || !l.quantity) return money(l.amount);
  return `${l.quantity.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units ≈ ${money(l.amount)}`;
}

export const wholeShares = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);
