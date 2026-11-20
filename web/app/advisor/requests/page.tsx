"use client";
import { Inbox } from "lucide-react";
import { useState } from "react";
import { IncomingRequest } from "@/components/adviser-requests";
import { PageState, type Assignment } from "@/components/advisory";
import { Card, Empty, Notice, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";

export default function ClientRequests() {
  const { data, error, status, loading, reload } = useApi<Assignment[]>("/advisor/requests", { live: true });
  const [note, setNote] = useState("");
  const done = (n: string) => {
    setNote(n);
    void reload();
  };
  const waiting = data?.filter((a) => a.status === "requested") ?? [];
  const answered = data?.filter((a) => a.status !== "requested") ?? [];
  return (
    <>
      <PageHeader title="Client requests" subtitle="Clients who chose you and asked you to be their adviser. Accept to start working with them." />
      {note && <Notice tone="good">{note}</Notice>}
      <PageState loading={loading && !data} error={error} status={status}>
        <div className="space-y-6">
          <Card title="Waiting for your answer" description={waiting.length ? undefined : "When a client asks you to be their adviser, the request appears here."}>
            {waiting.length === 0 ? <Empty icon={Inbox}>No requests right now.</Empty> : (
              <ul className="divide-y divide-line">{waiting.map((a) => <li key={a.id}><IncomingRequest a={a} onDone={done} /></li>)}</ul>
            )}
          </Card>
          {answered.length > 0 && (
            <Card title="Earlier requests">
              <ul className="divide-y divide-line">{answered.map((a) => <li key={a.id}><IncomingRequest a={a} onDone={done} compact /></li>)}</ul>
            </Card>
          )}
        </div>
      </PageState>
    </>
  );
}
