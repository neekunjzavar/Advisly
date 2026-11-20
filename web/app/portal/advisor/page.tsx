"use client";
import { Handshake, UserRoundX } from "lucide-react";
import { useState } from "react";
import { ChooseAdviser, currentNote, LatestDecline, WaitingRequest, WillSee, type MyAdvisor } from "@/components/adviser-requests";
import { AssignmentBadge, PageState, type Assignment } from "@/components/advisory";
import { Avatar, Button, Card, ErrorNote, Notice, PageHeader, inputClass } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { day } from "@/lib/utils";

function Active({ a, onEnded }: { a: Assignment; onEnded: (note: string) => void }) {
  const [ending, setEnding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/assignments/${a.id}/end`, { body: { reason } });
      onEnded(`${a.adviser.name} can no longer see your records. Their advice stays in your inbox.`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title="Your adviser" icon={Handshake}>
      <div className="space-y-3 pb-3">
        <div className="flex items-center gap-3">
          <Avatar name={a.adviser.name} />
          <div>
            <p className="font-medium">{a.adviser.name}</p>
            <p className="text-sm text-ink-3">{a.adviser.firm} · SEBI {a.adviser.sebi_reg_no} · since {day(a.responded_at)}</p>
          </div>
        </div>
        {a.will_see && <WillSee items={a.will_see} active />}
        {!ending ? (
          <Button variant="ghost" icon={UserRoundX} onClick={() => setEnding(true)}>End this relationship</Button>
        ) : (
          <div className="rounded-lg border border-line p-3">
            <label htmlFor="end-reason" className="text-sm font-medium">Why are you ending it?</label>
            <input id="end-reason" className={`${inputClass} mt-1`} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="mt-2 flex gap-2">
              <Button variant="danger" size="sm" busy={busy} disabled={reason.trim().length < 3} onClick={end}>End relationship</Button>
              <Button variant="ghost" size="sm" onClick={() => setEnding(false)}>Keep my adviser</Button>
            </div>
          </div>
        )}
        {error && <ErrorNote message={error} />}
      </div>
    </Card>
  );
}

export default function MyAdvisorPage() {
  const { data, error, status, loading, reload } = useApi<MyAdvisor>("/me/advisor", { live: true });
  const [note, setNote] = useState("");
  const done = (n: string) => {
    setNote(n);
    void reload();
  };
  return (
    <>
      <PageHeader title="My adviser" subtitle="You choose who advises you. Ask an adviser to take you on; your records open to them only once they accept." />
      {data && currentNote(note, data) && <Notice tone="good">{note}</Notice>}
      <PageState loading={loading && !data} error={error} status={status}>
        {data && (
          <div className="space-y-6">
            {data.active && <Active a={data.active} onEnded={done} />}
            {data.requests[0] && <WaitingRequest a={data.requests[0]} onDone={done} />}
            <LatestDecline my={data} />
            {!data.active && <ChooseAdviser my={data} onDone={done} />}
            {data.history.length > 0 && (
              <Card title="Past advisers">
                <ul className="divide-y divide-line pb-2 text-sm">
                  {data.history.map((a) => (
                    <li key={a.id} className="flex items-center justify-between py-2">
                      <span>{a.adviser.name} · ended {day(a.ended_at)}{a.end_reason ? `: ${a.end_reason}` : ""}</span>
                      <AssignmentBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}
      </PageState>
    </>
  );
}
