"use client";
import { Check, Eye, Handshake, Hourglass, Send, Users, X } from "lucide-react";
import { useState } from "react";
import { AssignmentBadge, type Assignment } from "@/components/advisory";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Notice, inputClass } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { cn, dateTime, day } from "@/lib/utils";

export interface MyAdvisor { active: Assignment | null; requests: Assignment[]; declined: Assignment[]; history: Assignment[]; ever_asked: boolean; will_see: string[] }

/** Set when a client goes on to the dashboard because no adviser was taking clients, so the dashboard does not send them back. */
export const ADVISER_STEP_PASSED = "advisly:adviser-step-passed";

/** One adviser as a client sees them in the list. */
export interface AdviserListing {
  id: string;
  name: string;
  firm: string;
  sebi_reg_no: string;
  clients: number;
  experience_years: number | null;
  on_advisly_since: string;
  my_request: { id: string; status: string } | null;
}

/** "Request sent" stops being news once the adviser has answered. */
export const currentNote = (note: string, my: MyAdvisor) => !!note && !(note.startsWith("Request sent") && my.requests.length === 0);

const clientsLabel = (n: number) => (n === 0 ? "No clients yet" : n === 1 ? "1 client" : `${n} clients`);

export function WillSee({ items, active }: { items: string[]; active?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-surface-2/60 p-3 text-sm">
      <p className="flex items-center gap-1.5 font-medium"><Eye className="size-4 text-ink-3" aria-hidden />{active ? "What your adviser can see" : "If they accept, they will see"}</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-2">{items.map((i) => <li key={i}>{i}</li>)}</ul>
      <p className="mt-2 text-xs text-ink-3">You can end the relationship at any time. Their access stops at once; advice they sent you stays in your Advice inbox.</p>
    </div>
  );
}

/** The request the client sent and is waiting on, with a way to take it back. */
export function WaitingRequest({ a, onDone }: { a: Assignment; onDone: (note: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/assignments/${a.id}/cancel`, { method: "POST" });
      onDone(`You cancelled your request to ${a.adviser.name}. You can choose another adviser.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title={`Waiting for ${a.adviser.name} to reply`} icon={Hourglass} className="border-brand-line">
      <div className="space-y-3 pb-3">
        <div className="flex items-center gap-3">
          <Avatar name={a.adviser.name} />
          <p className="text-sm text-ink-2">{a.adviser.firm} · SEBI {a.adviser.sebi_reg_no} · asked {dateTime(a.requested_at)}</p>
        </div>
        {a.message && <blockquote className="border-l-2 border-line pl-3 text-sm text-ink-2">{a.message}</blockquote>}
        <p className="text-sm text-ink-3">We will let you know when they answer. To ask someone else, cancel this request first.</p>
        <Button variant="secondary" size="sm" icon={X} busy={busy} onClick={cancel}>Cancel request</Button>
        {error && <ErrorNote message={error} />}
      </div>
    </Card>
  );
}

function AdviserRow({ a, willSee, canAsk, onDone }: { a: AdviserListing; willSee: string[]; canAsk: boolean; onDone: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/advisers/${a.id}/request`, { body: { message } });
      onDone(`Request sent to ${a.name}. You will hear back once they reply.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const status = a.my_request?.status;
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={a.name} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{a.name}</p>
          <p className="text-sm text-ink-3">{a.firm} · SEBI {a.sebi_reg_no}</p>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2">
            <span className="inline-flex items-center gap-1.5"><Users className="size-3.5 text-ink-3" aria-hidden />Advising {clientsLabel(a.clients).toLowerCase()}</span>
            <span>{a.experience_years != null ? `${a.experience_years} years' experience` : `On Advisly since ${day(a.on_advisly_since)}`}</span>
          </p>
        </div>
        {status === "active" ? <Badge tone="good">Your adviser</Badge>
          : status === "requested" ? <Badge tone="warning">Request sent</Badge>
          : !open && <Button size="sm" disabled={!canAsk} onClick={() => setOpen(true)}>Ask to be my adviser</Button>}
      </div>
      {open && (
        <div className="mt-3 space-y-3 rounded-lg border border-line p-3">
          <div>
            <label htmlFor={`msg-${a.id}`} className="text-sm font-medium">A note for {a.name.split(" ")[0]} <span className="font-normal text-ink-3">(optional)</span></label>
            <textarea id={`msg-${a.id}`} rows={3} maxLength={600} value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder="What you would like help with, for example retirement planning or your children's education."
              className={cn(inputClass, "mt-1 h-auto py-2")} />
          </div>
          <WillSee items={willSee} />
          <div className="flex gap-2">
            <Button icon={Send} busy={busy} onClick={send}>Send request</Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Not now</Button>
          </div>
          {error && <ErrorNote message={error} />}
        </div>
      )}
    </li>
  );
}

/** Every adviser at the firm, with how many clients each advises now. The client picks one and asks. */
export function ChooseAdviser({ my, onDone }: { my: MyAdvisor; onDone: (note: string) => void }) {
  const { data, error, reload } = useApi<AdviserListing[]>("/advisers", { live: true });
  const canAsk = !my.active && my.requests.length === 0;
  const done = (note: string) => {
    void reload();
    onDone(note);
  };
  return (
    <Card title="Choose your adviser" icon={Handshake}
      description={canAsk ? "Every adviser here is SEBI-registered with this firm. Ask one to take you on; they accept or decline."
        : my.active ? "To move to another adviser, end your current relationship first." : "You can ask one adviser at a time."}>
      {error && <ErrorNote message={error} />}
      {data && data.length === 0 && <Empty icon={Users}>No advisers are taking clients at the moment.</Empty>}
      {data && data.length > 0 && (
        <ul className="divide-y divide-line">
          {data.map((a) => <AdviserRow key={a.id} a={a} willSee={my.will_see} canAsk={canAsk} onDone={done} />)}
        </ul>
      )}
    </Card>
  );
}

/** The most recent "no", shown only while the client has no adviser and no request out. */
export function LatestDecline({ my }: { my: MyAdvisor }) {
  const last = my.declined[0];
  if (!last || my.active || my.requests.length) return null;
  return (
    <p className="rounded-lg border border-line bg-surface-2/60 px-3.5 py-2.5 text-sm text-ink-2">
      {last.adviser.name} could not take you on{last.end_reason ? `: “${last.end_reason}”` : "."} Choose another adviser below.
    </p>
  );
}

/**
 * Clients choose their adviser after set-up. This shows on the set-up screen only when the agreement is waiting
 * for an adviser to set the fee, because without one nobody can draft it.
 */
export function AdviserDuringSetup() {
  const { data, reload } = useApi<MyAdvisor>("/me/advisor", { live: true });
  const [note, setNote] = useState("");
  if (!data) return null;
  const done = (n: string) => {
    setNote(n);
    void reload();
  };
  return (
    <section className="mb-4 space-y-3">
      {currentNote(note, data) && <Notice tone="good">{note}</Notice>}
      {data.active ? (
        <Card title="Your adviser" icon={Handshake}>
          <div className="flex items-center gap-3 pb-3">
            <Avatar name={data.active.adviser.name} />
            <p className="text-sm"><span className="font-medium">{data.active.adviser.name}</span> · {data.active.adviser.firm} will set your fee and draft your agreement.</p>
          </div>
        </Card>
      ) : data.requests[0] ? (
        <WaitingRequest a={data.requests[0]} onDone={done} />
      ) : (
        <>
          <Notice>Your agreement needs an adviser to set your fee. Choose your adviser now so they can draft it.</Notice>
          <LatestDecline my={data} />
          <ChooseAdviser my={data} onDone={done} />
        </>
      )}
    </section>
  );
}

/** A client's request, as the adviser sees it, with Accept and Decline. */
export function IncomingRequest({ a, onDone, compact }: { a: Assignment; onDone: (note: string) => void; compact?: boolean }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const name = a.client?.display_name ?? "This client";
  const act = async (what: "accept" | "decline") => {
    setBusy(what);
    setError("");
    try {
      await api(`/assignments/${a.id}/${what}`, what === "accept" ? { method: "POST" } : { body: { reason } });
      onDone(what === "accept" ? `${name} is now your client.` : `You declined ${name}'s request.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  return (
    <div className={cn("space-y-2", compact ? "py-3" : "py-4")}>
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={name} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{name}</p>
          <p className="text-sm text-ink-3">{a.client?.stage} · asked {dateTime(a.requested_at)}{a.stale ? " · waiting more than 3 days" : ""}</p>
        </div>
        {a.status !== "requested" ? <AssignmentBadge status={a.status} /> : !declining && (
          <div className="flex gap-2">
            <Button size="sm" icon={Check} busy={busy === "accept"} disabled={!!busy} onClick={() => act("accept")}>Accept</Button>
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setDeclining(true)}>Decline</Button>
          </div>
        )}
      </div>
      {a.message && <blockquote className="border-l-2 border-line pl-3 text-sm text-ink-2">{a.message}</blockquote>}
      {a.status === "requested" && !compact && (
        <p className="text-xs text-ink-3">You see their name and set-up stage now. Their holdings, money plan and risk profile open once you accept.</p>
      )}
      {declining && (
        <div className="rounded-lg border border-line p-3">
          <label htmlFor={`why-${a.id}`} className="text-sm font-medium">Reason for the client <span className="font-normal text-ink-3">(optional)</span></label>
          <input id={`why-${a.id}`} className={cn(inputClass, "mt-1")} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="For example, my client book is full this quarter." />
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="danger" busy={busy === "decline"} onClick={() => act("decline")}>Decline request</Button>
            <Button size="sm" variant="ghost" onClick={() => setDeclining(false)} disabled={!!busy}>Back</Button>
          </div>
        </div>
      )}
      {a.status !== "requested" && a.end_reason && <p className="text-sm text-ink-3">{a.end_reason}</p>}
      {error && <ErrorNote message={error} />}
    </div>
  );
}
