"use client";
import { HoldingsManager } from "@/components/holdings";
import { ErrorNote, Loading, PageHeader } from "@/components/ui";
import { getUser, useApi, useQueryParam } from "@/lib/api";

export default function ClientHoldingsPage() {
  const id = useQueryParam("id");
  const { data, error } = useApi<{ client: { name: string } }>(id ? `/clients/${id}` : null);
  const role = getUser()?.role ?? "";
  if (error) return <ErrorNote message={error} />;
  if (!id || !data) return <Loading />;
  return (
    <>
      <PageHeader eyebrow="Client" title={`${data.client.name}: investments`} back={{ href: `/clients/view/?id=${id}`, label: "Back to client" }}
        subtitle="Holdings and cash on file. Changes are recorded on the audit ledger under your name." />
      <HoldingsManager clientId={id} canEdit={["adviser", "admin"].includes(role)} />
    </>
  );
}
