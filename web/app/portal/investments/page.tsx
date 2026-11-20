"use client";
import { useEffect, useState } from "react";
import { AngelOneCard } from "@/components/broker";
import { HoldingsManager } from "@/components/holdings";
import { Loading, PageHeader } from "@/components/ui";
import { getUser } from "@/lib/api";

export default function InvestmentsPage() {
  const [clientId, setClientId] = useState<string | null>(null);
  // Syncing or disconnecting Angel One changes the holdings: a new key reloads the list.
  const [version, setVersion] = useState(0);
  useEffect(() => setClientId(getUser()?.client_id ?? null), []);
  return (
    <>
      <PageHeader title="Your investments" back={{ href: "/portal/", label: "My portfolio" }}
        subtitle="What you hold and the cash you want advice on. Your adviser's recommendations start from this." />
      {clientId ? (
        <div className="space-y-4">
          <AngelOneCard onChanged={() => setVersion((v) => v + 1)} />
          <HoldingsManager key={version} clientId={clientId} canEdit />
        </div>
      ) : <Loading />}
    </>
  );
}
