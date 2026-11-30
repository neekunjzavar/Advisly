// Opening an account, signing in and resetting a password, all on the phone.
import { Ionicons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { API_URL, api, ApiError, type Session } from "../api";
import type { AuthProps } from "../nav";
import { useDemoMode } from "../demo";
import { useSession } from "../session";
import { Ledger, Ruling } from "../motion";
import { DISPLAY, useTheme } from "../theme";
import { Body, Button, Card, Checkbox, ErrorNote, Field, H1, LinkText, Logo, Notice, Screen, Segmented } from "../ui";
import { emailProblem, mobileProblem, PASSWORD_RULES, passwordProblem } from "../validation";

const openLegal = (page: "terms" | "privacy") => WebBrowser.openBrowserAsync(`${API_URL}/${page}/`);

// The promise beside every sign-in screen on a wide screen, and at the top of Welcome on a phone.
function Promise() {
  const { c } = useTheme();
  const points: [React.ComponentProps<typeof Ionicons>["name"], string][] = [
    ["calendar-outline", "Your portfolio is looked after every day, not once a year."],
    ["person-outline", "A SEBI-registered adviser reviews every recommendation."],
    ["finger-print-outline", "Nothing changes until you say yes."],
  ];
  return (
    <View style={{ gap: 18 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Logo size={40} />
        <Text style={{ color: c.ink, fontSize: 24, fontFamily: DISPLAY }}>Advisly</Text>
      </View>
      {/* The ledger: a bound page whose rules ink in, the book Advisly keeps for you. */}
      <View style={{ alignItems: "center", marginVertical: 4 }}>
        <Ledger size={236} />
      </View>
      <View>
        <Text accessibilityRole="header" style={{ color: c.ink, fontSize: 34, lineHeight: 40, fontFamily: DISPLAY }}>
          Thoughtful advice for your money, always on your terms.
        </Text>
        <View style={{ marginTop: 10, height: 6, borderTopWidth: 2, borderBottomWidth: 1, borderColor: c.rule }} />
        <Text style={{ color: c.ink2, fontSize: 16, marginTop: 10, lineHeight: 23 }}>
          Open an advisory account in about five minutes, right here on your phone.
        </Text>
      </View>
      <View style={{ gap: 14 }}>
        {points.map(([icon, text]) => (
          <View key={text} style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <Ionicons name={icon} size={20} color={c.mark} />
            <Text style={{ color: c.ink2, flex: 1, fontSize: 15, lineHeight: 21 }}>{text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const Footnote = () => <Body muted small>Northstar Sandbox Advisors · SEBI registration shown is fictional. All data is synthetic.</Body>;

/** Wider than this, the sign-in screens split in two like the website: the promise on the left, the form on the right. */
const SPLIT_AT = 900;

/**
 * The frame for every sign-in screen. On a phone it is the ordinary page. On a wide screen (a tablet, or the app in a desktop
 * browser) the page splits in half so nothing stretches across the window.
 */
function AuthScreen({ children, edges = ["bottom"], promiseOnPhone = false }: {
  children: React.ReactNode; edges?: ("top" | "bottom")[]; promiseOnPhone?: boolean;
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  if (width < SPLIT_AT) {
    return (
      <Screen edges={edges}>
        {promiseOnPhone ? <View style={{ paddingTop: 8, gap: 18 }}><Promise />{children}<Footnote /></View> : children}
      </Screen>
    );
  }
  // The halves fill the whole page, so the line between them runs from top to bottom; a long form makes the page taller.
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: c.bg, overflow: "hidden" }}>
      <Ruling />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View style={{ flex: 1, flexDirection: "row", minHeight: 560 }}>
            <View style={{ flex: 1, justifyContent: "space-between", paddingVertical: 40, paddingLeft: 40, paddingRight: 48, borderRightWidth: 1, borderRightColor: c.line }}>
              <View style={{ flex: 1, justifyContent: "center", maxWidth: 520 }}><Promise /></View>
              <Footnote />
            </View>
            <View style={{ flex: 1.1, justifyContent: "center", alignItems: "center", paddingVertical: 40, paddingHorizontal: 48 }}>
              <View style={{ width: "100%", maxWidth: 460, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 28,
                boxShadow: `0 1px 0 ${c.shadow}, 0 18px 40px -18px ${c.shadow}` }}>{children}</View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Welcome({ navigation }: AuthProps<"Welcome">) {
  return (
    <AuthScreen edges={["top", "bottom"]} promiseOnPhone>
      <View style={{ marginTop: 8 }}>
        <Button label="Open an account" icon="person-add-outline" onPress={() => navigation.navigate("SignUp")} />
        <Button label="Client sign in" variant="secondary" onPress={() => navigation.navigate("SignIn", { portal: "client" })} />
        <View style={{ marginTop: 16, alignItems: "center" }}>
          <LinkText label="Adviser? Sign in here" onPress={() => navigation.navigate("SignIn", { portal: "advisor" })} />
        </View>
      </View>
    </AuthScreen>
  );
}

/** A staff invitation from the firm's administrator: open the link from the email, or paste it here. */
export function AcceptInvite({ route, navigation }: AuthProps<"Invite">) {
  const { signIn } = useSession();
  const [token, setToken] = useState(route.params?.token ?? "");
  const [pasted, setPasted] = useState("");
  const [invite, setInvite] = useState<{ name: string; email: string; role: string; firm: string } | null>(null);
  const [lookup, setLookup] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = (t: string) => {
    setToken(t);
    setLookup("");
    api<{ name: string; email: string; role: string; firm: string }>(`/auth/invitations/${encodeURIComponent(t)}`)
      .then(setInvite).catch((e) => setLookup((e as Error).message));
  };
  useEffect(() => { if (route.params?.token) load(route.params.token); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const problem = invite ? passwordProblem(password, invite.email) : "";
  const mismatch = !confirm ? "Type the password again." : confirm !== password ? "The passwords do not match." : "";
  const submit = async () => {
    setSubmitted(true);
    if (problem || mismatch) return;
    setBusy(true);
    setError("");
    try {
      await signIn(await api<Session>("/auth/invitations/accept", { body: { token, password } }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (!invite) {
    return (
      <AuthScreen>
        <H1 sub="Open the link in the email from your firm's administrator, or paste the link here.">Accept an invitation</H1>
        <Field label="Invitation link" value={pasted} onChangeText={setPasted} autoCapitalize="none" autoCorrect={false} />
        {!!lookup && <ErrorNote message={lookup} />}
        <Button label="Continue" disabled={!pasted.trim()} onPress={() => { const m = pasted.match(/token=([^&\s]+)/); load(m ? m[1] : pasted.trim()); }} />
        <View style={{ alignItems: "center", marginTop: 18 }}>
          <LinkText label="Already joined? Advisor sign in" onPress={() => navigation.navigate("SignIn", { portal: "advisor" })} />
        </View>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen>
      <H1 sub={`${invite.name}, you are invited as ${invite.role === "adviser" ? "an adviser" : "a compliance officer"}. Choose a password to finish.`}>{`Join ${invite.firm}`}</H1>
      <Field label="Work email" value={invite.email} editable={false} />
      <Field label="Password" value={password} onChangeText={setPassword} secure autoComplete="new-password" textContentType="newPassword"
        error={submitted ? problem || undefined : undefined} hint="8+ characters with upper and lower case, a number and a symbol" />
      <Field label="Confirm password" value={confirm} onChangeText={setConfirm} secure autoComplete="new-password" error={submitted ? mismatch || undefined : undefined} />
      {!!error && <ErrorNote message={error} />}
      <Button label="Join and sign in" busy={busy} onPress={submit} />
    </AuthScreen>
  );
}

export function SignIn({ navigation, route }: AuthProps<"SignIn">) {
  const { signIn } = useSession();
  const [portal, setPortal] = useState<"client" | "advisor">(route.params?.portal ?? "client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    if (emailProblem(email)) return setError("Enter the email address you signed up with.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    try {
      await signIn(await api<Session>("/auth/login", { body: { email: email.trim(), password, portal } }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <Segmented value={portal} onChange={(v) => { setPortal(v); setError(""); }}
        options={[{ value: "client", label: "Client sign in" }, { value: "advisor", label: "Advisor sign in" }]} />
      <View style={{ height: 14 }} />
      <H1 sub={portal === "advisor" ? "For advisers and staff of a registered firm. Access comes from your firm's invitation." : "Your portfolio, your adviser's advice and your plan."}>
        {portal === "advisor" ? "Advisor sign in" : "Client sign in"}
      </H1>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
        autoComplete="email" textContentType="username" returnKeyType="next" />
      <Field label="Password" value={password} onChangeText={setPassword} secure autoComplete="current-password" textContentType="password"
        returnKeyType="go" onSubmitEditing={submit} />
      {!!error && <ErrorNote message={error} />}
      <Button label="Sign in" busy={busy} onPress={submit} />
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 18 }}>
        <LinkText label="Forgot password?" onPress={() => navigation.navigate("Forgot")} />
        {portal === "client" ? <LinkText label="Open an account" onPress={() => navigation.replace("SignUp")} />
          : <LinkText label="New adviser? Apply" onPress={() => navigation.navigate("AdviserApply")} />}
      </View>
      {portal === "advisor" && (
        <View style={{ alignItems: "center", marginTop: 16 }}>
          <LinkText label="Have an invitation from your firm?" onPress={() => navigation.navigate("Invite", {})} />
        </View>
      )}
    </AuthScreen>
  );
}

type SignupForm = {
  name: string; email: string; mobile: string; category: "individual" | "huf"; gender: "" | "F" | "M" | "O"; address: string;
  password: string; confirm: string; accept: boolean;
};

/** Shown wherever demo mode changes what happens, so nobody mistakes it for a real verification. */
export function DemoNotice({ children }: { children: React.ReactNode }) {
  return <Notice tone="warning" icon="flask-outline">{children}</Notice>;
}

export function SignUp({ navigation }: AuthProps<"SignUp">) {
  const { c } = useTheme();
  const { signIn } = useSession();
  const [f, setF] = useState<SignupForm>({ name: "", email: "", mobile: "", category: "individual", gender: "", address: "", password: "", confirm: "", accept: false });
  const { demo, offered, set: setDemo } = useDemoMode();
  const [submitted, setSubmitted] = useState(false);
  const [server, setServer] = useState<Partial<Record<keyof SignupForm, string>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<{ terms_version: string; privacy_version: string } | null>(null);

  useEffect(() => { api("/legal").then(setVersions).catch(() => setVersions(null)); }, []);

  const set = <K extends keyof SignupForm>(k: K, v: SignupForm[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setServer((s) => ({ ...s, [k]: undefined }));
  };
  const problems: Partial<Record<keyof SignupForm, string>> = {
    name: f.name.trim().length < 2 ? "Enter your full name as it appears on your PAN." : /^[A-Za-z][A-Za-z .'-]*$/.test(f.name.trim()) ? "" : "Use letters, spaces, dots, hyphens or apostrophes only.",
    email: emailProblem(f.email),
    mobile: mobileProblem(f.mobile),
    gender: f.gender ? "" : "Choose your gender.",
    address: f.address.trim().length < 5 ? "Enter your address." : "",
    password: passwordProblem(f.password, f.email.trim()),
    confirm: !f.confirm ? "Type the password again." : f.confirm !== f.password ? "The passwords do not match." : "",
    accept: f.accept ? "" : "Tick this box to agree to the terms and privacy notice.",
  };
  const show = (k: keyof SignupForm) => server[k] ?? (submitted ? problems[k] || undefined : undefined);

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      const s = await api<Session>("/auth/signup", {
        body: {
          name: f.name.trim().replace(/\s+/g, " "), email: f.email.trim().toLowerCase(), mobile: f.mobile, password: f.password,
          category: f.category, accept_terms: true, ...(versions ?? {}),
          demo, gender: f.gender, address: f.address.trim().replace(/\s+/g, " "),
        },
      });
      await signIn(s);
    } catch (e) {
      const err = e as ApiError;
      const msg = err.message;
      if (err.status === 409 && /email/i.test(msg)) setServer({ email: msg });
      else if (/^password/i.test(msg) || /password/i.test(msg)) setServer({ password: msg });
      else if (/^mobile/i.test(msg)) setServer({ mobile: msg });
      else setError(msg);
      setBusy(false);
    }
  };

  return (
    <AuthScreen>
      <H1 sub="About five minutes. Next you verify your identity, answer a few questions about risk, and sign your agreement.">Open an advisory account</H1>
      {offered && !demo && (
        <Card icon="flask-outline" title="Showing this to an audience?" sub="Without demo mode an identity check can fail or wait for a compliance officer.">
          <Button label="Turn on demo mode" variant="secondary" onPress={() => setDemo(true)} />
        </Card>
      )}
      {demo && (
        <>
          <DemoNotice>
            Demo mode is on. An account opened now passes the identity record checks (Aadhaar OTP, DigiLocker, ID cards and CKYC) on
            simulated results, and its agreement is drafted without an adviser. The photo and video check are still real: you upload a photo of
            yourself and must be in front of the camera. Never enter a real Aadhaar or PAN.
          </DemoNotice>
          <LinkText label="Turn demo mode off" onPress={() => setDemo(false)} />
          <View style={{ height: 12 }} />
        </>
      )}
      <Field label="Full name" value={f.name} onChangeText={(v) => set("name", v)} autoComplete="name" textContentType="name" error={show("name")} />
      <Field label="Email" value={f.email} onChangeText={(v) => set("email", v)} autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
        autoComplete="email" textContentType="emailAddress" error={show("email")} />
      <Field label="Mobile" value={f.mobile} onChangeText={(v) => set("mobile", v.replace(/\D/g, "").slice(0, 10))} keyboardType="number-pad"
        autoComplete="tel" textContentType="telephoneNumber" placeholder="10 digits" hint="+91 Indian mobile number" error={show("mobile")} />
      <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 6 }}>Account type</Text>
      <Segmented value={f.category} onChange={(v) => set("category", v)}
        options={[{ value: "individual", label: "Individual" }, { value: "huf", label: "HUF" }]} />
      <View style={{ height: 12 }} />
      <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 6 }}>Gender</Text>
      <Segmented value={f.gender as "F"} onChange={(v) => set("gender", v)}
        options={[{ value: "F", label: "Female" }, { value: "M", label: "Male" }, { value: "O", label: "Other" }]} />
      {!!show("gender") && <Text style={{ color: c.critical, fontSize: 13, marginTop: -6, marginBottom: 10 }}>{show("gender")}</Text>}
      <View style={{ height: 6 }} />
      <Field label="Address" value={f.address} onChangeText={(v) => set("address", v)} autoComplete="street-address" textContentType="fullStreetAddress"
        maxLength={300} error={show("address")} hint="The simulated Aadhaar and DigiLocker records return this gender and address." />
      <Field label="Password" value={f.password} onChangeText={(v) => set("password", v)} secure autoComplete="new-password"
        textContentType="newPassword" error={show("password")} />
      <View style={{ marginTop: -6, marginBottom: 14, gap: 4 }} accessibilityLabel="Password rules">
        {PASSWORD_RULES.map((r) => {
          const ok = r.test(f.password);
          return (
            <View key={r.key} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name={ok ? "checkmark-circle" : "ellipse-outline"} size={15} color={ok ? c.good : c.ink3} />
              <Text style={{ color: ok ? c.good : c.ink3, fontSize: 13 }}>{r.label}</Text>
            </View>
          );
        })}
      </View>
      <Field label="Confirm password" value={f.confirm} onChangeText={(v) => set("confirm", v)} secure autoComplete="new-password"
        textContentType="newPassword" error={show("confirm")} />
      <Checkbox checked={f.accept} onChange={(v) => set("accept", v)} error={show("accept")}>
        <Text style={{ color: c.ink2, lineHeight: 20 }}>
          I agree to the <LinkText label="Terms of Service" onPress={() => openLegal("terms")} /> and{" "}
          <LinkText label="Privacy Notice" onPress={() => openLegal("privacy")} />, and to receive account messages by email and SMS.
        </Text>
      </Checkbox>
      {!!error && <ErrorNote message={error} />}
      {submitted && Object.values(problems).some(Boolean) && !error && <ErrorNote message="Fix the highlighted fields to continue." />}
      <Button label="Create account" busy={busy} onPress={submit} />
      <View style={{ flexDirection: "row", justifyContent: "center", marginTop: 18, gap: 6 }}>
        <Body>Already have an account?</Body>
        <LinkText label="Sign in" onPress={() => navigation.replace("SignIn")} />
      </View>
    </AuthScreen>
  );
}

interface SandboxMail { to: string; subject?: string; body: string }

export function Forgot({ navigation }: AuthProps<"Forgot">) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ message: string; sandbox_message?: SandboxMail } | null>(null);

  const submit = async () => {
    setError("");
    if (emailProblem(email)) return setError("Enter the email address on your account.");
    setBusy(true);
    try {
      setDone(await api("/auth/password/forgot", { body: { email: email.trim() } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const token = done?.sandbox_message?.body.match(/token=([A-Za-z0-9_-]+)/)?.[1];
  return (
    <AuthScreen>
      <H1 sub="We will email you a link to choose a new password. It works once, for 30 minutes.">Reset your password</H1>
      {done ? (
        <>
          <Notice>{done.message}</Notice>
          {done.sandbox_message ? (
            <Card title="Sandbox mailbox" icon="mail-open-outline" sub={`No email service is set up, so the message to ${done.sandbox_message.to} is shown here.`}>
              <Body>{done.sandbox_message.body.replace(/https?:\/\/\S+/, "").trim()}</Body>
              {!!token && <Button label="Open the reset link" onPress={() => navigation.navigate("Reset", { token })} />}
            </Card>
          ) : (
            <Body>
              Open the email from Advisly and tap its button to choose a new password, then sign in here with it. If the
              email is not in your inbox within a few minutes, check your spam folder.
            </Body>
          )}
          <Button label="Back to sign in" variant="secondary" onPress={() => navigation.navigate("SignIn")} />
          <LinkText label="I have a reset code" onPress={() => navigation.navigate("Reset", {})} />
        </>
      ) : (
        <>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          {!!error && <ErrorNote message={error} />}
          <Button label="Send reset link" busy={busy} onPress={submit} />
        </>
      )}
    </AuthScreen>
  );
}

export function Reset({ navigation, route }: AuthProps<"Reset">) {
  const [token, setToken] = useState(route.params?.token ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState<{ message: string; portal: "client" | "advisor" } | null>(null);
  const problem = passwordProblem(password);
  const mismatch = !confirm ? "Type the password again." : confirm !== password ? "The passwords do not match." : "";

  // A link opened from the email is checked first, so nobody types a new password into a dead link.
  useEffect(() => {
    const given = route.params?.token;
    if (!given) return;
    api<{ valid: boolean }>("/auth/password/reset/check", { body: { token: given } })
      .then((r) => setExpired(!r.valid))
      .catch(() => undefined);
  }, [route.params?.token]);

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (problem || mismatch || token.trim().length < 20) return;
    setBusy(true);
    try {
      setDone(await api<{ message: string; portal: "client" | "advisor" }>("/auth/password/reset", { body: { token: token.trim(), password } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthScreen>
        <H1 sub="Every device that was signed in to your account has been signed out.">Password changed</H1>
        <Notice tone="good">{done.message} We have also emailed you to confirm the change.</Notice>
        <Button label="Go to sign in" onPress={() => navigation.reset({ index: 0, routes: [{ name: "Welcome" }, { name: "SignIn", params: { portal: done.portal } }] })} />
      </AuthScreen>
    );
  }

  if (expired) {
    return (
      <AuthScreen>
        <H1 sub="Reset links work once, for 30 minutes, and only the newest one works.">This link can't be used</H1>
        <ErrorNote message="This reset link has expired or was already used." />
        <Button label="Send me a new link" onPress={() => navigation.navigate("Forgot")} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <H1 sub="After saving, every device signed in to your account is signed out.">Choose a new password</H1>
      {!route.params?.token && (
        <Field label="Reset code" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false}
          hint="The code after token= at the end of the link in your email" error={submitted && token.trim().length < 20 ? "Paste the code from your reset email." : undefined} />
      )}
      <Field label="New password" value={password} onChangeText={setPassword} secure autoComplete="new-password" textContentType="newPassword"
        error={submitted ? problem || undefined : undefined} hint="8+ characters with upper and lower case, a number and a symbol" />
      <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} secure autoComplete="new-password"
        error={submitted ? mismatch || undefined : undefined} />
      {!!error && <ErrorNote message={error} />}
      <Button label="Save new password" busy={busy} onPress={submit} />
    </AuthScreen>
  );
}
