"use client";
import Link from "next/link";
import { KycPanel } from "@/components/kyc";
import { MoneyPlanSummary } from "@/components/moneyplan";
import { ClientPortfolio, type ClientDetail } from "@/components/portfolio";
import { ErrorNote, Loading, PageHeader, StatusBadge } from "@/components/ui";
import { getUser, useApi, useQueryParam } from "@/lib/api";
import { clientCategory } from "@/lib/utils";

export default function ClientViewPage() {
  const id = useQueryParam("id");
  const { data, error, loading, reload } = useApi<ClientDetail>(id ? `/clients/${id}` : null);
  const role = getUser()?.role;
  if (error) return <ErrorNote message={error} />;
  if (loading || !data) return <Loading />;
  const c = data.client;
  return (
    <>
      <PageHeader
        back={{ href: "/clients/", label: "All clients" }}
        eyebrow="Client"
        title={c.name}
        subtitle={`${clientCategory(c.category)} · ${c.family} family · PAN ${c.pan_masked || "not on file"}`}
        action={
          <div className="flex items-center gap-3">
            <StatusBadge status={c.status} />
            <Link prefetch={false} href={`/clients/holdings/?id=${c.id}`} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium shadow-card hover:bg-surface-2">Investments</Link>
            {c.status === "onboarding" && <Link prefetch={false} href={`/onboarding/?id=${c.id}`} className="inline-flex min-h-9 items-center gap-2 rounded-lg btn-primary font-semibold px-3.5 py-2 text-sm font-medium text-brand-ink shadow-card hover:bg-brand-strong">Open onboarding</Link>}
          </div>
        }
      />
      <KycPanel clientId={c.id} record={data.kyc} canDecide={role === "compliance" || role === "admin"} onChange={reload} />
      <MoneyPlanSummary clientId={c.id} />
      <ClientPortfolio detail={data} staff />
    </>
  );
}
