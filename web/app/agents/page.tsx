"use client";
import { History, X } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, ErrorNote, Loading, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime, title } from "@/lib/utils";

interface Agent {
  key: string;
  title: string;
  module: string;
  purpose: string;
  authority: string;
  uses_llm: boolean;
  deterministic_core: string;
  runs: number;
  last_run: string | null;
}

interface Run {
  id: string;
  agent: string;
  trigger: string;
  status: string;
  llm_mode: string;
  duration_ms: number;
  started_at: string;
  steps: number;
}

interface Trace extends Run {
  trace: { name: string; detail: string; at?: string }[];
  input_tokens: number;
  output_tokens: number;
}

const AUTHORITY: Record<string, { label: string; tone: "good" | "warning" | "critical" | "info" }> = {
  autonomous: { label: "Acts alone", tone: "info" },
  human_approval: { label: "Adviser approves", tone: "warning" },
  client_signoff: { label: "Client signs", tone: "warning" },
  hard_gate: { label: "Hard gate", tone: "critical" },
};

const RUNNABLE = new Set(["orchestrator", "research", "rebalancer", "tax_harvester", "fee_billing", "grievance", "sentinel"]);
const MODULES = ["Orchestration", "Onboarding", "Advisory", "Execution", "Compliance"];

export default function AgentsPage() {
  const { data: agents, error, reload } = useApi<Agent[]>("/agents");
  const { data: runs, reload: reloadRuns } = useApi<Run[]>("/agents/runs?limit=30");
  const [busy, setBusy] = useState("");
  const [trace, setTrace] = useState<Trace | null>(null);
  const [runError, setRunError] = useState("");

  const run = async (key: string) => {
    setBusy(key);
    setRunError("");
    try {
      await api(`/agents/${key}/run`, { method: "POST" });
      await Promise.all([reload(), reloadRuns()]);
    } catch (e) {
      setRunError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  if (error) return <ErrorNote message={error} />;
  if (!agents) return <Loading />;

  return (
    <>
      <PageHeader title="Agents" subtitle={`${agents.length} agents. Each states what it may do alone and which part of its work is fixed rules. Models never set a regulatory number.`} />
      {runError && <div className="mb-4"><ErrorNote message={runError} /></div>}
      <div className="space-y-6">
        {MODULES.map((module) => (
          <section key={module} aria-label={module}>
            <h2 className="mb-2 text-sm font-semibold text-ink-2">{module}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {agents.filter((a) => a.module === module).map((a) => (
                <article key={a.key} className="flex flex-col rounded-lg border border-line bg-surface p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold">{a.title}</h3>
                    <Badge tone={AUTHORITY[a.authority].tone}>{AUTHORITY[a.authority].label}</Badge>
                  </div>
                  <p className="mt-1.5 flex-1 text-[13px] text-ink-2">{a.purpose}</p>
                  <dl className="mt-3 space-y-0.5 text-xs">
                    <div className="flex justify-between gap-2"><dt className="text-ink-3">Fixed rules</dt><dd className="text-right">{a.deterministic_core}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-ink-3">Uses a model</dt><dd>{a.uses_llm ? "Yes" : "No"}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-ink-3">Runs</dt><dd className="tabular">{a.runs}</dd></div>
                  </dl>
                  {RUNNABLE.has(a.key) && <Button variant="secondary" className="mt-3" onClick={() => run(a.key)} busy={busy === a.key} disabled={!!busy}>Run now</Button>}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      <Card className="mt-6" title="Recent runs" icon={History} description="Open a run to see each step it took">
        <Table head={["Agent", "Trigger", "AI mode", "Time", "Started", "Status"]} align={["left", "left", "left", "right", "left", "left"]}>
          {(runs ?? []).map((r) => (
            <tr key={r.id}>
              <Td><button className="font-medium hover:underline" onClick={() => api<Trace>(`/agents/runs/${r.id}`).then(setTrace)}>{title(r.agent)}</button></Td>
              <Td className="text-ink-2">{r.trigger}</Td>
              <Td className="text-ink-2">{r.llm_mode}</Td>
              <Td right>{r.duration_ms} ms</Td>
              <Td className="whitespace-nowrap text-ink-3">{dateTime(r.started_at)}</Td>
              <Td><StatusBadge status={r.status} /></Td>
            </tr>
          ))}
        </Table>
      </Card>

      {trace && (
        <div role="dialog" aria-modal="true" aria-label="Run trace" className="fixed inset-0 z-20 flex justify-end bg-black/30" onClick={() => setTrace(null)}>
          <div className="h-full w-full max-w-md overflow-y-auto bg-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{title(trace.agent)}</h2>
              <button aria-label="Close" onClick={() => setTrace(null)} className="rounded-lg p-1.5 hover:bg-surface-2"><X className="size-4" /></button>
            </div>
            <p className="mb-3 text-[13px] text-ink-3">{trace.duration_ms} ms · {trace.llm_mode} · {trace.input_tokens + trace.output_tokens} tokens</p>
            <ol className="space-y-2.5 border-l border-line pl-4 text-sm">
              {trace.trace.map((s, i) => (
                <li key={i}>
                  <p className="font-medium">{title(s.name)}</p>
                  {s.detail && <p className="text-[13px] text-ink-2">{s.detail}</p>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </>
  );
}
