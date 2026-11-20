"use client";
import { Download, Link2, ScrollText } from "lucide-react";
import { Fragment, useState } from "react";
import { PageState, type ClientCard } from "@/components/advisory";
import { Badge, Button, Card, Empty, ErrorNote, PageHeader, Table, Td } from "@/components/ui";
import { api, useApi, useQueryParam } from "@/lib/api";
import { dateTime } from "@/lib/utils";

interface Event { seq: number; ts: string; actor: string; agent: string; action: string; subject: string; payload: string; prev_hash: string; hash: string }
interface Verify { valid: boolean; checked: number; head: string; broken_at_seq: number | null; reason: string | null; entries_in_scope: number }

const FILTERS: [string, string][] = [
  ["", "All actions"], ["llm.", "AI prompts and answers"], ["agent.", "Agent steps"], ["risk.", "Risk profile"], ["agreement.", "Agreement"],
  ["proposal.", "Recommendations"], ["recommendation.", "Published advice"], ["gate.", "Safety checks"], ["orders.", "Orders"],
  ["invoice.", "Invoices"], ["grievance.", "Grievances"], ["rebalance.", "Portfolio checks"], ["tax_harvest.", "Tax-loss scans"],
];
const selectClass = "rounded-lg border border-line bg-surface px-2 py-1.5 text-sm";

export default function AdvisorAudit() {
  const preset = useQueryParam("client") ?? "";
  const [chosen, setChosen] = useState<string | null>(null);
  const client = chosen ?? preset;
  const [filter, setFilter] = useState("");
  const { data: clients } = useApi<ClientCard[]>("/advisor/clients");
  const query = `limit=100${client ? `&client_id=${client}` : ""}${filter ? `&action=${filter}` : ""}`;
  const { data, error, status, loading } = useApi<{ total: number; events: Event[] }>(`/advisor/audit/events?${query}`);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const name = clients?.find((c) => c.id === client)?.name;

  const run = async (what: string, task: () => Promise<void>) => {
    setBusy(what);
    setProblem("");
    try {
      await task();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const check = () => run("verify", async () => setVerify(await api<Verify>(`/advisor/audit/verify${client ? `?client_id=${client}` : ""}`, { method: "POST" })));
  const download = () => run("export", async () => {
    const pack = await api(`/advisor/clients/${client}/audit/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `audit-trail-${(name ?? client).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  return (
    <>
      <PageHeader title="Audit ledger"
        subtitle="Every AI prompt, analysis step, signature, recommendation and order for your clients, chained by SHA-256. Nobody can edit or delete an entry, including you."
        action={
          <div className="flex flex-wrap gap-2">
            {client && <Button variant="secondary" icon={Download} onClick={download} busy={busy === "export"}>Download {name ? `${name.split(" ")[0]}'s` : "client"} trail</Button>}
            <Button icon={Link2} onClick={check} busy={busy === "verify"}>Verify chain</Button>
          </div>
        } />
      {problem && <div className="mb-4"><ErrorNote message={problem} /></div>}
      {verify && (
        <Card className="mb-4" title="Chain verification" icon={Link2} action={verify.valid ? <Badge tone="good">Intact</Badge> : <Badge tone="critical">Broken</Badge>}>
          <p className="pb-3 text-sm text-ink-2">
            {verify.valid
              ? `All ${verify.checked} entries in the firm's ledger were recomputed and every hash matches. ${verify.entries_in_scope} of them are about ${name ?? "your clients and your own actions"}, and none has been altered.`
              : `The chain breaks at entry #${verify.broken_at_seq}: ${verify.reason}. Tell the compliance officer.`}
            <span className="mono mt-1 block break-all text-xs text-ink-3">Head {verify.head}</span>
          </p>
        </Card>
      )}
      <PageState loading={loading && !data} error={error} status={status}>
        <Card title={`${data?.total ?? 0} entries${name ? ` for ${name}` : ""}`} icon={ScrollText} action={
          <div className="flex flex-wrap gap-2">
            <select aria-label="Client" value={client} onChange={(e) => { setChosen(e.target.value); setVerify(null); }} className={selectClass}>
              <option value="">All my clients and my actions</option>
              {(clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select aria-label="Filter by action" value={filter} onChange={(e) => setFilter(e.target.value)} className={selectClass}>
              {FILTERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
        }>
          {!data?.events.length ? <Empty icon={ScrollText}>No entries match.</Empty> : (
            <Table head={["#", "When", "Action", "By", "Hash"]} align={["right", "left", "left", "left", "left"]}>
              {data.events.map((e) => (
                <Fragment key={e.seq}>
                  <tr className="cursor-pointer hover:bg-surface-2" onClick={() => setOpen(open === e.seq ? null : e.seq)}>
                    <Td right>{e.seq}</Td>
                    <Td className="whitespace-nowrap text-ink-3">{dateTime(e.ts)}</Td>
                    <Td><button className="mono text-left text-xs hover:underline" aria-expanded={open === e.seq}>{e.action}</button></Td>
                    <Td className="text-xs text-ink-2">{e.agent || e.actor.split(":")[0]}</Td>
                    <Td className="mono text-xs text-ink-3">{e.hash.slice(0, 12)}…</Td>
                  </tr>
                  {open === e.seq && (
                    <tr>
                      <td colSpan={5} className="bg-surface-2 px-5 py-3">
                        <pre className="mono max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{e.payload}</pre>
                        <p className="mono mt-2 break-all text-[11px] text-ink-3">subject {e.subject || "-"} · actor {e.actor}<br />prev {e.prev_hash}<br />hash {e.hash}</p>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </Table>
          )}
          {data && data.total > data.events.length && <p className="pb-3 pt-3 text-xs text-ink-3">Showing the newest {data.events.length} of {data.total}. Choose a client and download the trail for all of them.</p>}
        </Card>
      </PageState>
      <p className="mt-4 text-xs text-ink-3">You see entries about clients who accepted you, and your own actions. The firm-wide ledger, checkpoints and the outside record are with the compliance officer. PAN and Aadhaar numbers are masked before anything is written.</p>
    </>
  );
}
