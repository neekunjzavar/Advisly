// Demo mode on the phone, the same switch the website offers. With it on, a new account's identity record checks
// (UIDAI, DigiLocker, CKYC) run on simulated results and pass; the photo and video check stay real. The server
// decides whether the switch is offered at all (DEMO_SIGNUP), and the choice is remembered on this device.
import { useEffect, useState } from "react";
import { api, storage } from "./api";
import { verhoeffValid } from "./validation";

const KEY = "magellan.demo";
let remembered: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();

export function useDemoMode() {
  const [on, setOn] = useState(remembered ?? false);
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    const listen = (v: boolean) => setOn(v);
    listeners.add(listen);
    api<{ demo_signup?: boolean }>("/auth/config").then((c) => setOffered(!!c.demo_signup)).catch(() => setOffered(false));
    if (remembered === null) {
      storage.getItemAsync(KEY)
        .then((v) => { remembered = v === "1"; listeners.forEach((l) => l(remembered!)); })
        .catch(() => { remembered = false; });
    }
    return () => { listeners.delete(listen); };
  }, []);
  const set = (v: boolean) => {
    remembered = v;
    void storage.setItemAsync(KEY, v ? "1" : "0").catch(() => undefined);
    listeners.forEach((l) => l(v));
  };
  return { demo: on && offered, offered, set };
}

/** A made-up PAN and an Aadhaar number in the 9999 test series that passes the Verhoeff check. Never a real person's. */
export function demoIdentity(category = "individual"): { pan: string; aadhaar: string } {
  const pick = (from: string, n: number) => Array.from({ length: n }, () => from[Math.floor(Math.random() * from.length)]).join("");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const digits = "0123456789";
  const stem = "9999" + pick(digits, 7);
  const check = digits.split("").find((d) => verhoeffValid(stem + d)) ?? "0";
  return { pan: pick(letters, 3) + (category === "huf" ? "H" : "P") + pick(letters, 1) + pick(digits, 4) + pick(letters, 1), aadhaar: stem + check };
}
