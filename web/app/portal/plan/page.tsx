"use client";
import { useEffect, useState } from "react";
import { MoneyPlanEditor } from "@/components/moneyplan";
import { Loading, PageHeader } from "@/components/ui";
import { getUser } from "@/lib/api";

export default function PlanPage() {
  const [clientId, setClientId] = useState<string | null>(null);
  useEffect(() => setClientId(getUser()?.client_id ?? null), []);
  return (
    <>
      <PageHeader title="Your money plan"
        subtitle="What comes in, what goes out, and what you are saving for. Your adviser uses this to judge how much you can invest." />
      {clientId ? <MoneyPlanEditor clientId={clientId} /> : <Loading />}
    </>
  );
}
