// A client's monthly money and goals: what comes in, what goes out, what is set aside, and what it is for.
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api } from "../api";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, ErrorNote, Field, H1, inr, Loading, Notice, Rows, Screen, Stat } from "../ui";
import { parseRupees, rupeesReadback } from "../validation";

interface Goal { name: string; target_amount: number; target_year: number; years_left?: number; monthly_needed_without_growth?: number }
interface Finances {
  set: boolean; monthly_income: number; monthly_expenses: number; monthly_emi: number; emergency_fund: number; goals: Goal[];
  surplus: number; savings_rate_pct: number; emergency_months: number; emi_share_pct: number; updated_at: string | null;
}

const text = (n: number) => (n ? String(Math.round(n)) : "");

function Money({ label, value, onChange, hint, error }: { label: string; value: string; onChange: (v: string) => void; hint: string; error?: string }) {
  const n = parseRupees(value);
  return (
    <Field label={label} value={value} onChangeText={onChange} keyboardType="number-pad" placeholder="0" error={error}
      hint={value && !Number.isNaN(n) ? `Reads as ${rupeesReadback(n)}` : hint} />
  );
}

export function PlanScreen() {
  const { c } = useTheme();
  const { session } = useSession();
  const id = session!.user.client_id!;
  const { data, error, refreshing, reload, setData } = useLoad(() => api<Finances>(`/clients/${id}/finances`), [id]);
  const [f, setF] = useState({ income: "", expenses: "", emi: "", emergency: "" });
  const [goals, setGoals] = useState<Goal[]>([]);
  const [goal, setGoal] = useState({ name: "", amount: "", year: "" });
  const [goalError, setGoalError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data || loaded) return;
    setF({ income: text(data.monthly_income), expenses: text(data.monthly_expenses), emi: text(data.monthly_emi), emergency: text(data.emergency_fund) });
    setGoals(data.goals.map((g) => ({ name: g.name, target_amount: g.target_amount, target_year: g.target_year })));
    setLoaded(true);
  }, [data, loaded]);

  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setSaved(false); };
  const num = (v: string) => parseRupees(v || "0");
  const problems = {
    income: !f.income ? "Enter your monthly take-home income." : Number.isNaN(num(f.income)) ? "Use numbers only." : "",
    expenses: !f.expenses ? "Enter what you spend in a month." : Number.isNaN(num(f.expenses)) ? "Use numbers only." : "",
    emi: Number.isNaN(num(f.emi)) ? "Use numbers only." : "",
    emergency: Number.isNaN(num(f.emergency)) ? "Use numbers only." : "",
  };

  const addGoal = () => {
    setGoalError("");
    const amount = parseRupees(goal.amount);
    const year = Number(goal.year);
    const thisYear = new Date().getFullYear();
    if (goal.name.trim().length < 2) return setGoalError("Give the goal a name, like Home deposit.");
    if (Number.isNaN(amount) || amount <= 0) return setGoalError("Enter how much the goal needs, in rupees.");
    if (!/^\d{4}$/.test(goal.year) || year < thisYear || year > 2100) return setGoalError(`Enter the year you need it by, from ${thisYear} onwards.`);
    if (goals.length >= 10) return setGoalError("You can keep up to 10 goals.");
    setGoals((g) => [...g, { name: goal.name.trim(), target_amount: amount, target_year: year }]);
    setGoal({ name: "", amount: "", year: "" });
    setSaved(false);
  };

  const save = async () => {
    setSubmitted(true);
    setSaveError("");
    setSaved(false);
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      setData(await api<Finances>(`/clients/${id}/finances`, {
        method: "PUT",
        body: { monthly_income: num(f.income), monthly_expenses: num(f.expenses), monthly_emi: num(f.emi), emergency_fund: num(f.emergency), goals },
      }));
      setSaved(true);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <Screen>{error ? <ErrorNote message={error} /> : <Loading />}</Screen>;
  const show = (k: keyof typeof problems) => (submitted ? problems[k] || undefined : undefined);

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub="What comes in, what goes out, and what you are saving for. Your adviser uses this to judge how much you can invest.">Your money plan</H1>

      {data.set && (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
            <Stat icon="trending-up-outline" label="Left over each month" value={inr(data.surplus)} attention={data.surplus < 0}
              hint={data.surplus < 0 ? "You spend more than you earn" : `${data.savings_rate_pct}% of your income`} />
            <Stat icon="umbrella-outline" label="Emergency fund" value={`${data.emergency_months} months`} attention={data.emergency_months < 3}
              hint={data.emergency_months < 3 ? "Under 3 months of spending" : "of your monthly spending"} />
          </View>
          {data.emi_share_pct > 40 && (
            <Notice tone="warning" icon="alert-circle-outline">Loan repayments take {data.emi_share_pct}% of your income. Your adviser will take this into account.</Notice>
          )}
        </>
      )}

      <Card title="Each month" icon="wallet-outline" sub="Round figures are fine.">
        <Money label="Take-home income" value={f.income} onChange={(v) => set("income", v)} hint="After tax, in rupees a month" error={show("income")} />
        <Money label="Living expenses" value={f.expenses} onChange={(v) => set("expenses", v)} hint="Rent, food, bills, school fees. Leave out loan repayments" error={show("expenses")} />
        <Money label="Loan repayments (EMIs)" value={f.emi} onChange={(v) => set("emi", v)} hint="Home, car, personal and card loans together" error={show("emi")} />
      </Card>

      <Card title="Set aside" icon="umbrella-outline">
        <Money label="Emergency fund" value={f.emergency} onChange={(v) => set("emergency", v)} hint="Savings you could use straight away" error={show("emergency")} />
      </Card>

      <Card title="Goals" icon="flag-outline" sub="What the money is for, and by when.">
        {goals.length === 0 && <Body muted>No goals yet. Add one below.</Body>}
        {goals.map((g, i) => {
          const saved_goal = data.goals.find((x) => x.name === g.name && x.target_year === g.target_year && x.target_amount === g.target_amount);
          return (
            <View key={`${g.name}-${i}`} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: c.line, paddingVertical: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: c.ink, fontWeight: "600", flex: 1 }}>{g.name}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove goal ${g.name}`} hitSlop={8}
                  onPress={() => { setGoals((all) => all.filter((_, j) => j !== i)); setSaved(false); }}>
                  <Text style={{ color: c.ink3, fontSize: 13 }}>Remove</Text>
                </Pressable>
              </View>
              <Text style={{ color: c.ink2, marginTop: 2 }}>{inr(g.target_amount)} by {g.target_year}</Text>
              {saved_goal?.monthly_needed_without_growth != null ? (
                <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>
                  About {inr(saved_goal.monthly_needed_without_growth)} a month by saving alone, with no investment growth assumed.
                </Text>
              ) : <View style={{ marginTop: 4 }}><Badge tone="warning" label="Not saved yet" /></View>}
            </View>
          );
        })}
        <View style={{ borderTopWidth: 1, borderTopColor: c.line, marginTop: 8, paddingTop: 12 }}>
          <Field label="Goal" value={goal.name} onChangeText={(v) => setGoal({ ...goal, name: v })} placeholder="For example Home deposit" maxLength={80} />
          <Money label="Amount needed" value={goal.amount} onChange={(v) => setGoal({ ...goal, amount: v })} hint="In rupees, in today's money" />
          <Field label="Year you need it by" value={goal.year} onChangeText={(v) => setGoal({ ...goal, year: v })} keyboardType="number-pad" maxLength={4}
            placeholder={String(new Date().getFullYear() + 5)} />
          {!!goalError && <ErrorNote message={goalError} />}
          <Button label="Add goal" variant="secondary" icon="add" onPress={addGoal} />
        </View>
      </Card>

      {!!saveError && <ErrorNote message={saveError} />}
      {submitted && Object.values(problems).some(Boolean) && <ErrorNote message="Fix the highlighted amounts to save." />}
      {saved && <Notice tone="good">Saved. Your adviser can see this, and it is used for your tax estimates.</Notice>}
      <Button label="Save my money plan" icon="checkmark" busy={busy} onPress={save} />
      {data.set && data.updated_at && (
        <View style={{ marginTop: 14 }}>
          <Rows items={[["Last saved", new Date(data.updated_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })]]} />
        </View>
      )}
      <Body muted small style={{ marginTop: 10 }}>These are your own figures. Nothing here is a promise of returns.</Body>
    </Screen>
  );
}
