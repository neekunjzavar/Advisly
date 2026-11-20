"use client";
import { Link2, RefreshCw, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorNote, Notice } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime } from "@/lib/utils";

interface BrokerStatus {
  available: boolean;
  status: "not_connected" | "pending" | "connected" | "expired";
  account: string | null;
  connected_at: string | null;
  last_synced_at: string | null;
  last_error: string;
  holdings_synced: number;
  set_aside: number;
}

/**
 * The client's own Angel One account. Connecting happens on Angel One's sign-in page: Advisly never sees the
 * client's MPIN or OTP. While connected, holdings and cash come from Angel One; disconnecting brings back what the
 * client had entered here.
 */
export function AngelOneCard({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useApi<BrokerStatus>("/me/broker");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);

  // Back from Angel One: ?broker=connected, or ?broker=failed&reason=...
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("broker") === "connected") setNote("Angel One is connected. Your holdings and cash now come from your Angel One account.");
    if (q.get("broker") === "failed") setError(q.get("reason") || "Angel One did not complete the connection. Try again.");
    if (q.get("broker")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (!data) return null;
  const run = async (what: string, step: () => Promise<void>) => {
    setBusy(what);
    setError("");
    setNote("");
    try {
      await step();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const connect = () => run("connect", async () => {
    const { url } = await api<{ url: string }>("/me/broker/angelone/start", { body: { app: "web" } });
    window.location.assign(url);  // Angel One's own sign-in page
  });
  const sync = () => run("sync", async () => {
    const r = await api<{ holdings: number; skipped: string[] }>("/me/broker/sync", { method: "POST" });
    setNote(`Synced ${r.holdings} holding${r.holdings === 1 ? "" : "s"} from Angel One.${r.skipped.length ? ` Not listed on NSE, so left out: ${r.skipped.join(", ")}.` : ""}`);
    await reload();
    onChanged();
  });
  const disconnect = () => run("disconnect", async () => {
    await api("/me/broker", { method: "DELETE" });
    setConfirming(false);
    setNote("Angel One is disconnected. The holdings and cash you had entered here are back.");
    await reload();
    onChanged();
  });

  const connected = data.status === "connected" || data.status === "expired";
  return (
    <Card title="Angel One" icon={Link2}
      action={connected ? <Badge tone={data.status === "connected" ? "good" : "warning"}>{data.status === "connected" ? "Connected" : "Session ended"}</Badge> : undefined}
      description={connected ? `Account ${data.account} · last synced ${dateTime(data.last_synced_at)}` : "Bring in your holdings and cash from your Angel One account."}>
      <div className="space-y-3 pb-1 text-sm">
        {note && <Notice tone="good">{note}</Notice>}
        {error && <ErrorNote message={error} />}
        {!data.available ? (
          <p className="text-ink-3">Connecting Angel One is not switched on for this installation yet. Add your holdings below in the meantime.</p>
        ) : !connected ? (
          <>
            <p className="text-ink-2">
              You sign in on Angel One&apos;s own page; Advisly never sees your MPIN or OTP and cannot place orders in your account.
              While connected, your holdings and cash here come from Angel One, and the holdings you entered here are set aside (not deleted).
            </p>
            <Button icon={Link2} busy={busy === "connect"} onClick={connect}>Connect Angel One</Button>
          </>
        ) : (
          <>
            {data.status === "expired" && <p className="text-[var(--warning-ink)]">Angel One sessions end at midnight. Connect again to refresh your holdings.</p>}
            <p className="text-ink-3">
              {data.holdings_synced} holding{data.holdings_synced === 1 ? "" : "s"} from Angel One
              {data.set_aside ? ` · ${data.set_aside} entered here, set aside while connected` : ""}.
            </p>
            <div className="flex flex-wrap gap-2">
              {data.status === "expired"
                ? <Button icon={Link2} busy={busy === "connect"} onClick={connect}>Connect again</Button>
                : <Button icon={RefreshCw} busy={busy === "sync"} onClick={sync}>Sync now</Button>}
              {!confirming
                ? <Button variant="ghost" icon={Unlink} onClick={() => setConfirming(true)}>Disconnect</Button>
                : (
                  <>
                    <Button variant="danger" busy={busy === "disconnect"} onClick={disconnect}>Disconnect Angel One</Button>
                    <Button variant="ghost" onClick={() => setConfirming(false)}>Keep connected</Button>
                  </>
                )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
