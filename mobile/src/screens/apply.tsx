// Advisers applying to join the firm on the phone. Same API as the web page: the firm approves before any access.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { api, ApiError, storage } from "../api";
import type { AuthProps } from "../nav";
import { Body, Button, Card, Checkbox, ErrorNote, Field, H1, LinkText, Notice, Screen } from "../ui";
import { emailProblem, mobileProblem, passwordProblem } from "../validation";

interface Application {
  name: string; email: string; status: "pending" | "approved" | "rejected"; firm: string;
  auto_approve_at: string | null; simulated: boolean; decision_note: string;
}
type Form = { name: string; email: string; mobile: string; nism_xa: string; nism_xb: string; years: string; password: string; confirm: string; accept: boolean };

// Only the lookup token is kept, so reopening the app shows the same application. It cannot sign anyone in.
const KEY = "magellan.adviser-application";
const CERT = /^[A-Za-z0-9][A-Za-z0-9/-]{5,39}$/;

function problems(f: Form): Partial<Record<keyof Form, string>> {
  const years = Number(f.years);
  return {
    name: f.name.trim().length < 2 ? "Enter your full name." : "",
    email: emailProblem(f.email),
    mobile: mobileProblem(f.mobile),
    nism_xa: CERT.test(f.nism_xa.trim()) ? "" : "Enter your NISM Series X-A certificate number.",
    nism_xb: !CERT.test(f.nism_xb.trim()) ? "Enter your NISM Series X-B certificate number."
      : f.nism_xb.trim().toUpperCase() === f.nism_xa.trim().toUpperCase() ? "X-A and X-B certificates have different numbers." : "",
    years: f.years === "" || !Number.isInteger(years) || years < 0 || years > 60 ? "Enter whole years, from 0 to 60." : "",
    password: passwordProblem(f.password, f.email.trim()),
    confirm: !f.confirm ? "Type the password again." : f.confirm !== f.password ? "The passwords do not match." : "",
    accept: f.accept ? "" : "Tick this box to agree to the terms and privacy notice.",
  };
}

function Waiting({ token, onReset, onSignIn }: { token: string; onReset: () => void; onSignIn: () => void }) {
  const [app, setApp] = useState<Application | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const load = useCallback(() => api<Application>(`/auth/adviser-applications/status?token=${encodeURIComponent(token)}`)
    .then((a) => { setApp(a); setError(""); })
    .catch((e) => { if (e instanceof ApiError && e.status === 404) onReset(); else setError((e as Error).message); }), [token, onReset]);
  useEffect(() => {
    void load();
    const t = setInterval(() => { setNow(Date.now()); if (!app || app.status === "pending") void load(); }, 2000);
    return () => clearInterval(t);
  }, [load, app]);

  if (!app) return error ? <ErrorNote message={error} /> : <Body muted>Loading your application…</Body>;
  if (app.status === "approved") {
    return (
      <>
        <Notice tone="good">{`${app.firm} approved your application.${app.simulated ? " This approval is simulated for the demo: the sandbox has no firm office." : ""}`}</Notice>
        <Body>{`Sign in with ${app.email} and the password you chose.`}</Body>
        <Button label="Go to Advisor sign in" onPress={async () => { await storage.deleteItemAsync(KEY); onSignIn(); }} style={{ marginTop: 12 }} />
      </>
    );
  }
  if (app.status === "rejected") {
    return (
      <>
        <ErrorNote message={`${app.firm} did not approve this application.${app.decision_note ? ` Reason: ${app.decision_note}` : ""}`} />
        <Button label="Start a new application" variant="secondary" onPress={async () => { await storage.deleteItemAsync(KEY); onReset(); }} />
      </>
    );
  }
  const left = app.auto_approve_at ? Math.max(0, Math.ceil((new Date(app.auto_approve_at).getTime() - now) / 1000)) : null;
  return (
    <>
      <Notice icon="time-outline">{`Thanks, ${app.name.split(" ")[0]}. Your application is with ${app.firm} for approval. You cannot sign in until it is approved.`}</Notice>
      {left !== null && (
        <Card title="Demo" icon="flask-outline">
          <Body>{`The sandbox has no firm office, so the firm's approval is simulated ${left > 0 ? `in ${left} second${left === 1 ? "" : "s"}` : "now"}. A real firm's administrator approves on the Team page.`}</Body>
        </Card>
      )}
      <Body muted small style={{ marginTop: 10 }}>Your NISM certificate numbers are recorded as entered. The sandbox does not check them with NISM.</Body>
      {!!error && <ErrorNote message={error} />}
    </>
  );
}

export function AdviserApply({ navigation }: AuthProps<"AdviserApply">) {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [f, setF] = useState<Form>({ name: "", email: "", mobile: "", nism_xa: "", nism_xb: "", years: "", password: "", confirm: "", accept: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { storage.getItemAsync(KEY).then((t) => { setToken(t); setReady(true); }); }, []);
  const reset = useCallback(() => setToken(null), []);
  const p = problems(f);
  const show = (k: keyof Form) => (submitted ? p[k] || undefined : undefined);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (Object.values(p).some(Boolean)) return;
    setBusy(true);
    try {
      const r = await api<{ status_token: string }>("/auth/adviser-applications", {
        body: { name: f.name.trim(), email: f.email.trim().toLowerCase(), mobile: f.mobile, password: f.password, nism_xa: f.nism_xa.trim(),
          nism_xb: f.nism_xb.trim(), experience_years: Number(f.years), accept_terms: f.accept },
      });
      await storage.setItemAsync(KEY, r.status_token);
      setToken(r.status_token);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!ready) return null;
  return (
    <Screen edges={["bottom"]}>
      <H1 sub={token ? undefined : "For SEBI-registered investment advisers. The firm approves every adviser before they can see any client."}>
        {token ? "Your application" : "Apply to join as an adviser"}
      </H1>
      {token ? <Waiting token={token} onReset={reset} onSignIn={() => navigation.replace("SignIn", { portal: "advisor" })} /> : (
        <View>
          <Field label="Full name" value={f.name} onChangeText={(v) => set("name", v)} autoComplete="name" error={show("name")} />
          <Field label="Work email" value={f.email} onChangeText={(v) => set("email", v)} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" error={show("email")} />
          <Field label="Mobile" value={f.mobile} onChangeText={(v) => set("mobile", v.replace(/\D/g, "").slice(0, 10))} keyboardType="number-pad" error={show("mobile")} />
          <Field label="NISM Series X-A certificate no." value={f.nism_xa} onChangeText={(v) => set("nism_xa", v)} autoCapitalize="characters" autoCorrect={false} error={show("nism_xa")} />
          <Field label="NISM Series X-B certificate no." value={f.nism_xb} onChangeText={(v) => set("nism_xb", v)} autoCapitalize="characters" autoCorrect={false} error={show("nism_xb")}
            hint="SEBI requires both certifications for anyone giving investment advice (IA Regulations, reg. 7)." />
          <Field label="Years of advisory experience" value={f.years} onChangeText={(v) => set("years", v.replace(/\D/g, "").slice(0, 2))} keyboardType="number-pad" error={show("years")} />
          <Field label="Password" value={f.password} onChangeText={(v) => set("password", v)} secure autoComplete="new-password" error={show("password")} />
          <Field label="Confirm password" value={f.confirm} onChangeText={(v) => set("confirm", v)} secure autoComplete="new-password" error={show("confirm")} />
          <Checkbox checked={f.accept} onChange={(v) => set("accept", v)} error={show("accept")}>I agree to the Terms of Service and Privacy Notice.</Checkbox>
          {!!error && <ErrorNote message={error} />}
          <Button label="Submit application" busy={busy} onPress={submit} />
          <View style={{ marginTop: 16 }}><LinkText label="Already approved? Advisor sign in" onPress={() => navigation.replace("SignIn", { portal: "advisor" })} /></View>
        </View>
      )}
    </Screen>
  );
}
