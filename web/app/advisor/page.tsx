"use client";
import { AlertTriangle, FileCheck2, Hourglass, Inbox, Users } from "lucide-react";
import Link from "next/link";
import { IncomingRequest } from "@/components/adviser-requests";
import { PageState, RecommendationBadge, type Assignment, type ClientCard, type Recommendation } from "@/components/advisory";
import { Card, Empty, PageHeader, Stat } from "@/components/ui";
import { useApi } from "@/lib/api";
import { rupees } from "@/lib/utils";

interface Dashboard {
  adviser: { name: string; firm: string };
  counts: { clients: number; pending_requests: number; needs_attention: number; awaiting_response: number; drafts: number };
  clients: ClientCard[];
  needs_attention: ClientCard[];
  pending_requests: Assignment[];
  awaiting_response: Recommendation[];
  drafts: Recommendation[];
}

export default function AdvisorDashboard() {
  const { data, error, status, loading, reload } = useApi<Dashboard>("/advisor/dashboard", { live: true });
  return (
    <PageState loading={loading || !data} error={error} status={status}>
      {data && (
        <>
          <PageHeader eyebrow={data.adviser.firm} title={`Good to see you, ${data.adviser.name.split(" ")[0]}`}
            subtitle="Your clients, the ones asking for you, and the advice waiting on them."
            action={<Link prefetch={false} href="/advisor/check/" className="inline-flex min-h-9 items-center gap-2 rounded-lg btn-primary font-semibold px-3.5 py-2 text-sm font-medium text-brand-ink shadow-card hover:bg-brand-strong">Run portfolio check</Link>} />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="My clients" value={data.counts.clients} icon={Users} href="/advisor/clients/" />
            <Stat label="Client requests" value={data.counts.pending_requests} icon={Hourglass} href="/advisor/requests/" />
            <Stat label="Need attention" value={data.counts.needs_attention} icon={AlertTriangle} tone={data.counts.needs_attention ? "attention" : undefined}
              href={data.counts.needs_attention ? "/advisor/clients/?attention=1" : undefined} />
            <Stat label="Awaiting client" value={data.counts.awaiting_response} icon={FileCheck2} href="/advisor/recommendations/?state=awaiting" />
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Card title="Needs attention" description="Clients with drift, open questions, missing paperwork or alerts.">
              {data.needs_attention.length === 0 ? <Empty>Nothing needs you right now.</Empty> : (
                <ul className="divide-y divide-line">
                  {data.needs_attention.map((c) => (
                    <li key={c.id} className="py-3">
                      <Link prefetch={false} href={`/advisor/client/?id=${c.id}`} className="font-medium hover:underline">{c.name}</Link>
                      <ul className="mt-1 space-y-0.5 text-sm text-ink-2">{c.attention.map((a) => <li key={a}>{a}</li>)}</ul>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Waiting for the client" description="Published recommendations the client has not approved or declined.">
              {data.awaiting_response.length === 0 ? <Empty>No recommendations are waiting.</Empty> : (
                <ul className="divide-y divide-line">
                  {data.awaiting_response.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <Link prefetch={false} href={`/advisor/recommendation/?id=${r.id}`} className="font-medium hover:underline">{r.client_name}</Link>
                        <p className="truncate text-sm text-ink-2">{r.summary}</p>
                      </div>
                      <RecommendationBadge rec={r} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Clients asking for you" description="Clients who chose you and are waiting for your answer."
              action={<Link prefetch={false} href="/advisor/requests/" className="text-sm text-brand hover:underline">All requests</Link>}>
              {data.pending_requests.length === 0 ? <Empty icon={Inbox}>No requests waiting.</Empty> : (
                <ul className="divide-y divide-line">
                  {data.pending_requests.map((a) => <li key={a.id}><IncomingRequest a={a} onDone={() => void reload()} compact /></li>)}
                </ul>
              )}
            </Card>

            <Card title="Drafts" description="Private until you publish them.">
              {data.drafts.length === 0 ? <Empty>No drafts.</Empty> : (
                <ul className="divide-y divide-line">
                  {data.drafts.map((r) => (
                    <li key={r.id} className="py-3">
                      <Link prefetch={false} href={`/advisor/recommendation/?id=${r.id}`} className="font-medium hover:underline">{r.client_name}</Link>
                      <p className="truncate text-sm text-ink-2">{r.origin === "system" ? "System proposal: " : ""}{r.summary}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {data.clients.length > 0 && (
            <p className="mt-6 text-sm text-ink-3">
              Assets you advise on: {rupees(data.clients.reduce((s, c) => s + c.value, 0))} across {data.clients.length} clients.
            </p>
          )}
        </>
      )}
    </PageState>
  );
}
