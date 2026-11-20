"use client";
import { Flag, Plus, Trash2, Umbrella, Wallet } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Card, ErrorNote, inputClass, KeyValues, Loading, Notice, Stat } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { amountHint, parseRupees } from "@/lib/money";
import { cn, day, rupees } from "@/lib/utils";

interface Goal { name: string; target_amount: number; target_year: number; years_left?: number; monthly_needed_without_growth?: number }
export interface Finances {
  set: boolean; monthly_income: number; monthly_expenses: number; monthly_emi: number; emergency_fund: number; goals: Goal[];
  surplus: number; savings_rate_pct: number; emergency_months: number; emi_share_pct: number; updated_at: string | null;
}

const asText = (n: number) => (n ? String(Math.round(n)) : "");

function Amount({ id, label, value, onChange, hint, error }: { id: string; label: string; value: string; onChange: (v: string) => void; hint: string; error?: string }) {
  return (
    <div className="text-sm">
      <label htmlFor={id} className="mb-1.5 block font-medium">{label}</label>
      <input id={id} className={cn(inputClass, error && "border-[var(--critical-ink)]")} inputMode="decimal" value={value}
        onChange={(e) => onChange(e.target.value)} placeholder="0" aria-invalid={!!error} />
      {error ? <p role="alert" className="mt-1.5 text-xs text-critical">{error}</p> : <p className="mt-1.5 text-xs text-ink-3">{amountHint(value, hint)}</p>}
    </div>
  );
}

/** The headline figures, for both the client and their adviser. */
export function MoneySummary({ f }: { f: Finances }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat icon={Wallet} label="Left over each month" value={rupees(f.surplus)} tone={f.surplus < 0 ? "attention" : undefined}
          hint={f.surplus < 0 ? "Spending is more than income" : `${f.savings_rate_pct}% of income`} />
        <Stat icon={Umbrella} label="Emergency fund" value={`${f.emergency_months} months`} tone={f.emergency_months < 3 ? "attention" : undefined}
          hint={f.emergency_months < 3 ? "Under 3 months of spending" : "of monthly spending"} />
        <Stat icon={Flag} label="Loan repayments" value={`${f.emi_share_pct}%`} tone={f.emi_share_pct > 40 ? "attention" : undefined} hint="of income" />
      </div>
    </>
  );
}

/** Read-only view for staff on a client's file. */
export function MoneyPlanSummary({ clientId }: { clientId: string }) {
  const { data } = useApi<Finances>(`/clients/${clientId}/finances`);
  if (!data) return null;
  return (
    <Card className="mb-4" title="Money plan" icon={Flag} description={data.set ? `Declared by the client · updated ${day(data.updated_at)}` : "The client has not told us about their monthly finances yet"}>
      {data.set && (
        <div className="space-y-4">
          <MoneySummary f={data} />
          <KeyValues items={[
            ["Monthly income", rupees(data.monthly_income)], ["Living expenses", rupees(data.monthly_expenses)],
            ["Loan repayments", rupees(data.monthly_emi)], ["Emergency fund", rupees(data.emergency_fund)],
            ...data.goals.map((g) => [g.name, `${rupees(g.target_amount)} by ${g.target_year}`] as [string, string]),
          ]} />
        </div>
      )}
    </Card>
  );
}

/** The client's editor: monthly money, emergency fund and goals. */
export function MoneyPlanEditor({ clientId }: { clientId: string }) {
  const { data, error, loading } = useApi<Finances>(`/clients/${clientId}/finances`);
  const [saved, setSaved] = useState<Finances | null>(null);
  const [f, setF] = useState({ income: "", expenses: "", emi: "", emergency: "" });
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goal, setGoal] = useState({ name: "", amount: "", year: "" });
  const [goalError, setGoalError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [done, setDone] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data || loaded) return;
    setF({ income: asText(data.monthly_income), expenses: asText(data.monthly_expenses), emi: asText(data.monthly_emi), emergency: asText(data.emergency_fund) });
    setGoals(data.goals.map((g) => ({ name: g.name, target_amount: g.target_amount, target_year: g.target_year })));
    setLoaded(true);
  }, [data, loaded]);

  const current = saved ?? data;
  if (error) return <ErrorNote message={error} />;
  if (loading && !current) return <Loading />;
  if (!current) return null;

  const num = (v: string) => parseRupees(v || "0");
  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setDone(false); };
  const problems = {
    income: !f.income ? "Enter your monthly take-home income." : Number.isNaN(num(f.income)) ? "Use numbers only." : "",
    expenses: !f.expenses ? "Enter what you spend in a month." : Number.isNaN(num(f.expenses)) ? "Use numbers only." : "",
    emi: Number.isNaN(num(f.emi)) ? "Use numbers only." : "",
    emergency: Number.isNaN(num(f.emergency)) ? "Use numbers only." : "",
  };
  const show = (k: keyof typeof problems) => (submitted ? problems[k] || undefined : undefined);
  const thisYear = new Date().getFullYear();

  const addGoal = (e: FormEvent) => {
    e.preventDefault();
    setGoalError("");
    const amount = parseRupees(goal.amount);
    const year = Number(goal.year);
    if (goal.name.trim().length < 2) return setGoalError("Give the goal a name, like Home deposit.");
    if (Number.isNaN(amount) || amount <= 0) return setGoalError("Enter how much the goal needs, in rupees.");
    if (!/^\d{4}$/.test(goal.year) || year < thisYear || year > 2100) return setGoalError(`Enter the year you need it by, from ${thisYear} onwards.`);
    if (goals.length >= 10) return setGoalError("You can keep up to 10 goals.");
    setGoals((g) => [...g, { name: goal.name.trim(), target_amount: amount, target_year: year }]);
    setGoal({ name: "", amount: "", year: "" });
    setDone(false);
  };

  const save = async () => {
    setSubmitted(true);
    setSaveError("");
    setDone(false);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      setSaved(await api<Finances>(`/clients/${clientId}/finances`, {
        method: "PUT",
        body: { monthly_income: num(f.income), monthly_expenses: num(f.expenses), monthly_emi: num(f.emi), emergency_fund: num(f.emergency), goals },
      }));
      setDone(true);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {current.set && <MoneySummary f={current} />}
      {current.set && current.emi_share_pct > 40 && <Notice>Loan repayments take {current.emi_share_pct}% of your income. Your adviser will take this into account.</Notice>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Each month" icon={Wallet} description="Round figures are fine.">
          <div className="space-y-4">
            <Amount id="income" label="Take-home income" value={f.income} onChange={(v) => set("income", v)} hint="After tax, in rupees a month" error={show("income")} />
            <Amount id="expenses" label="Living expenses" value={f.expenses} onChange={(v) => set("expenses", v)} hint="Rent, food, bills, school fees. Leave out loan repayments" error={show("expenses")} />
            <Amount id="emi" label="Loan repayments (EMIs)" value={f.emi} onChange={(v) => set("emi", v)} hint="Home, car, personal and card loans together" error={show("emi")} />
            <Amount id="emergency" label="Emergency fund" value={f.emergency} onChange={(v) => set("emergency", v)} hint="Savings you could use straight away" error={show("emergency")} />
          </div>
        </Card>

        <Card title="Goals" icon={Flag} description="What the money is for, and by when.">
          {goals.length === 0 ? <p className="text-sm text-ink-3">No goals yet. Add one below.</p> : (
            <ul className="divide-y divide-line text-sm">
              {goals.map((g, i) => {
                const onFile = current.goals.find((x) => x.name === g.name && x.target_year === g.target_year && x.target_amount === g.target_amount);
                return (
                  <li key={`${g.name}-${i}`} className="flex items-start justify-between gap-3 py-2.5 first:pt-0">
                    <div>
                      <p className="font-medium">{g.name}</p>
                      <p className="text-ink-2">{rupees(g.target_amount)} by {g.target_year}</p>
                      {onFile?.monthly_needed_without_growth != null
                        ? <p className="text-xs text-ink-3">About {rupees(onFile.monthly_needed_without_growth)} a month by saving alone, with no investment growth assumed.</p>
                        : <Badge tone="warning" className="mt-1">Not saved yet</Badge>}
                    </div>
                    <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove goal ${g.name}`} onClick={() => { setGoals((all) => all.filter((_, j) => j !== i)); setDone(false); }} />
                  </li>
                );
              })}
            </ul>
          )}
          <form onSubmit={addGoal} noValidate className="mt-4 space-y-3 border-t border-line pt-4">
            <div className="text-sm">
              <label htmlFor="goal-name" className="mb-1.5 block font-medium">Goal</label>
              <input id="goal-name" className={inputClass} value={goal.name} maxLength={80} onChange={(e) => setGoal({ ...goal, name: e.target.value })} placeholder="For example Home deposit" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Amount id="goal-amount" label="Amount needed" value={goal.amount} onChange={(v) => setGoal({ ...goal, amount: v })} hint="In today's money" />
              <div className="text-sm">
                <label htmlFor="goal-year" className="mb-1.5 block font-medium">Year needed by</label>
                <input id="goal-year" className={inputClass} inputMode="numeric" maxLength={4} value={goal.year} onChange={(e) => setGoal({ ...goal, year: e.target.value.replace(/\D/g, "") })} placeholder={String(thisYear + 5)} />
              </div>
            </div>
            {goalError && <ErrorNote message={goalError} />}
            <Button type="submit" variant="secondary" icon={Plus}>Add goal</Button>
          </form>
        </Card>
      </div>

      {saveError && <ErrorNote message={saveError} />}
      {submitted && Object.values(problems).some(Boolean) && <ErrorNote message="Fix the highlighted amounts to save." />}
      {done && <Notice tone="good">Saved. Your adviser can see this, and it is used for your tax estimates.</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} busy={busy}>Save my money plan</Button>
        {current.updated_at && <span className="text-xs text-ink-3">Last saved {day(current.updated_at)}</span>}
      </div>
      <p className="text-xs text-ink-3">These are your own figures. Nothing here is a promise of returns.</p>
    </div>
  );
}
