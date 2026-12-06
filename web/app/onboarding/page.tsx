"use client";
import { BadgeCheck, Check, Gauge, Loader2, MessagesSquare, Receipt, Send, ShieldAlert, Signature, Workflow } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DemoNotice, useDemoMode } from "@/components/auth";
import { AdviserDuringSetup } from "@/components/adviser-requests";
import { KycWizard } from "@/components/kyc";
import type { ClientDetail } from "@/components/portfolio";
import { Badge, Button, Card, ErrorNote, Field, inputClass, Loading, PageHeader, StatusBadge } from "@/components/ui";
import { useRouter } from "next/navigation";
import { api, getUser, SESSION_CHANGED, useApi, useQueryParam } from "@/lib/api";
import { cn, title } from "@/lib/utils";

function Stepper({ steps }: { steps: { key: string; label: string; status: string }[] }) {
  return (
    <ol className="grid gap-2 sm:grid-cols-7">
      {steps.map((s, i) => {
        const done = s.status === "completed";
        const blocked = s.status === "blocked";
        const current = !done && !blocked && steps.slice(0, i).every((x) => x.status === "completed");
        return (
          <li key={s.key} aria-current={current ? "step" : undefined} className="flex items-center gap-2 sm:block">
            <span className={cn("flex size-6 items-center justify-center rounded-full text-xs font-medium", done && "bg-brand text-brand-ink", current && "border-2 border-brand text-brand", blocked && "bg-[var(--critical)] text-white", !done && !current && !blocked && "bg-surface-2 text-ink-3")}>
              {done ? <Check className="size-3.5" aria-hidden /> : blocked ? <ShieldAlert className="size-3.5" aria-hidden /> : i + 1}
            </span>
            <span className={cn("text-xs sm:mt-1.5 sm:block", current ? "font-medium" : "text-ink-3")}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

interface Turn {
  role: "assistant" | "user";
  content: string;
}

interface Reply {
  session_id: string;
  status: string;
  message: string;
  question: { key: string; options: { value: string; label: string }[] } | null;
  suggested: string | null;
  progress: { answered: number; total: number };
  profile_id: string | null;
}

function RiskChat({ id, onDone }: { id: string; onDone: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [reply, setReply] = useState<Reply | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<Reply>(`/clients/${id}/risk/sessions`, { method: "POST" })
      .then((r) => {
        setReply(r);
        setTurns([{ role: "assistant", content: r.message }]);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, busy]);

  const send = async (value: string, shown: string) => {
    if (!reply || busy) return;
    setBusy(true);
    setError("");
    setTurns((t) => [...t, { role: "user", content: shown }]);
    try {
      const r = await api<Reply>(`/clients/${id}/risk/sessions/${reply.session_id}/reply`, { body: { text: value } });
      setReply(r);
      setTurns((t) => [...t, { role: "assistant", content: r.message }]);
      setText("");
      if (r.profile_id) onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) void send(text.trim(), text.trim());
  };

  return (
    <Card title="Risk conversation" icon={MessagesSquare} description={reply ? `Question ${Math.min(reply.progress.answered + 1, reply.progress.total)} of ${reply.progress.total}` : undefined}>
      <div aria-live="polite" className="max-h-80 space-y-2 overflow-y-auto">
        {turns.map((t, i) => (
          <p key={i} className={cn("w-fit max-w-[85%] rounded-lg px-3 py-2 text-sm", t.role === "assistant" ? "bg-surface-2" : "ml-auto bg-brand text-brand-ink")}>{t.content}</p>
        ))}
        {busy && (
          <p role="status" className="flex w-fit items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-3">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Reading your answer
          </p>
        )}
        <div ref={end} />
      </div>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      {reply?.question && (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            {reply.question.options.map((o) => (
              <button key={o.value} disabled={busy} onClick={() => send(o.value, o.label)} aria-pressed={reply.suggested === o.value} className={cn("rounded-full border px-3 py-1.5 text-[13px] disabled:opacity-50", reply.suggested === o.value ? "border-brand bg-brand text-brand-ink hover:opacity-90" : "border-line bg-surface hover:bg-surface-2")}>{o.label}</button>
            ))}
          </div>
          <form onSubmit={submit} className="mt-3 flex gap-2">
            <input aria-label="Your answer" className={inputClass} value={text} onChange={(e) => setText(e.target.value)} placeholder="Or answer in your own words" />
            <Button type="submit" aria-label="Send" disabled={busy || !text.trim()}><Send className="size-4" aria-hidden /></Button>
          </form>
        </>
      )}
    </Card>
  );
}

function SignRisk({ id, profile, canSign, onDone }: { id: string; profile: NonNullable<ClientDetail["risk_profile"]>; canSign: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sign = async () => {
    setBusy(true);
    try {
      await api(`/clients/${id}/risk/profiles/${profile.id}/sign`, { method: "POST" });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const redo = async () => {
    setBusy(true);
    try {
      await api(`/clients/${id}/risk/profiles/${profile.id}/redo`, { method: "POST" });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title={`Your result: ${profile.category}`} icon={Gauge} description="Advice stays blocked until the client signs this">
      <p className="text-sm text-ink-2">{profile.rationale}</p>
      <h3 className="mt-4 text-sm font-medium">What we understood from you</h3>
      <dl className="mt-1 divide-y divide-line text-sm">
        {profile.answers.map((a) => (
          <div key={a.question} className="flex flex-wrap justify-between gap-x-4 py-1.5">
            <dt className="text-ink-2">{a.question}</dt>
            <dd className="font-medium">{a.answer}</dd>
          </div>
        ))}
      </dl>
      <table className="mt-4 w-full max-w-md text-sm">
        <caption className="sr-only">Allocation bands</caption>
        <thead><tr className="text-left text-xs text-ink-3"><th className="pb-1 font-medium">Asset class</th><th className="pb-1 text-right font-medium">Target</th><th className="pb-1 text-right font-medium">Permitted range</th></tr></thead>
        <tbody>
          {Object.entries(profile.bands).map(([k, b]) => (
            <tr key={k}><td className="py-0.5">{title(k)}</td><td className="tabular text-right">{b.target}%</td><td className="tabular text-right">{b.low}–{b.high}%</td></tr>
          ))}
        </tbody>
      </table>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <div className="mt-4">
        {canSign ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={sign} busy={busy}>This is right, sign my risk profile</Button>
            <Button variant="secondary" onClick={redo} disabled={busy}>Something is wrong, answer again</Button>
          </div>
        ) : <p className="text-sm text-ink-3">Waiting for the client to sign. An adviser cannot sign on their behalf.</p>}
      </div>
    </Card>
  );
}

function AgreementStep({ id, canDraft, onDone }: { id: string; canDraft: boolean; onDone: () => void }) {
  const [mode, setMode] = useState("aua");
  const [value, setValue] = useState("1");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState("");
  const draft = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblems([]);
    setError("");
    try {
      await api(`/clients/${id}/agreement`, { body: { fee_mode: mode, fee_value: Number(value), advance_months: 3 } });
      onDone();
    } catch (err) {
      const detail = (err as { detail?: { problems?: string[] } }).detail;
      if (detail?.problems) setProblems(detail.problems);
      else setError((err as Error).message);
      setBusy(false);
    }
  };
  if (!canDraft) return <Card title="Advisory agreement"><p className="text-sm text-ink-2">Your adviser is preparing your agreement. You will be able to sign it here.</p></Card>;
  return (
    <Card title="Fee terms" icon={Receipt} description="The Agreement Agent validates fees against the rule pack, then drafts the agreement with the AI disclosure">
      <form onSubmit={draft} className="grid max-w-lg gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label="Fee mode">
          <select className={inputClass} value={mode} onChange={(e) => { setMode(e.target.value); setValue(e.target.value === "aua" ? "1" : "100000"); }}>
            <option value="aua">Percent of assets</option>
            <option value="flat">Fixed fee</option>
          </select>
        </Field>
        <Field label={mode === "aua" ? "Percent per year" : "Rupees per year"}>
          <input className={inputClass} type="number" min="0" step="any" required value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Button type="submit" busy={busy}>Draft and send</Button>
      </form>
      {problems.length > 0 && <div className="mt-3"><ErrorNote message={problems.join(" ")} /></div>}
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
    </Card>
  );
}

function EsignStep({ id, agreement, canSign, onDone }: { id: string; agreement: ClientDetail["agreement"]; canSign: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sign = async () => {
    setBusy(true);
    try {
      await api(`/clients/${id}/agreement/esign`, { method: "POST" });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title="Sign your agreement" icon={Signature} description={`Aadhaar eSign, simulated in this sandbox. Reference ${agreement?.esign_ref}`} action={<Badge tone="info">Includes AI disclosure</Badge>}>
      <pre className="mono max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-xs leading-relaxed">{agreement?.body}</pre>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <div className="mt-4">
        {canSign ? <Button onClick={sign} busy={busy}>eSign agreement</Button> : <p className="text-sm text-ink-3">Waiting for the client to sign.</p>}
      </div>
    </Card>
  );
}

/** For an account opened with demo mode off: move it into demo mode, so identity verification cannot stall. */
function SwitchToDemo({ id, client, onDone }: { id: string; client: ClientDetail["client"]; onDone: () => void }) {
  const [gender, setGender] = useState(client.gender ?? "");
  const [address, setAddress] = useState(client.address ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = !client.gender || !client.address;
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/clients/${id}/kyc/demo`, { body: { gender, address: address.trim() } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card className="mb-4 border-[var(--warning)]" title="Demo mode is off for this account" description="A check that fails or cannot run sends this file to a compliance officer, and onboarding waits. Demo mode starts identity verification again with simulated record checks that pass. The photo and video check stay real. It is not a real verification.">
      <form onSubmit={go} className="flex flex-wrap items-end gap-3">
        {ask && (
          <>
            <Field label="Gender">
              <select className={inputClass} required value={gender} onChange={(e) => setGender(e.target.value)}>
                <option value="">Choose</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option>
              </select>
            </Field>
            <div className="min-w-56 flex-1"><Field label="Address"><input className={inputClass} required minLength={5} maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} /></Field></div>
          </>
        )}
        <Button type="submit" busy={busy}>Switch this account to demo mode</Button>
      </form>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
    </Card>
  );
}

interface Durable {
  engine: "temporal" | "database";
  workflow_id: string;
  reminder_after_minutes: number;
  ui_url: string | null;
  state: { status: string; current_step: string; reminders_sent: number; stalled: boolean; execution_status: string } | null;
}

function DurableCard({ id, step, labels }: { id: string; step?: string; labels: Record<string, string> }) {
  const { data } = useApi<Durable>(`/clients/${id}/onboarding/durable?s=${step ?? ""}`);
  if (!data || data.engine !== "temporal" || !data.state) return null;
  const days = data.reminder_after_minutes / 1440;
  const wait = days >= 1 ? `${+days.toFixed(1)} days` : `${Math.round(data.reminder_after_minutes)} minutes`;
  return (
    <Card className="mt-4" title="Durable workflow" icon={Workflow} description={`Temporal.io follows this onboarding across days. If the client is quiet for ${wait}, it sends a reminder; after several, it alerts the adviser.`}
      action={<Badge tone={data.state.stalled ? "serious" : "info"}>{data.state.stalled ? "Stalled" : title(data.state.execution_status.toLowerCase())}</Badge>}>
      <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 text-sm">
        <dt className="text-ink-3">Workflow</dt><dd className="mono text-xs">{data.workflow_id}</dd>
        <dt className="text-ink-3">Waiting at</dt><dd>{labels[data.state.current_step] ?? title(data.state.current_step)}</dd>
        <dt className="text-ink-3">Reminders sent</dt><dd>{data.state.reminders_sent}</dd>
      </dl>
      {data.ui_url && <a href={data.ui_url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm font-medium text-brand hover:underline">Open in Temporal</a>}
    </Card>
  );
}

export default function OnboardingPage() {
  const id = useQueryParam("id");
  const { data, error, reload } = useApi<ClientDetail>(id ? `/clients/${id}` : null);
  const [started, setStarted] = useState(false);
  const isClient = getUser()?.role === "client";
  const { offered } = useDemoMode();
  const router = useRouter();
  const finished = data?.onboarding?.status === "completed";

  // Onboarding done: the full portal opens, so the menu has to be read again.
  useEffect(() => {
    if (finished && isClient) window.dispatchEvent(new Event(SESSION_CHANGED));
  }, [finished, isClient]);

  useEffect(() => {
    if (!id || !data || data.onboarding?.status === "completed" || data.onboarding?.current_step !== undefined && data.onboarding.current_step !== "segregation" || started) return;
    setStarted(true);
    api(`/clients/${id}/onboarding`, { method: "POST" }).then(reload).catch(() => undefined);
  }, [id, data, started, reload]);

  if (error) return <ErrorNote message={error} />;
  if (!data || !id) return <Loading />;
  const ob = data.onboarding;

  return (
    <>
      <PageHeader title={`Onboarding: ${data.client.name}`} subtitle="Steps run strictly in order, and progress is saved between visits." action={ob && <StatusBadge status={ob.status} />} />
      {data.client.demo && (
        <DemoNotice>
          <strong>Demo account.</strong> Identity record checks here run on simulated results and pass, and the agreement is drafted
          from the standard fee without an adviser. The photo and video check are real: you must be in front of the camera.
          This is not a real KYC verification.
        </DemoNotice>
      )}
      {offered && isClient && !data.client.demo && ob?.status === "running" && ob.current_step === "kyc" && <SwitchToDemo id={id} client={data.client} onDone={reload} />}
      {ob && <Card className="mb-4"><Stepper steps={ob.steps} /></Card>}
      {ob?.status === "failed" && <ErrorNote message={`Blocked: ${ob.blocked_reason}`} />}
      {ob?.status === "completed" && (
        <Card title="Advisory is active" icon={BadgeCheck} className="border-[color-mix(in_srgb,var(--good-ink)_30%,transparent)]">
          <p className="text-sm text-ink-2">Identity is verified, the risk profile and agreement are signed, and every step is on the audit ledger.</p>
          {isClient && <Button className="mt-4 mb-2" onClick={() => router.push("/onboarding/adviser/")}>Next: choose your adviser</Button>}
        </Card>
      )}
      {/* Advisers are chosen after set-up; the one exception is an agreement waiting for an adviser's fee terms. */}
      {isClient && ob?.status === "running" && ob.current_step === "agreement" && <AdviserDuringSetup />}
      {ob?.status === "running" && ob.current_step === "kyc" && <KycWizard key={String(!!data.client.demo)} id={id} clientName={data.client.name} category={data.client.category} demo={!!data.client.demo} onDone={reload} />}
      {ob?.status === "running" && ob.current_step === "risk_profile" && <RiskChat id={id} onDone={reload} />}
      {ob?.status === "running" && ob.current_step === "risk_signoff" && data.risk_profile && <SignRisk id={id} profile={data.risk_profile} canSign={isClient} onDone={reload} />}
      {ob?.status === "running" && ob.current_step === "agreement" && <AgreementStep id={id} canDraft={!isClient} onDone={reload} />}
      {ob?.status === "running" && ob.current_step === "esign" && <EsignStep id={id} agreement={data.agreement} canSign={isClient} onDone={reload} />}
      {!isClient && <DurableCard id={id} step={ob?.current_step} labels={Object.fromEntries((ob?.steps ?? []).map((x) => [x.key, x.label]))} />}
    </>
  );
}
