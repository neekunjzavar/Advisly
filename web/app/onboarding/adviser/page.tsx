"use client";
import { Handshake } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ADVISER_STEP_PASSED, ChooseAdviser, currentNote, LatestDecline, WaitingRequest, type AdviserListing, type MyAdvisor } from "@/components/adviser-requests";
import { PageState } from "@/components/advisory";
import { Avatar, Button, Card, Notice, PageHeader } from "@/components/ui";
import { SESSION_CHANGED, useApi } from "@/lib/api";

/**
 * The step between a finished set-up and the dashboard: the client asks one of the firm's advisers to take them on.
 * The dashboard opens once they have asked (the adviser may reply later), or straight away if nobody is taking clients.
 */
export default function ChooseAdviserStep() {
  const router = useRouter();
  const { data, error, status, loading, reload } = useApi<MyAdvisor>("/me/advisor", { live: true });
  const { data: advisers } = useApi<AdviserListing[]>("/advisers", { live: true });
  const [note, setNote] = useState("");

  // Set-up has just finished, so the menu and the dashboard have to be read again.
  useEffect(() => { window.dispatchEvent(new Event(SESSION_CHANGED)); }, []);

  const done = (n: string) => {
    setNote(n);
    void reload();
  };
  const chosen = !!data && (!!data.active || data.requests.length > 0);
  const noneTaking = advisers?.length === 0;
  const toDashboard = () => {
    if (!chosen) sessionStorage.setItem(ADVISER_STEP_PASSED, "1");
    router.push("/portal/");
  };

  return (
    <>
      <PageHeader title="Choose your adviser"
        subtitle="Your account is set up. One last step before your dashboard: ask an adviser to take you on. Your records open to them only once they accept." />
      {data && currentNote(note, data) && <Notice tone="good">{note}</Notice>}
      <PageState loading={loading && !data} error={error} status={status}>
        {data && (
          <div className="space-y-6">
            {data.active ? (
              <Card title="Your adviser" icon={Handshake}>
                <div className="flex items-center gap-3 pb-3">
                  <Avatar name={data.active.adviser.name} />
                  <p className="text-sm"><span className="font-medium">{data.active.adviser.name}</span> · {data.active.adviser.firm}. You can see and manage this under My adviser.</p>
                </div>
              </Card>
            ) : data.requests[0] ? (
              <WaitingRequest a={data.requests[0]} onDone={done} />
            ) : (
              <>
                <LatestDecline my={data} />
                <ChooseAdviser my={data} onDone={done} />
              </>
            )}
            {(chosen || noneTaking) && (
              <div className="flex flex-wrap items-center gap-3">
                <Button size="lg" onClick={toDashboard}>Go to my dashboard</Button>
                <p className="text-sm text-ink-3">
                  {data.active ? "Your adviser can now send you recommendations."
                    : chosen ? "You don't need to wait for their reply."
                    : "You can choose an adviser later under My adviser."}
                </p>
              </div>
            )}
          </div>
        )}
      </PageState>
    </>
  );
}
