// Checks that mirror the server's, so mistakes show as people type. Kept in step with
// web/components/auth.tsx (passwords) and web/lib/identity.ts (PAN, Aadhaar, name, date of birth).

export const PASSWORD_RULES = [
  { key: "length", label: "8 to 128 characters", test: (p: string) => p.length >= 8 && p.length <= 128 },
  { key: "upper", label: "An uppercase letter (A-Z)", test: (p: string) => /[A-Z]/.test(p) },
  { key: "lower", label: "A lowercase letter (a-z)", test: (p: string) => /[a-z]/.test(p) },
  { key: "digit", label: "A number (0-9)", test: (p: string) => /[0-9]/.test(p) },
  { key: "symbol", label: "A symbol, such as ! @ # $ % & *", test: (p: string) => /[^A-Za-z0-9\s]/.test(p) },
] as const;

export function passwordProblem(password: string, email = ""): string {
  if (!password) return "Enter a password.";
  if (password !== password.trim()) return "Do not start or end the password with a space.";
  const unmet = PASSWORD_RULES.filter((r) => !r.test(password));
  if (unmet.length) return "Password needs: " + unmet.map((r) => r.label[0].toLowerCase() + r.label.slice(1)).join("; ") + ".";
  const local = email.split("@")[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) return "Do not include your email address in the password.";
  return "";
}

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function emailProblem(email: string): string {
  return EMAIL.test(email.trim()) ? "" : "Enter a valid email address, like name@example.com.";
}

export function mobileProblem(mobile: string): string {
  return /^[6-9]\d{9}$/.test(mobile) ? "" : "Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.";
}

// Verhoeff tables, as used for the Aadhaar check digit (UIDAI, "A UID Numbering Scheme", 2010).
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(digits: string): boolean {
  let c = 0;
  [...digits].reverse().forEach((d, i) => { c = D[c][P[i % 8][Number(d)]]; });
  return c === 0;
}

export function aadhaarProblem(value: string): string {
  const d = value.replace(/\D/g, "");
  if (!d) return "Enter your 12-digit Aadhaar number.";
  if (d.length < 12) return `An Aadhaar number has 12 digits; you have entered ${d.length}.`;
  if (/^[01]/.test(d)) return "Aadhaar numbers never start with 0 or 1.";
  if (!verhoeffValid(d)) return "The last digit does not match the rest, so this is not a valid Aadhaar number. Check for a typo.";
  return "";
}

const HOLDER: Record<string, string> = { individual: "P", accredited: "P", huf: "H" };

export function panProblem(value: string, category = "individual"): string {
  const pan = value.toUpperCase();
  if (!pan) return "Enter your PAN.";
  if (pan.length !== 10) return `A PAN has 10 characters; you have entered ${pan.length}.`;
  if (!/^[A-Z]{5}/.test(pan)) return "The first five characters of a PAN are letters.";
  if (!/^[A-Z]{5}[0-9]{4}/.test(pan)) return "Characters 6 to 9 of a PAN are numbers.";
  if (!/[A-Z]$/.test(pan)) return "The last character of a PAN is a letter.";
  const holder = HOLDER[category];
  if (holder && pan[3] !== holder) return holder === "P" ? "The 4th letter of a personal PAN is P." : "The 4th letter of a HUF's PAN is H.";
  return "";
}

export function nameProblem(value: string): string {
  const name = value.trim();
  if (name.length < 2) return "Enter your name exactly as printed on your PAN card.";
  if (!/^[A-Za-z][A-Za-z .']*$/.test(name)) return "Use letters, spaces, dots and apostrophes only, as on your PAN card.";
  return "";
}

/** PAN as typed, tidied for checking: capitals, no spaces or punctuation. The box itself is never rewritten. */
export function normalisePan(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Date of birth as DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or DDMMYYYY. Returns the ISO date and any problem. */
export function parseDob(value: string): { iso: string; problem: string } {
  const text = value.trim();
  if (!text) return { iso: "", problem: "Enter your date of birth." };
  const m = text.match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/) ?? text.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!m) return { iso: "", problem: "Use day, month and year, for example 05/10/1995." };
  const dd = m[1].padStart(2, "0");
  const mm = m[2].padStart(2, "0");
  const yyyy = m[3];
  const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (date.getFullYear() !== Number(yyyy) || date.getMonth() !== Number(mm) - 1 || date.getDate() !== Number(dd)) {
    return { iso: "", problem: "That date does not exist. Check the day and month." };
  }
  const now = new Date();
  let age = now.getFullYear() - date.getFullYear();
  if (now.getMonth() < date.getMonth() || (now.getMonth() === date.getMonth() && now.getDate() < date.getDate())) age--;
  if (age < 18) return { iso: "", problem: "Online e-KYC is for adults. A guardian must onboard a minor with the adviser." };
  if (age > 120) return { iso: "", problem: "Enter a valid date of birth." };
  return { iso: `${yyyy}-${mm}-${dd}`, problem: "" };
}

/** "1995-10-05" as "5 October 1995", so day and month cannot be mixed up unnoticed. */
export function readableDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${d} ${months[m - 1]} ${y}`;
}

export function groupAadhaar(value: string) {
  return value.replace(/\D/g, "").slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");
}

/** A past date typed as DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or DDMMYYYY. */
export function parsePastDate(value: string, what = "date"): { iso: string; problem: string } {
  const text = value.trim();
  if (!text) return { iso: "", problem: `Enter the ${what}.` };
  const m = text.match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/) ?? text.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!m) return { iso: "", problem: "Use day, month and year, for example 15/06/2025." };
  const dd = m[1].padStart(2, "0");
  const mm = m[2].padStart(2, "0");
  const yyyy = m[3];
  const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
  if (date.getFullYear() !== Number(yyyy) || date.getMonth() !== Number(mm) - 1 || date.getDate() !== Number(dd)) {
    return { iso: "", problem: "That date does not exist. Check the day and month." };
  }
  if (date.getTime() > Date.now()) return { iso: "", problem: `The ${what} cannot be in the future.` };
  if (Number(yyyy) < 1990) return { iso: "", problem: "Enter a date from 1990 onwards." };
  return { iso: `${yyyy}-${mm}-${dd}`, problem: "" };
}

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
