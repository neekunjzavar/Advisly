"use client";
import { Activity, Check, ClipboardCheck, Gauge, Loader2, PieChart, Play, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AllocationBar } from "@/components/charts";
import { Badge, Button, Card, Empty, ErrorNote, Loading, Notice, PageHeader, Person, Stat, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { count, dateTime, pct, rupees, rupeesShort, title } from "@/lib/utils";

interface Dashboard {
  aua: number;
  active_clients: number;
  onboarding_clients: number;
  pending_approval: number;
  awaiting_client: number;
  breached_clients: number;
  open_alerts: number;
  open_grievances: number;
  agent_runs: number;
  agents: number;
  allocation: Record<string, number>;
  clients: { id: string; name: string; value: number; category: string | null; breached: boolean; max_drift: number }[];
  recent_runs: { id: string; agent: string; status: string; started_at: string; trigger: string; llm_mode: string }[];
}

interface Run {
  id: string;
  agent: string;
  status: string;
  duration_ms: number;
  llm_mode: string;
}

const AGENT_NAMES: Record<string, string> = {
  orchestrator: "Supervisor",
  research: "Research & Valuation Agent",
  rebalancer: "Rebalancing Agent",
  tax_harvester: "Tax-Loss Harvesting Agent",
  client_comms: "Client Communications Agent",
  sentinel: "Compliance Sentinel",
};

function LiveAgents({ runs }: { runs: Run[] }) {
  return (
    <Card className="rise mb-4" title="Agents working" icon={Activity}>
      <ol aria-live="polite" className="space-y-1.5 text-sm">
        {runs.map((r) => (
          <li key={r.id} className="flex items-center gap-2">
            {r.status === "running" ? <Loader2 className="size-4 animate-spin text-brand" aria-hidden /> : r.status === "blocked" ? <ShieldAlert className="size-4 text-[var(--critical-ink)]" aria-hidden /> : <Check className="size-4 text-[var(--good-ink)]" aria-hidden />}
            <span className={r.agent === "orchestrator" ? "font-medium" : ""}>{AGENT_NAMES[r.agent] ?? title(r.agent)}</span>
            {r.status !== "running" && <span className="tabular text-xs text-ink-3">{(r.duration_ms / 1000).toFixed(1)}s{r.llm_mode === "vllm" ? " · used the AI model" : ""}</span>}
          </li>
        ))}
        {runs.length === 0 && <li className="text-ink-3">Starting</li>}
      </ol>
    </Card>
  );
}

export default function OverviewPage() {
  const { data, error, loading, reload } = useApi<Dashboard>("/dashboard");
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [live, setLive] = useState<Run[]>([]);
  const poller = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (poller.current) clearInterval(poller.current);
  }, []);

  const sweep = async () => {
    setRunning(true);
    setMessage("");
    setLive([]);
    const before = new Set((await api<Run[]>("/agents/runs?limit=50")).map((r) => r.id));
    poller.current = setInterval(() => {
      api<Run[]>("/agents/runs?limit=30")
        .then((runs) => setLive(runs.filter((r) => !before.has(r.id)).reverse()))
        .catch(() => undefined);
    }, 1200);
    try {
      const r = await api("/agents/orchestrator/run", { method: "POST" });
      setMessage(`Sweep finished: ${r.rebalance_proposals.length} rebalance and ${r.tax_proposals} tax proposals, ${r.research.news_processed} news items read, ${r.sentinel.new_alerts} new alerts.`);
      await reload();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      if (poller.current) clearInterval(poller.current);
      setRunning(false);
    }
  };

  if (error) return <ErrorNote message={error} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="What the agents found, and what needs a person."
        action={<Button onClick={sweep} busy={running} icon={Play}>Run daily sweep</Button>}
      />
      {message && <Notice>{message}</Notice>}
      {running && <LiveAgents runs={live} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Wallet} href="/clients/" label="Assets under advice" value={rupeesShort(data.aua)} hint={`${count(data.active_clients, "active client")}`} />
        <Stat icon={ClipboardCheck} href="/proposals/" label="Awaiting your approval" value={data.pending_approval} hint={`${data.awaiting_client} waiting on ${data.awaiting_client === 1 ? "a client" : "clients"}`} tone={data.pending_approval ? "attention" : undefined} />
        <Stat icon={Gauge} href="/clients/" label="Clients outside bands" value={data.breached_clients} hint={`${data.onboarding_clients} in onboarding`} tone={data.breached_clients ? "attention" : undefined} />
        <Stat icon={ShieldCheck} href="/compliance/" label="Compliance items" value={data.open_alerts + data.open_grievances} hint={`${count(data.open_alerts, "alert")}, ${count(data.open_grievances, "grievance")}`} tone={data.open_alerts + data.open_grievances ? "attention" : undefined} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card title="Firm allocation" icon={PieChart} description={`${rupeesShort(data.aua)} across ${count(data.active_clients, "active client")}`}>
          <AllocationBar byClass={data.allocation} total={data.aua} />
        </Card>
        <Card title="Agent activity" icon={Activity} description={`${count(data.agents, "agent")}, ${count(data.agent_runs, "run")} recorded`} action={<Link prefetch={false} href="/agents/" className="text-[13px] font-medium text-brand hover:underline">View all</Link>}>
          {data.recent_runs.length === 0 ? (
            <Empty icon={Activity}>No runs yet. Run the daily sweep to start.</Empty>
          ) : (
            <ul className="-my-1 divide-y divide-line text-sm">
              {data.recent_runs.slice(0, 5).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {r.status === "blocked" || r.status === "failed"
                      ? <ShieldAlert className="size-3.5 shrink-0 text-critical" aria-label="Blocked" />
                      : <Check className="size-3.5 shrink-0 text-good" aria-label="Done" />}
                    <span className="truncate">{AGENT_NAMES[r.agent] ?? title(r.agent)}</span>
                  </span>
                  <span className="shrink-0 text-xs text-ink-3">{dateTime(r.started_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Clients by drift" icon={Gauge} description="Largest distance from target first">
        <Table head={["Client", "Risk category", "Value", "Max drift", "Status"]} align={["left", "left", "right", "right", "left"]}>
          {data.clients.map((c) => (
            <tr key={c.id}>
              <Td><Person name={c.name} href={`/clients/view/?id=${c.id}`} /></Td>
              <Td className="text-ink-2">{c.category ?? "—"}</Td>
              <Td right>{rupees(c.value)}</Td>
              <Td right>{pct(c.max_drift)}</Td>
              <Td>{c.breached ? <Badge tone="serious">Outside band</Badge> : <StatusBadge status="active" />}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
