/** Format checks for Indian identity numbers. They mirror the server's checks so mistakes show as you type. */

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
  if (holder && pan[3] !== holder) {
    return holder === "P" ? "The 4th letter of a personal PAN is P." : "The 4th letter of a HUF's PAN is H.";
  }
  return "";
}

export function nameProblem(value: string): string {
  const name = value.trim();
  if (name.length < 2) return "Enter your name exactly as printed on your PAN card.";
  if (!/^[A-Za-z][A-Za-z .']*$/.test(name)) return "Use letters, spaces, dots and apostrophes only, as on your PAN card.";
  return "";
}

export function dobProblem(value: string): string {
  if (!value) return "Enter your date of birth.";
  const dob = new Date(`${value}T00:00:00`);
  if (Number.isNaN(dob.getTime())) return "Enter a valid date of birth.";
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age--;
  if (age < 18) return "Online e-KYC is for adults. A guardian must onboard a minor with the adviser.";
  if (age > 120) return "Enter a valid date of birth.";
  return "";
}

/** Demo mode: correctly formed numbers that belong to nobody, so a tester need not work out a valid check digit. */
export function demoIdentity(category = "individual"): { pan: string; aadhaar: string } {
  const pick = (from: string, n: number) => Array.from({ length: n }, () => from[Math.floor(Math.random() * from.length)]).join("");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const digits = "0123456789";
  const stem = "9999" + pick(digits, 7);
  const check = digits.split("").find((d) => verhoeffValid(stem + d)) ?? "0";
  return { pan: pick(letters, 3) + (category === "huf" ? "H" : "P") + pick(letters, 1) + pick(digits, 4) + pick(letters, 1), aadhaar: stem + check };
}
