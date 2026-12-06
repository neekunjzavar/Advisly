"use client";
import { Handshake, ListChecks, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ADVISER_STEP_PASSED } from "@/components/adviser-requests";
import { StartPortfolio } from "@/components/holdings";
import { ClientPortfolio, LegsTable, type ClientDetail, type Proposal } from "@/components/portfolio";
import { Button, Card, ErrorNote, Loading, PageHeader, StatusBadge } from "@/components/ui";
import { getUser, useApi } from "@/lib/api";

interface MyAdvisor { active: { adviser: { name: string } } | null; requests: { id: string; adviser: { name: string } }[]; ever_asked: boolean }

/** A published recommendation waiting for the client. The decision itself is made in the Advice inbox. */
function WaitingCard({ proposal }: { proposal: Proposal }) {
  return (
    <Card title="Your adviser recommends a change" icon={Sparkles} className="border-brand-line" action={<StatusBadge status={proposal.status} />}>
      <p className="mb-3 text-sm text-ink-2">{proposal.summary}</p>
      <LegsTable legs={proposal.legs} />
      <div className="mt-4">
        <Link prefetch={false} href={`/portal/advice/?id=${proposal.id}`}><Button>Read and respond</Button></Link>
      </div>
    </Card>
  );
}

function AdviserBanner({ data }: { data: MyAdvisor | null }) {
  if (!data) return null;
  if (data.active) return <p className="mb-4 text-sm text-ink-2">Your adviser: <Link prefetch={false} href="/portal/advisor/" className="font-medium text-brand hover:underline">{data.active.adviser.name}</Link></p>;
  if (data.requests.length) {
    return <p className="mb-4 text-sm text-ink-2">Waiting for <Link prefetch={false} href="/portal/advisor/" className="font-medium text-brand hover:underline">{data.requests[0].adviser.name}</Link> to reply to your request.</p>;
  }
  return (
    <Card title="Choose your adviser" icon={Handshake} className="mb-4 border-brand-line bg-brand-soft/40">
      <p className="mb-3 text-sm text-ink-2">See the firm&apos;s SEBI-registered advisers and how many clients each one advises, then ask one to take you on.</p>
      <Link prefetch={false} href="/portal/advisor/"><Button>See advisers</Button></Link>
    </Card>
  );
}

export default function PortalPage() {
  const [clientId, setClientId] = useState<string | null>(null);
  useEffect(() => setClientId(getUser()?.client_id ?? null), []);
  const { data, error, loading, reload } = useApi<ClientDetail>(clientId ? `/clients/${clientId}` : null, { live: true });
  const { data: my, error: myError } = useApi<MyAdvisor>("/me/advisor", { live: true });
  const router = useRouter();
  // Choosing an adviser comes between a finished set-up and the dashboard, so a client who has never asked one goes there first.
  const chooseFirst = !!data && data.client.status === "active" && !!my && !my.active && my.requests.length === 0 && !my.ever_asked
    && !sessionStorage.getItem(ADVISER_STEP_PASSED);
  useEffect(() => { if (chooseFirst) router.replace("/onboarding/adviser/"); }, [chooseFirst, router]);

  if (error) return <ErrorNote message={error} />;
  if (loading || !data || (!my && !myError) || chooseFirst) return <Loading />;
  const waiting = data.proposals.filter((p) => p.status === "adviser_approved");
  const first = data.client.name.split(" ")[0];

  return (
    <>
      <PageHeader title={`Hello, ${first}`} subtitle={data.client.status === "onboarding" ? "Let's finish setting up your advisory account." : "Here is where your money stands."} />
      {data.client.status === "onboarding" && (
        <Card title="Finish onboarding" icon={ListChecks} className="mb-4 border-brand-line bg-brand-soft/40">
          <p className="mb-3 text-sm text-ink-2">Verify your identity, tell us about your goals, and sign your agreement. It takes about five minutes.</p>
          <Link prefetch={false} href={`/onboarding/?id=${data.client.id}`}><Button>Continue</Button></Link>
        </Card>
      )}
      <AdviserBanner data={my} />
      <div className="mb-4 space-y-4">
        {waiting.map((p) => <WaitingCard key={p.id} proposal={p} />)}
      </div>
      {data.client.status === "active" && data.valuation.total_value === 0 && (
        <StartPortfolio clientId={data.client.id} onChanged={reload} manageHref="/portal/investments/" />
      )}
      <ClientPortfolio detail={data} />
    </>
  );
}
