// Onboarding on the phone: identity, risk conversation, signing the risk profile, the agreement and eSign.
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { api } from "../api";
import type { ClientStack } from "../nav";
import type { ClientDetail } from "../types";
import { useSession } from "../session";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, ErrorNote, H1, Loading, Notice, Rows, Screen, titleCase } from "../ui";
import { useDemoMode } from "../demo";
import { AdviserDuringSetup } from "./advisory";
import { DemoNotice } from "./auth";
import { KycFlow } from "./kyc";

interface Reply {
  session_id: string;
  message: string;
  question: { key: string; options: { value: string; label: string }[] } | null;
  suggested: string | null;
  progress: { answered: number; total: number };
  profile_id: string | null;
}

function RiskChat({ id, onDone }: { id: string; onDone: () => void }) {
  const { c } = useTheme();
  const [turns, setTurns] = useState<{ role: "assistant" | "user"; content: string }[]>([]);
  const [reply, setReply] = useState<Reply | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const started = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<Reply>(`/clients/${id}/risk/sessions`, { method: "POST" })
      .then((r) => { setReply(r); setTurns([{ role: "assistant", content: r.message }]); })
      .catch((e) => setError(e.message));
  }, [id]);

  const send = async (value: string, shown: string) => {
    if (!reply || busy) return;
    setBusy(true);
    setError("");
    setTurns((t) => [...t, { role: "user", content: shown }]);
    try {
      const r = await api<Reply>(`/clients/${id}/risk/sessions/${reply.session_id}/reply`, { body: { text: value } });
      setReply(r);
      setTurns((t) => [...t, { role: "assistant", content: r.message }]);
      setText("");
      if (r.profile_id) onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Risk conversation" icon="chatbubbles-outline"
      sub={reply ? `Question ${Math.min(reply.progress.answered + 1, reply.progress.total)} of ${reply.progress.total}. Answer in your own words or tap an option.` : undefined}>
      <ScrollView ref={scroll} style={{ maxHeight: 360 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })} nestedScrollEnabled>
        {turns.map((t, i) => (
          <View key={i} style={{ alignSelf: t.role === "user" ? "flex-end" : "flex-start", maxWidth: "88%", marginBottom: 8,
            backgroundColor: t.role === "user" ? c.brand : c.surface2, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 }}>
            <Text style={{ color: t.role === "user" ? c.brandInk : c.ink, lineHeight: 21, fontSize: 15 }}>{t.content}</Text>
          </View>
        ))}
        {busy && <Text accessibilityLiveRegion="polite" style={{ color: c.ink3, marginBottom: 8 }}>Reading your answer…</Text>}
      </ScrollView>
      {!!error && <ErrorNote message={error} />}
      {reply?.question && (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {reply.question.options.map((o) => {
              const suggested = reply.suggested === o.value;
              return (
                <Pressable key={o.value} accessibilityRole="button" disabled={busy} onPress={() => send(o.value, o.label)}
                  style={{ borderWidth: 1, borderColor: suggested ? c.brand : c.line, backgroundColor: suggested ? c.brand : c.surface,
                    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, opacity: busy ? 0.5 : 1 }}>
                  <Text style={{ color: suggested ? c.brandInk : c.ink, fontSize: 14 }}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {!!reply.suggested && <Body muted small style={{ marginTop: 6 }}>The highlighted option is our reading of your answer. Tap it to confirm, or choose another.</Body>}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
            <TextInput accessibilityLabel="Your answer" value={text} onChangeText={setText} placeholder="Or answer in your own words" placeholderTextColor={c.ink3}
              onSubmitEditing={() => text.trim() && send(text.trim(), text.trim())} returnKeyType="send"
              style={{ flex: 1, borderWidth: 1, borderColor: c.line, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, color: c.ink, backgroundColor: c.surface, fontSize: 15 }} />
            <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={busy || !text.trim()} onPress={() => send(text.trim(), text.trim())}
              style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: c.brand, alignItems: "center", justifyContent: "center", opacity: busy || !text.trim() ? 0.5 : 1 }}>
              <Ionicons name="send" size={18} color={c.brandInk} />
            </Pressable>
          </View>
        </>
      )}
    </Card>
  );
}

function SignRisk({ id, profile, onDone }: { id: string; profile: NonNullable<ClientDetail["risk_profile"]>; onDone: () => void }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const act = async (kind: "sign" | "redo") => {
    setBusy(kind);
    setError("");
    try {
      await api(`/clients/${id}/risk/profiles/${profile.id}/${kind}`, { method: "POST" });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  return (
    <Card title={`Your result: ${profile.category}`} icon="speedometer-outline" sub="Advice stays blocked until you sign this.">
      <Body>{profile.rationale}</Body>
      <Text style={{ color: c.ink, fontWeight: "700", marginTop: 14, marginBottom: 4 }}>What we understood from you</Text>
      <Rows items={profile.answers.map((a) => [a.question, a.answer] as [string, string])} />
      <Text style={{ color: c.ink, fontWeight: "700", marginTop: 14, marginBottom: 4 }}>Your allocation bands</Text>
      <Rows items={Object.entries(profile.bands).map(([k, b]) => [titleCase(k), `${b.target}% (${b.low}–${b.high}%)`] as [string, string])} />
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      <Button label="This is right, sign my risk profile" busy={busy === "sign"} disabled={!!busy} onPress={() => act("sign")} />
      <Button label="Something is wrong, answer again" variant="secondary" busy={busy === "redo"} disabled={!!busy} onPress={() => act("redo")} />
    </Card>
  );
}

function Esign({ id, agreement, onDone }: { id: string; agreement: ClientDetail["agreement"]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState(false);
  const [error, setError] = useState("");
  const { c } = useTheme();
  const sign = async () => {
    setBusy(true);
    try {
      await api(`/clients/${id}/agreement/esign`, { method: "POST" });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title="Sign your agreement" icon="create-outline" sub={`Aadhaar eSign, simulated in this sandbox. Reference ${agreement?.esign_ref ?? ""}`}
      right={<Badge tone="info" label="AI disclosure" />}>
      <ScrollView style={{ maxHeight: 360, backgroundColor: c.surface2, borderRadius: 10 }} contentContainerStyle={{ padding: 12 }} nestedScrollEnabled
        onScroll={({ nativeEvent: e }) => { if (e.layoutMeasurement.height + e.contentOffset.y >= e.contentSize.height - 24) setRead(true); }}
        scrollEventThrottle={200}>
        <Text style={{ color: c.ink, fontSize: 13, lineHeight: 19, fontFamily: "monospace" }}>{agreement?.body}</Text>
      </ScrollView>
      <Body muted small style={{ marginTop: 8 }}>{read ? "You have reached the end of the agreement." : "Scroll to the end of the agreement to sign it."}</Body>
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      <Button label="eSign agreement" icon="finger-print-outline" busy={busy} disabled={!read} onPress={sign} />
    </Card>
  );
}

/** For an account stuck with compliance: start identity verification again in demo mode. */
function SwitchToDemo({ id, client, onDone }: { id: string; client: ClientDetail["client"]; onDone: () => void }) {
  const { c } = useTheme();
  const [gender, setGender] = useState(client.gender ?? "");
  const [address, setAddress] = useState(client.address ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = !client.gender || !client.address;
  const go = async () => {
    setError("");
    if (ask && !gender) return setError("Choose your gender.");
    if (ask && address.trim().length < 5) return setError("Enter your address.");
    setBusy(true);
    try {
      await api(`/clients/${id}/kyc/demo`, { body: { gender, address: address.trim() } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card title="Demo mode is off for this account" icon="flask-outline"
      sub="A check that fails or cannot run sends this file to a compliance officer, and onboarding waits. Demo mode starts identity verification again with simulated record checks that pass. The photo and video check stay real.">
      {ask && (
        <>
          <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 6 }}>Gender</Text>
          <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
            {[["F", "Female"], ["M", "Male"], ["O", "Other"]].map(([v, label]) => (
              <Pressable key={v} onPress={() => setGender(v)} accessibilityRole="radio" accessibilityState={{ checked: gender === v }}
                style={{ flex: 1, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: gender === v ? c.brand : c.line, backgroundColor: gender === v ? c.brandSoft : "transparent", alignItems: "center" }}>
                <Text style={{ color: gender === v ? c.brand : c.ink2, fontWeight: "600" }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Address" value={address} onChangeText={setAddress} placeholder="Address" placeholderTextColor={c.ink3} maxLength={300}
            style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, color: c.ink, backgroundColor: c.surface, padding: 12, marginBottom: 6 }} />
        </>
      )}
      {!!error && <ErrorNote message={error} />}
      <Button label="Switch this account to demo mode" busy={busy} onPress={go} />
    </Card>
  );
}

export function OnboardingScreen() {
  const { c } = useTheme();
  const { session } = useSession();
  const navigation = useNavigation<NativeStackNavigationProp<ClientStack>>();
  const { offered } = useDemoMode();
  const id = session!.user.client_id!;
  const [data, setData] = useState<ClientDetail | null>(null);
  const [error, setError] = useState("");
  const started = useRef(false);

  const load = async () => {
    try {
      setData(await api<ClientDetail>(`/clients/${id}`));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Start onboarding (the segregation check runs first) the first time the client arrives.
  useEffect(() => {
    if (!data || started.current) return;
    const ob = data.onboarding;
    if (ob?.status === "completed" || (ob && ob.current_step !== "segregation")) return;
    started.current = true;
    api(`/clients/${id}/onboarding`, { method: "POST" }).then(load).catch(() => undefined);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Screen><ErrorNote message={error} /><Button label="Try again" onPress={load} /></Screen>;
  if (!data) return <Screen><Loading /></Screen>;
  const ob = data.onboarding;
  const doneCount = ob?.steps.filter((s) => s.status === "completed").length ?? 0;

  return (
    <Screen edges={["bottom"]} onRefresh={load}>
      <H1 sub="Steps run in order, and your progress is saved. You can leave and come back at any time.">Set up your account</H1>
      {ob && (
        <Card>
          {ob.steps.map((s, i) => {
            const done = s.status === "completed";
            const current = !done && ob.steps.slice(0, i).every((x) => x.status === "completed");
            return (
              <View key={s.key} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 5 }}
                accessibilityLabel={`${s.label}: ${done ? "done" : current ? "current step" : "not started"}`}>
                <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center",
                  backgroundColor: done ? c.brand : "transparent", borderWidth: current ? 2 : done ? 0 : 1, borderColor: current ? c.brand : c.line }}>
                  {done ? <Ionicons name="checkmark" size={14} color={c.brandInk} /> : <Text style={{ color: current ? c.brand : c.ink3, fontSize: 12, fontWeight: "700" }}>{i + 1}</Text>}
                </View>
                <Text style={{ color: current ? c.ink : done ? c.ink2 : c.ink3, fontWeight: current ? "700" : "400" }}>{s.label}</Text>
              </View>
            );
          })}
          <Body muted small style={{ marginTop: 6 }}>{doneCount} of {ob.steps.length} done</Body>
        </Card>
      )}
      {ob?.status === "failed" && <ErrorNote message={`Onboarding is on hold: ${ob.blocked_reason ?? "please contact your adviser."}`} />}
      {ob?.status === "completed" && (
        <Card title="Your account is active" icon="checkmark-done-outline" tone="good">
          <Body>Your identity is verified and your risk profile and agreement are signed. Next, choose the adviser you want to work with.</Body>
          {session?.user.client_status === "onboarding" && (
            // The adviser step comes before the rest of the app opens.
            <Button label="Next: choose your adviser" icon="arrow-forward" onPress={() => navigation.navigate("ChooseAdviser")} />
          )}
        </Card>
      )}
      {/* Advisers are chosen after set-up; the one exception is an agreement waiting for an adviser's fee terms. */}
      {ob?.status === "running" && ob.current_step === "agreement" && <AdviserDuringSetup />}
      {!!data.client.demo && ob?.status !== "completed" && (
        <DemoNotice>
          Demo account. Identity record checks run on simulated results and pass, and the agreement is drafted from the standard fee without an
          adviser. The photo and video check are real: you must be in front of the camera. This is not a real KYC verification.
        </DemoNotice>
      )}
      {offered && !data.client.demo && ob?.status === "running" && ob.current_step === "kyc" && <SwitchToDemo id={id} client={data.client} onDone={load} />}
      {ob?.status === "running" && ob.current_step === "kyc" && (
        <KycFlow key={String(!!data.client.demo)} id={id} clientName={data.client.name} category={data.client.category} demo={!!data.client.demo} onVerified={load} />
      )}
      {ob?.status === "running" && ob.current_step === "risk_profile" && <RiskChat id={id} onDone={load} />}
      {ob?.status === "running" && ob.current_step === "risk_signoff" && data.risk_profile && <SignRisk id={id} profile={data.risk_profile} onDone={load} />}
      {ob?.status === "running" && ob.current_step === "agreement" && (
        <Card title="Your adviser is preparing your agreement" icon="document-text-outline">
          <Body>Your adviser sets the fee within SEBI's limits and our Agreement Agent drafts the agreement. We will notify you when it is ready to sign, usually within a working day.</Body>
          <Notice icon="notifications-outline">Pull down to check for an update.</Notice>
        </Card>
      )}
      {ob?.status === "running" && ob.current_step === "esign" && <Esign id={id} agreement={data.agreement} onDone={load} />}
    </Screen>
  );
}
