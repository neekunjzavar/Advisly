"use client";
import { KeyRound, KeySquare } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Card, ErrorNote, Field, inputClass, Loading, PageHeader, Table, Td, Badge } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { dateTime } from "@/lib/utils";

interface Keys {
  available_scopes: string[];
  keys: { id: string; name: string; prefix: string; scopes: string[]; revoked: boolean; last_used_at: string | null }[];
}

export default function DeveloperPage() {
  const { data, error, loading, reload } = useApi<Keys>("/developer/keys");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["clients:read", "portfolios:read"]);
  const [secret, setSecret] = useState("");
  const [formError, setFormError] = useState("");

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    try {
      const r = await api("/developer/keys", { body: { name, scopes } });
      setSecret(r.secret);
      setName("");
      await reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  };

  const revoke = async (id: string) => {
    await api(`/developer/keys/${id}`, { method: "DELETE" });
    await reload();
  };

  return (
    <>
      <PageHeader title="Developer API" subtitle="Build on Advisly with scoped keys and webhooks. Keys can read and start analysis, but never approve or execute." action={<a href="/docs" target="_blank" rel="noreferrer"><Button variant="secondary">Open API reference</Button></a>} />
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      {secret && (
        <div className="mb-4 rounded-lg border border-line bg-brand-soft p-3 text-sm">
          <p className="font-medium text-brand">Copy this key now. It will not be shown again.</p>
          <code className="mono mt-1 block break-all text-xs">{secret}</code>
        </div>
      )}
      {data && (
        <div className="grid gap-4 lg:grid-cols-[1fr_1.5fr]">
          <Card title="Create a key" icon={KeyRound}>
            <form onSubmit={create} className="space-y-3">
              <Field label="Name"><input required minLength={2} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Partner CRM" /></Field>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Scopes</legend>
                <div className="space-y-1">
                  {data.available_scopes.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />
                      <span className="mono text-xs">{s}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {formError && <ErrorNote message={formError} />}
              <Button type="submit">Create key</Button>
            </form>
          </Card>
          <Card title="Keys" icon={KeySquare}>
            {data.keys.length === 0 ? <p className="text-sm text-ink-3">No keys yet.</p> : (
              <Table head={["Name", "Prefix", "Last used", ""]}>
                {data.keys.map((k) => (
                  <tr key={k.id}>
                    <Td className="font-medium">{k.name}</Td>
                    <Td className="mono text-xs">{k.prefix}…</Td>
                    <Td className="whitespace-nowrap text-ink-3">{dateTime(k.last_used_at)}</Td>
                    <Td>{k.revoked ? <Badge>Revoked</Badge> : <Button variant="ghost" onClick={() => revoke(k.id)}>Revoke</Button>}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
