"use client";
import { MailPlus, UserRoundX } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageState } from "@/components/advisory";
import { SandboxMail } from "@/components/auth";
import { Badge, Button, Card, Empty, ErrorNote, Field, Notice, PageHeader, Table, Td, inputClass } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, title } from "@/lib/utils";

interface Invitation { id: string; email: string; name: string; role: string; status: string; expires_at: string; created_at: string }
interface Application {
  id: string; name: string; email: string; status: string; nism_xa: string; nism_xb: string; experience_years: number;
  created_at: string; decided_by: string; simulated: boolean; decision_note: string;
}

function Applications() {
  const { data, error, status, loading, reload } = useApi<Application[]>("/firm/adviser-applications");
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const decide = async (id: string, what: "approve" | "reject") => {
    setBusy(id + what);
    setFail("");
    try {
      await api(`/firm/adviser-applications/${id}/${what}`, { body: { note } });
      setRejecting(null);
      setNote("");
      await reload();
    } catch (err) {
      setFail((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <Card title="Adviser applications" description="People who applied to join. They cannot sign in until you approve them. NISM numbers are as entered and not checked with NISM in the sandbox." className="mb-6">
      <PageState loading={loading} error={error} status={status}>
        {data?.length === 0 ? <Empty>No applications yet.</Empty> : (
          <ul className="divide-y divide-line pb-2">
            {data?.map((a) => (
              <li key={a.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{a.name} <span className="font-normal text-ink-3">· {a.email}</span></p>
                    <p className="text-ink-3">NISM X-A {a.nism_xa} · X-B {a.nism_xb} · {a.experience_years} years · applied {dateTime(a.created_at)}</p>
                    {a.status !== "pending" && <p className="text-xs text-ink-3">{title(a.status)} by {a.decided_by}{a.decision_note ? `: ${a.decision_note}` : ""}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={a.status === "approved" ? "good" : a.status === "pending" ? "warning" : "neutral"}>{a.simulated ? "Approved (simulated)" : title(a.status)}</Badge>
                    {a.status === "pending" && (
                      <>
                        <Button size="sm" busy={busy === a.id + "approve"} onClick={() => decide(a.id, "approve")}>Approve</Button>
                        <Button size="sm" variant="ghost" onClick={() => { setRejecting(a.id); setNote(""); }}>Reject</Button>
                      </>
                    )}
                  </div>
                </div>
                {rejecting === a.id && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <label htmlFor={`reject-${a.id}`} className="sr-only">Reason</label>
                    <input id={`reject-${a.id}`} className={`${inputClass} min-w-[220px] flex-1`} placeholder="Reason, shown to the applicant" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                    <Button size="sm" variant="danger" disabled={note.trim().length < 3} busy={busy === a.id + "reject"} onClick={() => decide(a.id, "reject")}>Reject</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {fail && <ErrorNote message={fail} />}
      </PageState>
    </Card>
  );
}

const TONE: Record<string, "good" | "warning" | "neutral"> = { accepted: "good", pending: "warning", revoked: "neutral", expired: "neutral" };

export default function TeamPage() {
  const { data, error, status, loading, reload } = useApi<Invitation[]>("/firm/invitations");
  const [form, setForm] = useState({ name: "", email: "", role: "adviser" });
  const [busy, setBusy] = useState("");
  const [fail, setFail] = useState("");
  const [note, setNote] = useState("");
  const [mail, setMail] = useState<{ to: string; subject?: string; body: string } | null>(null);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("invite");
    setFail("");
    setMail(null);
    try {
      const r = await api<Invitation & { sandbox_message?: { to: string; subject?: string; body: string } }>("/firm/invitations", { body: form });
      setNote(`Invitation sent to ${r.email}. It works for 7 days.`);
      setMail(r.sandbox_message ?? null);
      setForm({ name: "", email: "", role: "adviser" });
      await reload();
    } catch (err) {
      setFail((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const revoke = async (id: string) => {
    setBusy(id);
    setFail("");
    try {
      await api(`/firm/invitations/${id}`, { method: "DELETE" });
      await reload();
    } catch (err) {
      setFail((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <PageHeader title="Team" subtitle="Advisers join your firm by applying and being approved, or by invitation. Client sign-up never grants staff access." />
      {note && <Notice tone="good">{note}</Notice>}
      {mail && <div className="mb-4"><SandboxMail message={mail} /></div>}
      <Applications />
      <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
        <Card title="Invite someone" icon={MailPlus}>
          <form onSubmit={invite} className="space-y-3 pb-4">
            <Field label="Full name"><input className={inputClass} required minLength={2} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Work email"><input className={inputClass} type="email" required maxLength={200} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Role">
              <select className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="adviser">Adviser</option>
                <option value="compliance">Compliance officer</option>
              </select>
            </Field>
            {fail && <ErrorNote message={fail} />}
            <Button type="submit" busy={busy === "invite"} className="w-full">Send invitation</Button>
          </form>
        </Card>
        <PageState loading={loading} error={error} status={status}>
          <Card flush>
            {data?.length === 0 ? <Empty>No invitations yet.</Empty> : (
              <Table head={["Person", "Role", "Status", "Sent", ""]} minWidth={620}>
                {data?.map((i) => (
                  <tr key={i.id}>
                    <Td><p className="font-medium">{i.name}</p><p className="text-xs text-ink-3">{i.email}</p></Td>
                    <Td>{title(i.role)}</Td>
                    <Td><Badge tone={TONE[i.status] ?? "neutral"}>{title(i.status)}</Badge></Td>
                    <Td className="whitespace-nowrap text-ink-2">{dateTime(i.created_at)}</Td>
                    <Td right>{i.status === "pending" && <Button size="sm" variant="ghost" icon={UserRoundX} busy={busy === i.id} onClick={() => revoke(i.id)}>Revoke</Button>}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </PageState>
      </div>
    </>
  );
}
