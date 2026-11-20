"use client";
import { FlaskConical, Landmark, Link2, ScrollText } from "lucide-react";
import { Fragment, useState } from "react";
import { Badge, Button, Card, ErrorNote, Loading, PageHeader, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime } from "@/lib/utils";

interface Event {
  seq: number;
  ts: string;
  actor: string;
  agent: string;
  action: string;
  subject: string;
  payload: string;
  hash: string;
}

interface AnchorResult {
  configured: boolean;
  backend: string | null;
  checkpoints: number;
  anchored: number;
  missing: string[];
  mismatched: string[];
  bad_signatures: string[];
  valid: boolean;
  recent?: { checkpoint_id: string; reference: string; at: string; signature: string }[];
}

function AnchorCard({ result }: { result: AnchorResult }) {
  if (!result.configured) {
    return <Card className="mb-4" title="Outside record" icon={Landmark}><p className="text-sm text-ink-2">No witness or S3 Object Lock bucket is configured, so checkpoints are kept only in this database.</p></Card>;
  }
  const where = result.backend === "witness" ? "independent witness service (signed receipts)" : "S3 Object Lock bucket (write once)";
  return (
    <Card className="mb-4" title="Outside record" icon={Landmark} description={`Each checkpoint root is also held by an ${where}, beyond the reach of anyone administering this database.`}
      action={result.valid ? <Badge tone="good">Matches</Badge> : <Badge tone="critical">Rewrite detected</Badge>}>
      <p className="text-sm text-ink-2">
        {result.anchored} of {result.checkpoints} checkpoints match the outside record.
        {result.mismatched.length > 0 && ` ${result.mismatched.length} were changed in this database after they were recorded.`}
        {result.bad_signatures.length > 0 && ` ${result.bad_signatures.length} receipts have invalid signatures.`}
        {result.missing.length > 0 && ` ${result.missing.length} not recorded yet.`}
      </p>
      {!!result.recent?.length && (
        <ul className="mt-3 space-y-1 text-xs text-ink-3">
          {result.recent.map((r) => <li key={r.checkpoint_id} className="mono">{r.reference} · {dateTime(r.at)}{r.signature && ` · sig ${r.signature}…`}</li>)}
        </ul>
      )}
    </Card>
  );
}

export default function AuditPage() {
  const [filter, setFilter] = useState("");
  const { data, error, loading, reload } = useApi<{ total: number; events: Event[] }>(`/audit/events?limit=60${filter ? `&action=${filter}` : ""}`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [verify, setVerify] = useState<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [tamper, setTamper] = useState<any>(null);
  const [anchors, setAnchors] = useState<AnchorResult | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState("");

  const run = async (name: string, task: () => Promise<void>) => {
    setBusy(name);
    try {
      await task();
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <PageHeader
        title="Audit ledger"
        subtitle="Every prompt, analysis step, signature and order, chained by SHA-256. The database rejects edits and deletions."
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => run("seal", async () => { await api("/audit/checkpoints", { method: "POST" }); await reload(); })} busy={busy === "seal"}>Seal checkpoint</Button>
            <Button variant="secondary" onClick={() => run("tamper", async () => setTamper(await api("/audit/tamper-demo", { method: "POST" })))} busy={busy === "tamper"}>Simulate tampering</Button>
            <Button variant="secondary" onClick={() => run("anchors", async () => setAnchors(await api("/audit/anchors")))} busy={busy === "anchors"}>Check outside record</Button>
            <Button onClick={() => run("verify", async () => setVerify(await api("/audit/verify")))} busy={busy === "verify"}>Verify chain</Button>
          </div>
        }
      />
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}

      {anchors && <AnchorCard result={anchors} />}
      {(verify || tamper) && (
        <div className="mb-4 grid gap-3 md:grid-cols-2">
          {verify && (
            <Card title="Chain verification" icon={Link2} action={verify.valid ? <Badge tone="good">Intact</Badge> : <Badge tone="critical">Broken</Badge>}>
              <p className="text-sm text-ink-2">{verify.checked} events recomputed. Checkpoints matching: {verify.checkpoints?.count ?? 0}.</p>
              {verify.head && <p className="mono mt-1 break-all text-xs text-ink-3">Head {verify.head}</p>}
            </Card>
          )}
          {tamper && (
            <Card title="Tampering test" icon={FlaskConical} action={tamper.detected ? <Badge tone="good">Detected</Badge> : <Badge tone="critical">Missed</Badge>}>
              <p className="text-sm text-ink-2">Changed event #{tamper.altered_seq} ({tamper.altered_action}) in a throwaway copy. Verification stopped at #{tamper.verification?.broken_at_seq}: {tamper.verification?.reason}.</p>
              <p className="mt-1 text-xs text-ink-3">The real ledger was not touched.</p>
            </Card>
          )}
        </div>
      )}

      <Card title={`${data?.total ?? 0} events`} icon={ScrollText} action={
        <select aria-label="Filter by action" value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded-lg border border-line bg-surface px-2 py-1 text-sm">
          <option value="">All actions</option>
          <option value="llm.">LLM calls</option>
          <option value="risk.">Risk</option>
          <option value="proposal.">Proposals</option>
          <option value="gate.">Gatekeeper</option>
          <option value="orders.">Orders</option>
          <option value="invoice.">Invoices</option>
          <option value="grievance.">Grievances</option>
        </select>
      }>
        <Table head={["#", "When", "Action", "Actor", "Hash"]} align={["right", "left", "left", "left", "left"]}>
          {(data?.events ?? []).map((e) => (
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
                  <td colSpan={5} className="bg-surface-2 px-5 py-3"><pre className="mono max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{e.payload}</pre></td>
                </tr>
              )}
            </Fragment>
          ))}
        </Table>
      </Card>
    </>
  );
}
