// Account settings, password change, and the biometric lock screen. Shared by clients and staff.
import * as WebBrowser from "expo-web-browser";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { Linking, Platform, Pressable, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { API_URL, api, type Session } from "../api";
import { useLoad, useSession } from "../session";
import { useTheme, type ThemeChoice } from "../theme";
import { Body, Button, Card, ErrorNote, Field, H1, Logo, Notice, Rows, Screen, Segmented, titleCase } from "../ui";
import { passwordProblem } from "../validation";

function Toggle({ label, sub, value, onChange, disabled }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.ink, fontWeight: "600" }}>{label}</Text>
        {!!sub && <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{sub}</Text>}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled}
        trackColor={{ true: c.brand, false: c.surface3 }} thumbColor={Platform.OS === "android" ? c.surface : undefined} />
    </View>
  );
}

interface SystemStatus { llm_provider: string; llm_model: string; llm_available: boolean }

/** Which AI model is answering right now, or that the rule-based fallbacks are in use. */
function AiStatus() {
  const { data } = useLoad(() => api<SystemStatus>("/system"));
  if (!data) return null;
  const label = data.llm_provider === "offline" ? "AI off: rule-based fallbacks" : !data.llm_available ? "AI model unreachable: rule-based fallbacks"
    : data.llm_provider === "vllm" ? `Private model · ${data.llm_model}` : "Claude API";
  return (
    <Card title="AI and data" icon="hardware-chip-outline">
      <Rows items={[["AI", label], ["Data", "Sandbox · synthetic"]]} />
    </Card>
  );
}

export function AccountScreen() {
  const { c, choice, setChoice } = useTheme();
  const { session, biometric, setBiometric, push, retryPush, signOut } = useSession();
  const navigation = useNavigation<any>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [note, setNote] = useState("");
  const user = session!.user;

  const toggleBio = async (on: boolean) => {
    setNote((await setBiometric(on)) ?? "");
  };

  return (
    <Screen>
      <H1>Account</H1>
      <Card title="Profile" icon="person-outline">
        <Rows items={[["Name", user.name], ["Email", user.email], ["Role", titleCase(user.role)]]} />
      </Card>
      <Card title="Security" icon="lock-closed-outline">
        <Toggle label={`Unlock with ${biometric.label}`} value={biometric.enabled} onChange={toggleBio} disabled={!biometric.available}
          sub={biometric.available ? "Asked when you open the app, and after a minute away." : "Set up a fingerprint or face on this phone first."} />
        {!!note && <ErrorNote message={note} />}
        <Button label="Change password" variant="secondary" icon="key-outline" onPress={() => navigation.navigate("ChangePassword")} />
      </Card>
      <Card title="Notifications" icon="notifications-outline">
        {push?.state === "on" && <Notice tone="good">On. We notify you when your adviser sends a recommendation, your agreement is ready, or your identity check is decided.</Notice>}
        {push?.state === "denied" && (
          <>
            <Body>Notifications are turned off for Advisly in your phone's settings.</Body>
            <Button label="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
          </>
        )}
        {push?.state === "unavailable" && (
          <>
            <Body>{push.reason}</Body>
            <Button label="Try again" variant="secondary" onPress={retryPush} />
          </>
        )}
        {!push && <Body muted>Checking…</Body>}
      </Card>
      <AiStatus />
      <Card title="Appearance" icon="contrast-outline">
        <Segmented<ThemeChoice> value={choice} onChange={setChoice}
          options={[{ value: "system", label: "Automatic" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      </Card>
      <Card title="Legal" icon="document-text-outline">
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${API_URL}/terms/`)} style={{ paddingVertical: 8 }}>
          <Text style={{ color: c.brand, fontWeight: "600" }}>Terms of Service</Text>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${API_URL}/privacy/`)} style={{ paddingVertical: 8 }}>
          <Text style={{ color: c.brand, fontWeight: "600" }}>Privacy Notice</Text>
        </Pressable>
      </Card>
      <Button label="Sign out" variant="secondary" icon="log-out-outline" onPress={signOut} />
      <Body muted small style={{ marginTop: 14, textAlign: "center" }}>Northstar Sandbox Advisors · fictional SEBI registration</Body>
    </Screen>
  );
}

export function ChangePasswordScreen() {
  const { session, signIn } = useSession();
  const navigation = useNavigation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const problem = passwordProblem(next, session?.user.email) || (next && next === current ? "Choose a password different from your current one." : "");
  const mismatch = !confirm ? "Type the new password again." : confirm !== next ? "The passwords do not match." : "";

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (!current || problem || mismatch) return;
    setBusy(true);
    try {
      await signIn(await api<Session>("/auth/password/change", { body: { current_password: current, new_password: next } }));
      setSaved(true);
      setTimeout(() => navigation.goBack(), 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={["bottom"]}>
      <H1 sub="Every other session on your account will be signed out.">Change password</H1>
      <Field label="Current password" value={current} onChangeText={setCurrent} secure autoComplete="current-password"
        error={submitted && !current ? "Enter your current password." : undefined} />
      <Field label="New password" value={next} onChangeText={setNext} secure autoComplete="new-password" textContentType="newPassword"
        hint="8+ characters with upper and lower case, a number and a symbol" error={submitted ? problem || undefined : undefined} />
      <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} secure autoComplete="new-password"
        error={submitted ? mismatch || undefined : undefined} />
      {!!error && <ErrorNote message={error} />}
      {saved && <Notice tone="good">Password changed.</Notice>}
      <Button label="Change password" busy={busy} onPress={submit} />
    </Screen>
  );
}

/** Shown over the app when biometric unlock is on and the app has been away. */
export function LockScreen() {
  const { c } = useTheme();
  const { biometric, unlock, signOut, session } = useSession();
  const [error, setError] = useState("");
  const tryUnlock = async () => {
    setError("");
    if (!(await unlock())) setError(`${biometric.label} was not recognised. Try again, or sign out.`);
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 }}>
      <Logo size={64} />
      <Text style={{ color: c.ink, fontSize: 22, fontWeight: "700" }}>Advisly is locked</Text>
      <Text style={{ color: c.ink2, textAlign: "center" }}>Signed in as {session?.user.name}</Text>
      {!!error && <ErrorNote message={error} />}
      <Button label={`Unlock with ${biometric.label}`} icon="finger-print-outline" onPress={tryUnlock} style={{ alignSelf: "stretch" }} />
      <Button label="Sign out" variant="ghost" onPress={signOut} style={{ alignSelf: "stretch" }} />
    </SafeAreaView>
  );
}
