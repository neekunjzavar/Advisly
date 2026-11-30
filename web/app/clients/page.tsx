"use client";
import { Plus, Search, Users, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Button, Card, Empty, ErrorNote, Field, inputClass, Loading, PageHeader, Person, StatusBadge, Table, Td } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { clientCategory, cn, rupees } from "@/lib/utils";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "onboarding", label: "Onboarding" },
] as const;

interface Row {
  id: string;
  name: string;
  email: string;
  category: string;
  status: string;
  family: string;
  value: number;
  risk_category: string | null;
}

export default function ClientsPage() {
  const { data, error, loading, reload } = useApi<Row[]>("/clients");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", category: "individual" });
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const counts = useMemo(() => ({
    all: data?.length ?? 0,
    active: data?.filter((c) => c.status === "active").length ?? 0,
    onboarding: data?.filter((c) => c.status === "onboarding").length ?? 0,
  }), [data]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((c) => (filter === "all" || c.status === filter)
      && (!q || [c.name, c.email, c.family].some((v) => v?.toLowerCase().includes(q))));
  }, [data, query, filter]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      await api("/clients", { body: form });
      setForm({ name: "", email: "", category: "individual" });
      setAdding(false);
      await reload();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Clients" subtitle="Fee caps and segregation apply per family, so every client belongs to one." action={<Button onClick={() => setAdding(!adding)} variant={adding ? "secondary" : "primary"} icon={adding ? X : Plus}>{adding ? "Cancel" : "Add client"}</Button>} />
      {adding && (
        <Card className="rise mb-4" title="New client" description="Creates the client and a family record for fee caps and segregation.">
          <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_1fr_12rem_auto] sm:items-end">
            <Field label="Full name"><input required minLength={2} className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Email"><input required type="email" className={inputClass} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Category">
              <select className={inputClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                <option value="individual">Individual</option>
                <option value="huf">HUF</option>
                <option value="non_individual">Non-individual</option>
                <option value="accredited">Accredited investor</option>
              </select>
            </Field>
            <Button type="submit" busy={busy}>Add</Button>
          </form>
          {formError && <div className="mt-3"><ErrorNote message={formError} /></div>}
        </Card>
      )}
      {error && <ErrorNote message={error} />}
      {loading && !data && <Loading />}
      {data && (
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Filter by status" className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
              {FILTERS.map((f) => (
                <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}
                  className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition",
                    filter === f.key ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink")}>
                  {f.label}
                  <span className="tabular rounded-full bg-surface-3 px-1.5 text-[11px] text-ink-2">{counts[f.key]}</span>
                </button>
              ))}
            </div>
            <label className="relative w-full sm:w-64">
              <span className="sr-only">Search clients</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email or family" className={cn(inputClass, "pl-9")} />
            </label>
          </div>
          {rows.length === 0 ? <Empty icon={Users}>No clients match.</Empty> : (
          <Table head={["Client", "Family", "Category", "Risk category", "Value", "Status"]} align={["left", "left", "left", "left", "right", "left"]} minWidth={760}>
            {rows.map((c) => (
              <tr key={c.id}>
                <Td><Person name={c.name} sub={c.email} href={`/clients/view/?id=${c.id}`} /></Td>
                <Td className="text-ink-2">{c.family}</Td>
                <Td className="text-ink-2">{clientCategory(c.category)}</Td>
                <Td className="text-ink-2">{c.risk_category ?? "—"}</Td>
                <Td right>{c.status === "active" ? rupees(c.value) : "—"}</Td>
                <Td><StatusBadge status={c.status} /></Td>
              </tr>
            ))}
          </Table>
          )}
        </Card>
      )}
    </>
  );
}
