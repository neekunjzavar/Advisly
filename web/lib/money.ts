/** Reading amounts people type, and showing them back so a slip is easy to spot. */

/** Rupees typed with or without commas. Returns the number, or NaN when it is not an amount. */
export function parseRupees(value: string): number {
  const text = value.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return NaN;
  return Number(text);
}

/** "150000" as "₹1,50,000 (1.5 lakh)", so a missing or extra zero is easy to spot. */
export function rupeesReadback(n: number): string {
  if (!Number.isFinite(n)) return "";
  const plain = "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  if (n >= 1e7) return `${plain} (${+(n / 1e7).toFixed(2)} crore)`;
  if (n >= 1e5) return `${plain} (${+(n / 1e5).toFixed(2)} lakh)`;
  return plain;
}

/** The hint under an amount box: how it reads once typed, otherwise the guidance. */
export function amountHint(value: string, otherwise: string): string {
  const n = parseRupees(value);
  return value && !Number.isNaN(n) ? `Reads as ${rupeesReadback(n)}` : otherwise;
}

/** "2025-06-15" as "15 June 2025". */
export function readableDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${d} ${months[m - 1]} ${y}`;
}
