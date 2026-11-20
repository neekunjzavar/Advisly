"use client";
import { Camera, Check, CircleHelp, Download, FileImage, Fingerprint, Landmark, ListChecks, MessageSquareText, RotateCcw, Search, ShieldCheck, Smartphone, Upload, UserSearch, Video, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, ErrorNote, Field, inputClass, Loading } from "@/components/ui";
import { api, rawRequest, upload, useApi, type Schemas } from "@/lib/api";
import { aadhaarProblem, demoIdentity, dobProblem, nameProblem, panProblem } from "@/lib/identity";
import { cn } from "@/lib/utils";

interface Check {
  key: string;
  pass: boolean | null;
  detail: string;
  step: string;
  source: string;
}

interface Session {
  id: string;
  step: string;
  status: string;
  steps: string[];
  labels: Record<string, string>;
  checks: Check[];
  name: string;
  date_of_birth: string;
  pan_masked: string;
  aadhaar_last4: string;
  mobile_masked: string;
  uidai: { name: string; date_of_birth: string; gender: string; address: string } | null;
  digilocker: { type: string; issuer: string; status: string; name: string; pan_masked: string }[] | null;
  ckyc: { found: boolean; kin_masked: string } | null;
  document: { pan_masked: string; dates: string[] } | null;
  ipv_code: string | null;
  otp_attempts_left: number;
  otp_resends_left: number;
  otp_expires_at: string | null;
  otp_resend_at?: string | null;
  document_attempts_left: Record<string, number>;
  documents_done: string[];
  card_photos: Record<string, boolean>;
  own_photo?: boolean;
  aadhaar_card: { last4: string; full_number_visible: boolean } | null;
  face_recognition: boolean;
  ocr_available: boolean;
  demo: boolean;
  demo_otp: string | null;
}

interface KycRecord {
  id: string;
  status: string;
  checks: Record<string, Omit<Check, "key">>;
  extraction: Record<string, string>;
  ckyc: string;
  verified_at: string | null;
}

interface SandboxMessage {
  channel: string;
  to: string;
  body: string;
}

interface KycState {
  session: Session | null;
  record: KycRecord | null;
  sandbox_message?: SandboxMessage;
}

interface TestIdentity {
  key: string;
  name: string;
  date_of_birth: string;
  pan: string;
  aadhaar: string;
  mobile_masked: string;
  scenario: string;
  specimen: string;
  specimen_aadhaar: string;
}

const STEP_ORDER = ["details", "otp", "digilocker", "document", "ckyc", "photo", "ipv", "review"];
const STEP_LABELS: Record<string, string> = {
  details: "Your details", otp: "Aadhaar OTP", digilocker: "DigiLocker", document: "ID cards",
  ckyc: "CKYC registry", photo: "Your photo", ipv: "Video check", review: "Review",
};
const SOURCE_LABEL: Record<string, string> = { sandbox: "Simulated provider", ocr: "OCR", code: "Rule", person: "Person", vision: "Face recognition", demo: "Demo mode" };

function groupAadhaar(value: string) {
  return value.replace(/\D/g, "").slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");
}

function MiniStepper({ current }: { current: string }) {
  const at = current === "submitted" ? STEP_ORDER.length : STEP_ORDER.indexOf(current);
  return (
    <ol className="mb-5 flex flex-wrap gap-x-1 gap-y-2" aria-label="Identity verification steps">
      {STEP_ORDER.map((s, i) => (
        <li key={s} aria-current={i === at ? "step" : undefined} className="flex items-center gap-1.5 text-xs">
          <span className={cn("flex size-5 items-center justify-center rounded-full text-[11px] font-medium",
            i < at ? "bg-brand text-brand-ink" : i === at ? "border-2 border-brand text-brand" : "bg-surface-2 text-ink-3")}>
            {i < at ? <Check className="size-3" aria-hidden /> : i + 1}
          </span>
          <span className={cn(i === at ? "font-medium" : "text-ink-3")}>{STEP_LABELS[s]}</span>
          {i < STEP_ORDER.length - 1 && <span className="mx-1 h-px w-4 bg-line" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

function CheckIcon({ pass }: { pass: boolean | null }) {
  if (pass === true) return <Check className="size-4 shrink-0 text-[var(--good-ink)]" aria-label="Passed" />;
  if (pass === false) return <X className="size-4 shrink-0 text-[var(--critical-ink)]" aria-label="Failed" />;
  return <CircleHelp className="size-4 shrink-0 text-[var(--serious-ink)]" aria-label="Needs a person" />;
}

export function CheckList({ checks }: { checks: Check[] }) {
  if (checks.length === 0) return <p className="text-sm text-ink-3">Checks appear here as each step finishes.</p>;
  return (
    <ul className="space-y-2.5">
      {checks.map((c) => (
        <li key={c.key} className="flex items-start gap-2 text-sm">
          <span className="mt-0.5"><CheckIcon pass={c.pass} /></span>
          <span className="min-w-0 flex-1">
            <span className="block">{c.detail}</span>
            <span className="text-xs text-ink-3">{STEP_LABELS[c.step] ?? c.step} · {SOURCE_LABEL[c.source] ?? c.source}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function SmsNotice({ message, onUse }: { message: SandboxMessage; onUse?: (code: string) => void }) {
  const code = message.body.match(/^(\d{6})/)?.[1];
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-lg border border-line bg-surface-2 p-3 text-sm">
      <MessageSquareText className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-ink-3">Sandbox phone · SMS to {message.to}</p>
        <p className="mt-0.5">{message.body}</p>
        <p className="mt-1 text-xs text-ink-3">In production UIDAI sends this to the client&apos;s phone. It is shown here because the sandbox has no phone network.</p>
      </div>
      {code && onUse && <Button variant="secondary" onClick={() => onUse(code)}>Use code</Button>}
    </div>
  );
}

function SandboxIdentities({ onUse, onMadeUp }: { onUse: (t: TestIdentity) => void; onMadeUp: () => void }) {
  const { data } = useApi<{ identities: TestIdentity[]; ocr_available: boolean }>("/kyc/sandbox");
  if (!data) return null;
  return (
    <div className="mt-5 rounded-lg border border-dashed border-line p-4">
      <p className="text-sm font-medium">Sandbox test identities</p>
      <p className="mt-0.5 text-xs text-ink-3">UIDAI, DigiLocker and CKYC are simulated. Use one of these fictional people, or type any made-up details: a correctly formed PAN and Aadhaar are accepted as if on file, and the OTP goes to the mobile you signed up with. Never type a real Aadhaar or PAN here.</p>
      <ul className="mt-3 space-y-2">
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2">
          <div className="min-w-0 text-sm">
            <p className="font-medium">Your own name, with a made-up PAN and Aadhaar</p>
            <p className="text-xs text-ink-3">Keeps the name above. The records return the gender and address you gave at sign-up.</p>
          </div>
          <Button variant="secondary" onClick={onMadeUp}>Fill in</Button>
        </li>
        {data.identities.map((t) => (
          <li key={t.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{t.name} <span className="mono text-xs text-ink-3">· {t.pan} · {groupAadhaar(t.aadhaar)}</span></p>
              <p className="text-xs text-ink-3">{t.scenario}</p>
            </div>
            <div className="flex gap-1.5">
              <a href={t.specimen} download className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-ink-2 hover:bg-surface"><Download className="size-4" aria-hidden />PAN</a>
              <a href={t.specimen_aadhaar} download className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-ink-2 hover:bg-surface"><Download className="size-4" aria-hidden />Aadhaar</a>
              <Button variant="secondary" onClick={() => onUse(t)}>Fill in</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type DetailsForm = { name: string; date_of_birth: string; pan: string; aadhaar: string; consent: boolean };

function detailProblems(f: DetailsForm, category: string): Partial<Record<keyof DetailsForm, string>> {
  const e: Partial<Record<keyof DetailsForm, string>> = {};
  const checks: [keyof DetailsForm, string][] = [
    ["name", nameProblem(f.name)], ["date_of_birth", dobProblem(f.date_of_birth)],
    ["pan", panProblem(f.pan, category)], ["aadhaar", aadhaarProblem(f.aadhaar)],
    ["consent", f.consent ? "" : "Tick this box to allow the Aadhaar check."],
  ];
  for (const [k, m] of checks) if (m) e[k] = m;
  return e;
}

/** Which field a server message is about, so it shows under that field instead of at the bottom. */
function fieldFor(message: string): keyof DetailsForm | null {
  if (/aadhaar|uidai/i.test(message)) return "aadhaar";
  if (/\bPAN\b/.test(message)) return "pan";
  if (/date of birth|adults|minor/i.test(message)) return "date_of_birth";
  if (/name/i.test(message)) return "name";
  if (/consent/i.test(message)) return "consent";
  return null;
}

function DetailsStep({ id, onState, initialName, category, demo }: { id: string; onState: (s: KycState) => void; initialName: string; category: string; demo: boolean }) {
  const [form, setForm] = useState<DetailsForm>(() => ({ name: initialName, date_of_birth: "", pan: "", aadhaar: "", consent: false, ...(demo ? demoIdentity(category) : {}) }));
  const [touched, setTouched] = useState<Partial<Record<keyof DetailsForm, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [server, setServer] = useState<Partial<Record<keyof DetailsForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problems = detailProblems(form, category);
  const set = (k: keyof DetailsForm, v: string | boolean) => {
    setForm((f) => ({ ...f, [k]: v }));
    setServer((s) => ({ ...s, [k]: undefined }));
  };
  const blur = (k: keyof DetailsForm) => () => setTouched((t) => ({ ...t, [k]: true }));
  const show = (k: keyof DetailsForm) => server[k] ?? (submitted || touched[k] ? problems[k] : undefined);
  const describe = (k: keyof DetailsForm) => (show(k) ? `kyc-${k}-error` : undefined);
  const note = (k: keyof DetailsForm) => {
    const m = show(k);
    return m ? <p id={`kyc-${k}-error`} role="alert" className="mt-1.5 text-xs text-critical">{m}</p> : null;
  };
  const bad = (k: keyof DetailsForm) => (show(k) ? "border-[var(--critical-ink)]" : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError("");
    const first = (Object.keys(problems) as (keyof DetailsForm)[])[0];
    if (first) {
      document.getElementById(`kyc-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const body: Schemas["StartKyc"] = { ...form, name: form.name.trim().replace(/\s+/g, " "), aadhaar: form.aadhaar.replace(/\s/g, "") };
      onState(await api<KycState>(`/clients/${id}/kyc/session`, { body }));
    } catch (err) {
      const message = (err as Error).message;
      const key = fieldFor(message);
      if (key) setServer({ [key]: message });
      setError(`The OTP was not sent. ${message}`);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="text-sm">
          <label htmlFor="kyc-name" className="mb-1.5 block font-medium">Full name</label>
          <input id="kyc-name" className={cn(inputClass, bad("name"))} value={form.name} onChange={(e) => set("name", e.target.value)} onBlur={blur("name")}
            autoComplete="name" maxLength={120} aria-invalid={!!show("name")} aria-describedby={describe("name") ?? "kyc-name-hint"} />
          {note("name") ?? <p id="kyc-name-hint" className="mt-1.5 text-xs text-ink-3">Exactly as printed on your PAN card</p>}
        </div>
        <div className="text-sm">
          <label htmlFor="kyc-date_of_birth" className="mb-1.5 block font-medium">Date of birth</label>
          <input id="kyc-date_of_birth" className={cn(inputClass, bad("date_of_birth"))} type="date" value={form.date_of_birth}
            onChange={(e) => set("date_of_birth", e.target.value)} onBlur={blur("date_of_birth")} max={new Date().toISOString().slice(0, 10)}
            aria-invalid={!!show("date_of_birth")} aria-describedby={describe("date_of_birth")} />
          {note("date_of_birth")}
        </div>
        <div className="text-sm">
          <label htmlFor="kyc-pan" className="mb-1.5 block font-medium">PAN</label>
          <input id="kyc-pan" className={cn(inputClass, "mono uppercase", bad("pan"))} maxLength={10} value={form.pan}
            onChange={(e) => set("pan", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} onBlur={blur("pan")}
            autoComplete="off" spellCheck={false} aria-invalid={!!show("pan")} aria-describedby={describe("pan") ?? "kyc-pan-hint"} />
          {note("pan") ?? <p id="kyc-pan-hint" className="mt-1.5 text-xs text-ink-3">{demo ? "Demo mode: a made-up PAN, filled in for you" : "5 letters, 4 numbers, 1 letter, like ABCPE1234F"}</p>}
        </div>
        <div className="text-sm">
          <label htmlFor="kyc-aadhaar" className="mb-1.5 block font-medium">Aadhaar number</label>
          <input id="kyc-aadhaar" className={cn(inputClass, "mono", bad("aadhaar"))} inputMode="numeric" value={groupAadhaar(form.aadhaar)}
            onChange={(e) => set("aadhaar", e.target.value.replace(/\D/g, "").slice(0, 12))} onBlur={blur("aadhaar")} autoComplete="off"
            aria-invalid={!!show("aadhaar")} aria-describedby={describe("aadhaar") ?? "kyc-aadhaar-hint"} />
          {note("aadhaar") ?? <p id="kyc-aadhaar-hint" className="mt-1.5 text-xs text-ink-3">{demo ? "Demo mode: a made-up Aadhaar number, filled in for you" : "12 digits. Only the last four are stored"}</p>}
        </div>
      </div>
      <div>
        <label className={cn("flex items-start gap-2.5 rounded-lg bg-surface-2 p-3 text-sm", show("consent") && "ring-1 ring-[var(--critical-ink)]")}>
          <input id="kyc-consent" type="checkbox" className="mt-0.5 size-4 accent-[var(--brand)]" checked={form.consent} onChange={(e) => set("consent", e.target.checked)}
            aria-invalid={!!show("consent")} aria-describedby={describe("consent")} />
          <span>I consent to Northstar Sandbox Advisors using my Aadhaar number to get my e-KYC details from UIDAI by OTP, only to verify my identity under SEBI KYC rules. My full Aadhaar number will not be stored.</span>
        </label>
        {note("consent")}
      </div>
      {error && <ErrorNote message={error} />}
      <Button type="submit" busy={busy}><Smartphone className="size-4" aria-hidden />Send OTP to my Aadhaar-linked mobile</Button>
      {!demo && <SandboxIdentities onUse={(t) => {
        setForm({ name: t.name, date_of_birth: t.date_of_birth, pan: t.pan, aadhaar: t.aadhaar, consent: form.consent });
        setServer({});
      }} onMadeUp={() => {
        setForm((f) => ({ ...f, ...demoIdentity(category) }));
        setServer({});
      }} />}
    </form>
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function OtpStep({ id, session, message, onState }: { id: string; session: Session; message?: SandboxMessage; onState: (s: KycState) => void }) {
  const [otp, setOtp] = useState(session.demo_otp ?? "");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const now = useNow();
  // Both countdowns come from the server's challenge, so a refresh reopens the same challenge and timer.
  const left = session.otp_expires_at ? Math.max(0, Math.round((new Date(session.otp_expires_at).getTime() - now) / 1000)) : 0;
  const resendIn = session.otp_resend_at ? Math.max(0, Math.ceil((new Date(session.otp_resend_at).getTime() - now) / 1000)) : 0;

  const act = async (kind: "verify" | "resend") => {
    setBusy(kind);
    setError("");
    try {
      const path = kind === "verify" ? `/clients/${id}/kyc/session/otp` : `/clients/${id}/kyc/session/otp/resend`;
      const next = await api<KycState>(path, kind === "verify" ? { body: { otp } } : { method: "POST" });
      if (kind === "resend") setOtp(next.session?.demo_otp ?? "");
      onState(next);
    } catch (err) {
      setError((err as Error).message);
      if (kind === "verify") onState(await api<KycState>(`/clients/${id}/kyc/session`));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="max-w-md space-y-4">
      <p role="status" className="flex items-center gap-2 rounded-lg bg-good-soft px-3 py-2.5 text-sm text-good">
        <Check className="size-4 shrink-0" aria-hidden />OTP sent to {session.mobile_masked}, the mobile linked to Aadhaar ending {session.aadhaar_last4}.
      </p>
      {session.demo_otp
        ? <p className="text-xs text-[var(--warning-ink)]">Demo mode: no SMS is sent. The code is filled in for you.</p>
        : message ? <SmsNotice message={message} onUse={setOtp} />
          : <p className="text-xs text-ink-3">For your security the code is never stored. If you no longer have it, ask for a new one.</p>}
      <p className="text-sm text-ink-2">UIDAI sent a 6-digit code to the mobile linked to Aadhaar ending <span className="mono">{session.aadhaar_last4}</span>: <span className="mono">{session.mobile_masked}</span>.</p>
      <form onSubmit={(e) => { e.preventDefault(); void act("verify"); }} className="space-y-3">
        <Field label="One-time password">
          <input className={cn(inputClass, "mono text-center text-xl tracking-[0.5em]")} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
            pattern="\d{6}" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} aria-describedby="otp-help" />
        </Field>
        <p id="otp-help" className="text-xs text-ink-3">
          {left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "This code has expired. Ask for a new one."} · {session.otp_attempts_left} tries left
        </p>
        {error && <ErrorNote message={error} />}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={busy === "verify"} disabled={otp.length !== 6 || !!busy}>Verify OTP</Button>
          <Button type="button" variant="ghost" onClick={() => act("resend")} busy={busy === "resend"} disabled={resendIn > 0 || session.otp_resends_left <= 0 || !!busy}>
            <RotateCcw className="size-4" aria-hidden />{resendIn > 0 ? `Resend in ${resendIn}s` : `Resend OTP (${session.otp_resends_left} left)`}
          </Button>
        </div>
      </form>
    </div>
  );
}

function DigiLockerStep({ id, onState }: { id: string; onState: (s: KycState) => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const answer = async (allow: boolean) => {
    setBusy(allow ? "allow" : "deny");
    setError("");
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/digilocker`, { body: { allow } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  };
  return (
    <div className="max-w-lg">
      <div className="overflow-hidden rounded-lg border border-line">
        <div className="flex items-center gap-2 bg-[#1f3a93] px-4 py-3 text-white">
          <Landmark className="size-5" aria-hidden />
          <p className="text-sm font-semibold">DigiLocker <span className="font-normal opacity-80">· sandbox</span></p>
        </div>
        <div className="space-y-3 p-4 text-sm">
          <p><span className="font-medium">Northstar Sandbox Advisors</span> is asking to see these documents from your DigiLocker:</p>
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2"><FileImage className="size-4 text-ink-3" aria-hidden />PAN Verification Record · Income Tax Department</li>
            <li className="flex items-center gap-2"><Fingerprint className="size-4 text-ink-3" aria-hidden />Aadhaar · UIDAI (already verified by OTP)</li>
          </ul>
          <p className="text-xs text-ink-3">Purpose: KYC under SEBI rules. Access is one-time. You can still continue if you deny, but a person will then check your PAN by hand.</p>
          {error && <ErrorNote message={error} />}
          <div className="flex gap-2 pt-1">
            <Button onClick={() => answer(true)} busy={busy === "allow"} disabled={!!busy}>Allow</Button>
            <Button variant="secondary" onClick={() => answer(false)} busy={busy === "deny"} disabled={!!busy}>Deny</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const CARD_LABEL: Record<string, string> = { pan: "PAN card", aadhaar: "Aadhaar card", photo: "Photo of you" };

function CardUpload({ id, kind, session, onState }: { id: string; kind: "pan" | "aadhaar" | "photo"; session: Session; onState: (s: KycState) => void }) {
  const own = kind === "photo";
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = session.documents_done.includes(kind);
  const left = session.document_attempts_left[kind] ?? 3;

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const choose = (f: File | undefined) => {
    setError("");
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return setError("Choose a JPEG, PNG or WebP photo.");
    if (f.size > 8 * 1024 * 1024) return setError("That photo is larger than 8 MB.");
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  /** Sandbox: a specimen card drawn for the details being verified, used as if it were a photo. */
  const takeSample = async () => {
    setError("");
    try {
      const { url, headers, credentials } = rawRequest(`/clients/${id}/kyc/session/specimen/${kind}`);
      const response = await fetch(url, { headers, credentials });
      if (!response.ok) throw new Error("Could not make a sample card. Try again.");
      choose(new File([await response.blob()], `${kind}-sample.png`, { type: "image/png" }));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const send = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    const form = new FormData();
    form.append("file", file);
    if (!own) form.append("kind", kind);
    try {
      onState(await upload<KycState>(`/clients/${id}/kyc/session/${own ? "photo" : "document"}`, form));
    } catch (err) {
      setError((err as Error).message);
      onState(await api<KycState>(`/clients/${id}/kyc/session`));
    } finally {
      setBusy(false);
    }
  };

  const photo = session.card_photos?.[kind];
  return (
    <div className="rounded-lg border border-line p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{CARD_LABEL[kind]}</p>
        {done ? <Badge tone="good">{own ? "Checked" : "Read"}</Badge> : !own && <span className="text-xs text-ink-3">{left} {left === 1 ? "try" : "tries"} left</span>}
      </div>
      {done && own ? (
        <p className="text-sm text-ink-2">
          {photo === true ? "One face found. Only an encrypted face fingerprint is kept, until the video check compares it with you on camera. " : "Photo received. "}
          The image itself was deleted.
        </p>
      ) : done ? (
        <p className="text-sm text-ink-2">
          {kind === "aadhaar" && session.aadhaar_card ? `Aadhaar ending ${session.aadhaar_card.last4 || "unreadable"} read. ` : "Card read and compared. "}
          {photo === true && "Holder's photo found and kept, encrypted, only until the video check. "}
          {photo === false && "No photo found on this card. "}
          The image itself was deleted.
        </p>
      ) : (
        <>
          {own && <p className="mb-3 text-xs text-ink-3">Clear and recent, looking at the camera, like a passport photo, with nobody else in it.</p>}
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); choose(e.dataTransfer.files[0]); }}
            className={cn("flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-center", drag ? "border-brand bg-brand-soft" : "border-line")}
          >
            {preview
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={preview} alt={`Your ${CARD_LABEL[kind]} photo`} className="max-h-40 rounded-lg border border-line object-contain" />
              : <Upload className="size-6 text-ink-3" aria-hidden />}
            <p className="text-xs text-ink-3">{file ? file.name : "Drag the photo here, or"}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" type="button" onClick={() => input.current?.click()}><FileImage className="size-4" aria-hidden />{file ? "Choose another" : "Choose a photo"}</Button>
              {!own && <Button variant="ghost" type="button" onClick={takeSample}>Use a sandbox sample card</Button>}
            </div>
            <input ref={input} type="file" data-kind={kind} accept="image/jpeg,image/png,image/webp" capture={own ? "user" : "environment"} className="sr-only" onChange={(e) => choose(e.target.files?.[0])} aria-label={`${CARD_LABEL[kind]} photo`} />
          </div>
          {error && <div className="mt-3"><ErrorNote message={error} /></div>}
          <Button className="mt-3" onClick={send} disabled={!file} busy={busy}>{own ? (busy ? "Checking photo" : "Upload photo") : busy ? "Reading card" : `Upload and read ${CARD_LABEL[kind]}`}</Button>
        </>
      )}
    </div>
  );
}

function DocumentStep({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-ink-2">
        Upload clear photos of the front of your PAN card and Aadhaar card. A masked Aadhaar is fine. Each card is read on our server by OCR,
        {session.face_recognition ? " and the holder's photo is found by face detection," : ""} compared with your details, then deleted. Only a fingerprint of each file is kept.
      </p>
      <div className="grid gap-4 @container md:grid-cols-2">
        <CardUpload id={id} kind="pan" session={session} onState={onState} />
        <CardUpload id={id} kind="aadhaar" session={session} onState={onState} />
      </div>
      {!session.ocr_available && !session.demo && <p className="text-xs text-[var(--serious-ink)]">OCR is not installed on this server, so a person will compare the cards with your details.</p>}
    </div>
  );
}

/** The person's own photo: a real face, in demo mode too, which the next step compares with the camera. */
function PhotoStep({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-ink-2">
        Upload a recent photo of your face. In the next step, the video check, we compare it with you on camera, so the
        person on camera has to be the person in this photo. Unlike the ID cards, this must be a real photo of you.
        {session.face_recognition ? " Only an encrypted face fingerprint is kept until the video check; the photo itself is deleted." : ""}
      </p>
      <CardUpload id={id} kind="photo" session={session} onState={onState} />
    </div>
  );
}

function CkycStep({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = async () => {
    setBusy(true);
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/ckyc`, { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="max-w-md space-y-4">
      <p className="text-sm text-ink-2">The Central KYC Registry (CERSAI) holds KYC records shared across regulated firms. We search it by PAN <span className="mono">{session.pan_masked}</span>. If you have no record yet, we will register one once you are verified.</p>
      {error && <ErrorNote message={error} />}
      <Button onClick={search} busy={busy}><Search className="size-4" aria-hidden />Search CKYC registry</Button>
    </div>
  );
}

const LIVENESS_FRAMES = 9;

function IpvStep({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [progress, setProgress] = useState(0);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLive(false);
  }, []);
  useEffect(() => stop, [stop]);

  const start = async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) return setError("This browser cannot use a camera here.");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 }, audio: false });
      if (video.current) {
        video.current.srcObject = stream.current;
        await video.current.play();
      }
      setLive(true);
    } catch {
      setError("We could not open your camera. Allow camera access, or ask for a video call instead.");
    }
  };

  /** One JPEG of what the camera sees right now. */
  const grab = async (): Promise<Blob> => {
    const v = video.current!;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth || 640;
    canvas.height = v.videoHeight || 480;
    canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
    if (!blob) throw new Error("The camera picture did not come through. Try again.");
    return blob;
  };

  const send = async (withCamera: boolean) => {
    setBusy(withCamera ? "capture" : "call");
    setError("");
    const form = new FormData();
    form.append("camera", String(withCamera));
    try {
      if (withCamera && video.current) {
        // A short head-turn challenge: the server checks the head really turns, which a photo cannot do.
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < LIVENESS_FRAMES; i++) {
          setPrompt(i < 2 ? "Look straight at the camera" : i < 5 ? "Slowly turn your head to the left" : "Now slowly turn to the right");
          if (i === 0 || i === 2 || i === 5) await wait(700);
          form.append("frames", await grab(), `frame-${i}.jpg`);
          setProgress((i + 1) / LIVENESS_FRAMES);
          await wait(380);
        }
        setPrompt("Checking");
      }
      const next = await upload<KycState>(`/clients/${id}/kyc/session/ipv`, form);
      stop();
      onState(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
      setPrompt("");
      setProgress(0);
    }
  };

  return (
    <div className="@container"><div className="grid gap-5 @xl:grid-cols-[1fr_220px]">
      <div className="space-y-3">
        <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-[#111]">
          <video ref={video} muted playsInline className={cn("size-full -scale-x-100 object-cover", !live && "hidden")} aria-label="Your camera" />
          {!live && <div className="flex size-full flex-col items-center justify-center gap-2 text-white/80"><Video className="size-8" aria-hidden /><p className="text-sm">Camera is off</p></div>}
          {live && !prompt && <div className="absolute inset-x-0 bottom-0 bg-black/55 px-3 py-2 text-center text-sm text-white">Read out <span className="mono font-semibold tracking-widest">{session.ipv_code}</span>, then press Start check</div>}
          {live && prompt && (
            <div className="absolute inset-x-0 bottom-0 bg-black/65 px-3 pb-3 pt-2 text-center text-white" aria-live="assertive">
              <p className="text-base font-semibold">{prompt}</p>
              <div className="mx-auto mt-2 h-1.5 max-w-xs overflow-hidden rounded-full bg-white/25" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Capture progress">
                <div className="h-full rounded-full bg-white transition-[width]" style={{ width: `${progress * 100}%` }} />
              </div>
            </div>
          )}
        </div>
        {error && <ErrorNote message={error} />}
        <div className="flex flex-wrap gap-2">
          {!live
            ? <Button onClick={start}><Camera className="size-4" aria-hidden />Start camera</Button>
            : <Button onClick={() => send(true)} busy={busy === "capture"} disabled={!!busy}><ShieldCheck className="size-4" aria-hidden />Start check</Button>}
          <Button variant="ghost" onClick={() => send(false)} busy={busy === "call"} disabled={!!busy}>No camera? Ask for a video call</Button>
        </div>
      </div>
      <div className="rounded-lg bg-surface-2 p-4 text-sm">
        <p className="text-xs text-ink-3">Your code</p>
        <p className="mono mt-1 text-3xl font-semibold tracking-[0.3em]">{session.ipv_code}</p>
        <p className="mt-3 text-xs leading-relaxed text-ink-2">SEBI allows in-person verification by video. For about four seconds you look straight, then turn your head left and right. We check that someone is really in front of the camera, that it is the person in the photo you uploaded, and that the head really turns, which a printed photo cannot do. This is checked in demo mode too. The pictures are checked and then deleted.</p>
        <Badge className="mt-3 whitespace-normal">{session.face_recognition ? "Face match and head-turn liveness on this server · location simulated" : "Face match and liveness simulated: face models not installed"}</Badge>
      </div>
    </div></div>
  );
}

function ReviewStep({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needsPerson = session.checks.filter((c) => c.pass !== true);
  const submit = async () => {
    setBusy(true);
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/submit`, { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const rows: [string, string][] = [
    ["Name", session.name], ["Date of birth", session.date_of_birth], ["PAN", session.pan_masked],
    ["Aadhaar", `XXXX XXXX ${session.aadhaar_last4}`], ["Gender (UIDAI)", session.uidai?.gender ?? "—"],
    ["Address (UIDAI)", session.uidai?.address ?? "—"],
    ["CKYC", session.ckyc?.found ? `KIN ${session.ckyc.kin_masked}` : "New record to be registered"],
  ];
  return (
    <div className="max-w-xl space-y-4">
      <dl className="grid grid-cols-[150px_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="font-medium">{v}</dd></div>)}
      </dl>
      {needsPerson.length > 0
        ? <p className="rounded-lg bg-surface-2 p-3 text-sm">{needsPerson.length} {needsPerson.length === 1 ? "check needs" : "checks need"} a person. You can still submit: our compliance team will review your file, usually within one working day.</p>
        : <p className="rounded-lg bg-brand-soft p-3 text-sm text-brand">Every check passed. Submitting verifies your identity now.</p>}
      {error && <ErrorNote message={error} />}
      <Button onClick={submit} busy={busy}>Submit for verification</Button>
    </div>
  );
}

function Outcome({ record, onRestart, onDone }: { record: KycRecord; onRestart: () => void; onDone: () => void }) {
  const checks = Object.entries(record.checks).map(([key, c]) => ({ key, ...c }));
  if (record.status === "verified") {
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium text-[var(--good-ink)]"><ShieldCheck className="size-5" aria-hidden />Identity verified</p>
        <Button onClick={onDone}>Continue to the risk conversation</Button>
      </div>
    );
  }
  if (record.status === "rejected") {
    return (
      <div className="space-y-3">
        <ErrorNote message={record.checks.manual_review?.detail ?? "Your verification was not accepted."} />
        <Button onClick={onRestart}><RotateCcw className="size-4" aria-hidden />Start again</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p className="font-medium">With our compliance team</p>
      <p className="text-ink-2">Some checks need a person. Our compliance team usually reviews files within one working day, and the result will show here. You do not need to do anything now.</p>
      <ul className="space-y-1.5">
        {checks.filter((c) => c.pass !== true).map((c) => <li key={c.key} className="flex items-start gap-2"><CheckIcon pass={c.pass} />{c.detail}</li>)}
      </ul>
    </div>
  );
}

export function KycWizard({ id, clientName, onDone, category = "individual", demo = false }: { id: string; clientName: string; onDone: () => void; category?: string; demo?: boolean }) {
  const [state, setState] = useState<KycState | null>(null);
  const [restart, setRestart] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setState(await api<KycState>(`/clients/${id}/kyc/session`));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const onState = (next: KycState) => {
    setRestart(false);
    // A refresh after a wrong OTP carries no message; keep showing the one already sent.
    setState((prev) => ({
      ...next,
      sandbox_message: next.sandbox_message
        ?? (prev?.session?.id === next.session?.id && next.session?.step === "otp" ? prev?.sandbox_message : undefined),
    }));
    if (next.record?.status === "verified" && next.session?.status === "submitted") onDone();
  };

  if (error) return <ErrorNote message={error} />;
  if (!state) return <Loading />;
  const { session, record } = state;
  let step: string;
  if (restart || !session || session.status === "abandoned") step = "details";
  else if (session.status === "failed") step = "failed";
  else if (session.status === "submitted") step = "submitted";
  else step = session.step;

  const titleFor: Record<string, string> = {
    details: "Verify your identity", otp: "Enter the OTP", digilocker: "Share your PAN record from DigiLocker",
    document: "Upload your ID cards", ckyc: "Search the CKYC registry", photo: "Upload a photo of yourself", ipv: "Video verification", review: "Check and submit",
    submitted: "Identity verification", failed: "Verification stopped",
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Card title={titleFor[step]} icon={Fingerprint} description={demo ? "Demo mode · identity records (UIDAI, DigiLocker, CKYC) are simulated and pass. The photo and video check are real: you must be in front of the camera." : "e-KYC Agent · Aadhaar OTP, DigiLocker, OCR, CKYC and video IPV. External systems are simulated in this sandbox."}>
        <MiniStepper current={step === "failed" ? session?.step ?? "otp" : step} />
        {step === "failed" && (
          <div className="space-y-3">
            <ErrorNote message="This verification was stopped after too many wrong OTPs." />
            <Button onClick={() => setRestart(true)}><RotateCcw className="size-4" aria-hidden />Start again</Button>
          </div>
        )}
        {step === "details" && <DetailsStep id={id} onState={onState} initialName={clientName} category={category} demo={demo} />}
        {session && step === "otp" && <OtpStep id={id} session={session} message={state.sandbox_message} onState={onState} />}
        {step === "digilocker" && <DigiLockerStep id={id} onState={onState} />}
        {session && step === "document" && <DocumentStep id={id} session={session} onState={onState} />}
        {session && step === "ckyc" && <CkycStep id={id} session={session} onState={onState} />}
        {session && step === "photo" && <PhotoStep id={id} session={session} onState={onState} />}
        {session && step === "ipv" && <IpvStep id={id} session={session} onState={onState} />}
        {session && step === "review" && <ReviewStep id={id} session={session} onState={onState} />}
        {step === "submitted" && record && <Outcome record={record} onRestart={() => setRestart(true)} onDone={onDone} />}
      </Card>
      <Card title="Checks" icon={ListChecks} description="Decided by fixed rules, not by a model">
        <CheckList checks={step === "details" ? [] : session?.checks ?? []} />
      </Card>
    </div>
  );
}

/** Staff view of a client's latest KYC record, with the compliance decision when one is needed. */
export function KycPanel({ clientId, record, canDecide, onChange }: { clientId: string; record: KycRecord | null; canDecide: boolean; onChange: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!record) return null;
  const checks = Object.entries(record.checks).map(([key, c]) => ({ key, ...c }));
  const decide = async (approve: boolean) => {
    setBusy(approve ? "approve" : "reject");
    setError("");
    try {
      await api(`/clients/${clientId}/kyc/records/${record.id}/decision`, { body: { approve, note } });
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };
  const x = record.extraction;
  return (
    <Card className="mb-4" title="Identity verification" icon={Fingerprint} description={x.demo ? "Demo mode: checks ran on simulated results and were not really verified" : x.method === "aadhaar_otp_digilocker" ? "Aadhaar OTP, DigiLocker, PAN card OCR, CKYC and video IPV" : "Sandbox sample document"}
      action={<Badge tone={record.status === "verified" ? "good" : record.status === "review" ? "serious" : "critical"}>{record.status === "review" ? "Needs review" : record.status === "verified" ? "Verified" : "Rejected"}</Badge>}>
      <div className="grid gap-6 md:grid-cols-[260px_1fr]">
        <dl className="grid grid-cols-[96px_1fr] content-start gap-y-1.5 text-sm">
          <dt className="text-ink-3">Name</dt><dd className="font-medium">{x.name || "—"}</dd>
          <dt className="text-ink-3">Born</dt><dd>{x.date_of_birth || "—"}</dd>
          <dt className="text-ink-3">PAN</dt><dd className="mono">{x.pan_masked || "—"}</dd>
          <dt className="text-ink-3">Aadhaar</dt><dd className="mono">{x.aadhaar_last4 ? `XXXX XXXX ${x.aadhaar_last4}` : "—"}</dd>
          {x.address && <><dt className="text-ink-3">Address</dt><dd>{x.address}</dd></>}
          <dt className="text-ink-3">CKYC</dt><dd className="mono">{record.ckyc || "—"}</dd>
        </dl>
        <CheckList checks={checks} />
      </div>
      {record.status === "review" && canDecide && (
        <div className="mt-5 space-y-3 border-t border-line pt-4">
          <Field label="Decision note" hint="Recorded on the audit ledger. Say what you checked.">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: name change deed seen on video call" />
          </Field>
          {error && <ErrorNote message={error} />}
          <div className="flex gap-2">
            <Button onClick={() => decide(true)} busy={busy === "approve"} disabled={note.trim().length < 3 || !!busy}>Approve identity</Button>
            <Button variant="danger" onClick={() => decide(false)} busy={busy === "reject"} disabled={note.trim().length < 3 || !!busy}>Reject</Button>
          </div>
        </div>
      )}
      {record.status === "review" && !canDecide && <p className="mt-4 text-sm text-ink-3">Waiting for the compliance officer to decide.</p>}
    </Card>
  );
}

interface ReviewItem extends KycRecord {
  client_id: string;
  client_name: string;
  created_at: string;
}

/** Files that need a person, oldest first. */
export function KycReviewQueue() {
  const { data } = useApi<ReviewItem[]>("/kyc/reviews");
  if (!data) return null;
  return (
    <Card title="Identity reviews" icon={UserSearch} description="e-KYC files where a check failed or needs a person">
      {data.length === 0
        ? <p className="py-2 text-sm text-ink-3">Nothing waiting.</p>
        : (
          <ul className="divide-y divide-line">
            {data.map((r) => {
              const open = Object.values(r.checks).filter((c) => c.pass !== true);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">{r.client_name}</p>
                    <p className="truncate text-xs text-ink-3">{open.map((c) => c.detail).join(" · ")}</p>
                  </div>
                  <a href={`/clients/view/?id=${r.client_id}`} className="text-sm font-medium text-brand hover:underline">Review</a>
                </li>
              );
            })}
          </ul>
        )}
    </Card>
  );
}
