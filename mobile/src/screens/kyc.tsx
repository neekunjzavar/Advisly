// e-KYC on the phone: details, Aadhaar OTP, DigiLocker, ID card photos, CKYC, head-turn video check, review.
import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as LegacyFS from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Linking, Platform, Pressable, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { API_URL, api, authHeaders, encodePhoto, type Photo } from "../api";
import { demoIdentity } from "../demo";
import { useTheme } from "../theme";
import { Badge, Body, Button, Card, Checkbox, ErrorNote, Field, Loading, Notice, Rows, Steps } from "../ui";
import { DobField } from "../datepicker";
import { aadhaarProblem, groupAadhaar, nameProblem, normalisePan, panProblem, parseDob } from "../validation";

interface Check { key: string; pass: boolean | null; detail: string; step: string; source: string }
interface Session {
  id: string; step: string; status: string; checks: Check[]; name: string; date_of_birth: string; pan_masked: string;
  aadhaar_last4: string; mobile_masked: string; uidai: { gender: string; address: string } | null;
  ckyc: { found: boolean; kin_masked: string } | null; ipv_code: string | null; otp_attempts_left: number;
  otp_resends_left: number; otp_expires_at: string | null; otp_resend_at?: string | null; document_attempts_left: Record<string, number>;
  documents_done: string[]; card_photos: Record<string, boolean>; aadhaar_card: { last4: string } | null;
  face_recognition: boolean; ocr_available: boolean; demo?: boolean; demo_otp?: string | null;
}
interface KycRecord { id: string; status: string; checks: Record<string, Omit<Check, "key">> }
interface SandboxMessage { channel: string; to: string; body: string }
interface KycState { session: Session | null; record: KycRecord | null; sandbox_message?: SandboxMessage }
interface TestIdentity { key: string; name: string; date_of_birth: string; pan: string; aadhaar: string; scenario: string; specimen: string; specimen_aadhaar: string }

const ORDER = ["details", "otp", "digilocker", "document", "ckyc", "photo", "ipv", "review"];
const LABELS = ["Your details", "Aadhaar OTP", "DigiLocker", "ID cards", "CKYC registry", "Your photo", "Video check", "Review"];

function CheckList({ checks }: { checks: Check[] }) {
  const { c } = useTheme();
  if (!checks.length) return null;
  return (
    <Card title="Checks so far" icon="list-outline" sub="Decided by fixed rules, not by a model">
      {checks.map((k) => (
        <View key={k.key} style={{ flexDirection: "row", gap: 8, paddingVertical: 5 }}>
          <Ionicons name={k.pass === true ? "checkmark-circle" : k.pass === false ? "close-circle" : "help-circle"} size={18}
            color={k.pass === true ? c.good : k.pass === false ? c.critical : c.serious} />
          <Text style={{ color: c.ink2, flex: 1, lineHeight: 20 }}>{k.detail}</Text>
        </View>
      ))}
    </Card>
  );
}

/** Which field a server message is about, so it shows under that field. */
function fieldFor(message: string): "aadhaar" | "pan" | "dob" | "name" | null {
  if (/aadhaar|uidai/i.test(message)) return "aadhaar";
  if (/\bPAN\b/.test(message)) return "pan";
  if (/date of birth|adults|minor/i.test(message)) return "dob";
  if (/name/i.test(message)) return "name";
  return null;
}

function Details({ id, category, initialName, demo, onState }: { id: string; category: string; initialName: string; demo: boolean; onState: (s: KycState) => void }) {
  const { c } = useTheme();
  const [f, setF] = useState(() => ({ name: initialName, dob: "", pan: "", aadhaar: "", consent: false, ...(demo ? demoIdentity(category) : {}) }));
  const [submitted, setSubmitted] = useState(false);
  const [server, setServer] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ids, setIds] = useState<TestIdentity[]>([]);
  useEffect(() => { api<{ identities: TestIdentity[] }>("/kyc/sandbox").then((r) => setIds(r.identities)).catch(() => setIds([])); }, []);

  const dob = parseDob(f.dob);
  const pan = normalisePan(f.pan);
  const aadhaar = f.aadhaar.replace(/\D/g, "");
  const problems: Record<string, string> = {
    name: nameProblem(f.name), dob: dob.problem, pan: panProblem(pan, category), aadhaar: aadhaarProblem(aadhaar),
    consent: f.consent ? "" : "Tick this box to allow the Aadhaar check.",
  };
  const show = (k: string) => server[k] ?? (submitted ? problems[k] || undefined : undefined);
  const set = (k: keyof typeof f, v: string | boolean) => { setF((x) => ({ ...x, [k]: v })); setServer((s) => ({ ...s, [k]: "" }) as Record<string, string>); };

  const submit = async () => {
    setSubmitted(true);
    setError("");
    if (Object.values(problems).some(Boolean)) return;
    setBusy(true);
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session`, {
        body: { name: f.name.trim().replace(/\s+/g, " "), date_of_birth: dob.iso, pan, aadhaar, consent: true },
      }));
    } catch (e) {
      const msg = (e as Error).message;
      const key = fieldFor(msg);
      if (key) setServer({ [key]: msg });
      // Also right above the button, so the reason is never off-screen.
      setError(`The OTP was not sent. ${msg}`);
      if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setBusy(false);
    }
  };

  const fill = (t: TestIdentity) => {
    const [y, m, d] = t.date_of_birth.split("-");
    setF((x) => ({ ...x, name: t.name, dob: `${d}/${m}/${y}`, pan: t.pan, aadhaar: t.aadhaar }));
    setServer({});
  };

  return (
    <>
      <Field label="Full name" value={f.name} onChangeText={(v) => set("name", v)} hint="Exactly as printed on your PAN card" error={show("name")} />
      {/* A chosen date is checked straight away (for example, under 18), not only on submit. */}
      <DobField label="Date of birth" value={f.dob} onChange={(v) => set("dob", v)}
        error={show("dob") ?? (f.dob && dob.problem ? dob.problem : undefined)} hint={f.dob ? "Tap to change" : "Tap to choose the year, then the month and day"} />
      <Field label="PAN" value={f.pan} onChangeText={(v) => set("pan", v)} autoCapitalize="characters" autoCorrect={false} spellCheck={false}
        autoComplete="off" maxLength={14} error={show("pan")} style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}
        hint={demo ? "Demo mode: a made-up PAN, filled in for you" : pan.length === 10 ? `Reads as ${pan}` : "5 letters, 4 numbers, 1 letter, like ABCPE1234F"} />
      <Field label="Aadhaar number" value={f.aadhaar} onChangeText={(v) => set("aadhaar", v)} keyboardType="number-pad" maxLength={14}
        autoCorrect={false} error={show("aadhaar")} style={{ fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace" }}
        hint={demo ? "Demo mode: a made-up Aadhaar number, filled in for you" : aadhaar.length === 12 ? `Reads as ${groupAadhaar(aadhaar)}. Only the last four are stored` : "12 digits. Only the last four are stored"} />
      <Checkbox checked={f.consent} onChange={(v) => set("consent", v)} error={show("consent")}>
        <Text style={{ color: c.ink2, lineHeight: 20 }}>
          I consent to Northstar Sandbox Advisors using my Aadhaar number to get my e-KYC details from UIDAI by OTP, only to verify my identity under SEBI KYC rules. My full Aadhaar number will not be stored.
        </Text>
      </Checkbox>
      {!!error && <ErrorNote message={error} />}
      <Button label="Send OTP to my Aadhaar-linked mobile" icon="phone-portrait-outline" busy={busy} onPress={submit} />
      {ids.length > 0 && !demo && (
        <Card title="Sandbox test identities" icon="flask-outline" sub="UIDAI, DigiLocker and CKYC are simulated. Use one of these fictional people, or type any made-up details: a correctly formed PAN and Aadhaar are accepted as if on file, and the OTP goes to the mobile you signed up with. Never type a real Aadhaar or PAN here." style={{ marginTop: 18 }}>
          {ids.map((t) => (
            <View key={t.key} style={{ borderTopWidth: 1, borderTopColor: c.line, paddingVertical: 10 }}>
              <Text style={{ color: c.ink, fontWeight: "600" }}>{t.name}</Text>
              <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>{t.pan} · {groupAadhaar(t.aadhaar)}</Text>
              <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>{t.scenario}</Text>
              <Button label="Fill in" variant="secondary" onPress={() => fill(t)} />
            </View>
          ))}
        </Card>
      )}
    </>
  );
}

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

function Otp({ id, session, message, onState, reload }: { id: string; session: Session; message?: SandboxMessage; onState: (s: KycState) => void; reload: () => void }) {
  const { c } = useTheme();
  const [otp, setOtp] = useState(session.demo_otp ?? "");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const now = useNow();
  useEffect(() => { if (session.demo_otp) setOtp(session.demo_otp); }, [session.demo_otp]);
  // From the server's challenge, so reopening the app shows the same challenge and countdown.
  const left = session.otp_expires_at ? Math.max(0, Math.round((new Date(session.otp_expires_at).getTime() - now) / 1000)) : 0;
  const resendIn = session.otp_resend_at ? Math.max(0, Math.ceil((new Date(session.otp_resend_at).getTime() - now) / 1000)) : 0;
  const code = message?.body.match(/^(\d{6})/)?.[1];

  const act = async (kind: "verify" | "resend") => {
    setBusy(kind);
    setError("");
    try {
      const next = kind === "verify"
        ? await api<KycState>(`/clients/${id}/kyc/session/otp`, { body: { otp } })
        : await api<KycState>(`/clients/${id}/kyc/session/otp/resend`, { method: "POST" });
      if (kind === "resend") setOtp("");
      onState(next);
    } catch (e) {
      setError((e as Error).message);
      if (kind === "verify") reload();
    } finally {
      setBusy("");
    }
  };

  useEffect(() => { if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); }, []);

  return (
    <>
      <Notice tone="good" icon="checkmark-circle-outline">OTP sent to {session.mobile_masked}, the mobile linked to Aadhaar ending {session.aadhaar_last4}.</Notice>
      {!!session.demo_otp && <Notice tone="warning" icon="flask-outline">Demo mode: no SMS is sent. The code is filled in for you.</Notice>}
      {message && !session.demo_otp && (
        <Card title={`Sandbox SMS to ${message.to}`} icon="chatbubble-ellipses-outline" tone="brand"
          sub="In production UIDAI texts this to your phone. It shows here because the sandbox has no phone network.">
          <Body>{message.body}</Body>
          {!!code && <Button label="Use this code" variant="secondary" onPress={() => setOtp(code)} />}
        </Card>
      )}
      {!message && <Body muted small>For your security the code is never stored. If you no longer have it, ask for a new one.</Body>}
      <Body style={{ marginBottom: 12 }}>UIDAI sent a 6-digit code to the mobile linked to Aadhaar ending {session.aadhaar_last4}: {session.mobile_masked}.</Body>
      <TextInput accessibilityLabel="One-time password" value={otp} onChangeText={(v) => setOtp(v.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad"
        textContentType="oneTimeCode" autoComplete="sms-otp" maxLength={6} placeholder="••••••" placeholderTextColor={c.ink3}
        style={{ borderWidth: 1, borderColor: c.line, borderRadius: 10, color: c.ink, backgroundColor: c.surface, fontSize: 28, letterSpacing: 12, textAlign: "center", paddingVertical: 12 }} />
      <Body muted small style={{ marginTop: 8 }}>
        {left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "This code has expired. Ask for a new one."} · {session.otp_attempts_left} tries left
      </Body>
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      <Button label="Verify OTP" busy={busy === "verify"} disabled={otp.length !== 6 || !!busy} onPress={() => act("verify")} />
      <Button label={resendIn > 0 ? `Resend in ${resendIn}s` : `Resend OTP (${session.otp_resends_left} left)`} variant="ghost" icon="refresh"
        busy={busy === "resend"} disabled={resendIn > 0 || session.otp_resends_left <= 0 || !!busy} onPress={() => act("resend")} />
    </>
  );
}

function DigiLocker({ id, onState }: { id: string; onState: (s: KycState) => void }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const answer = async (allow: boolean) => {
    setBusy(allow ? "allow" : "deny");
    setError("");
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/digilocker`, { body: { allow } }));
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 6, overflow: "hidden" }}>
      <View style={{ backgroundColor: "#1f3a93", padding: 14, flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Ionicons name="library-outline" size={20} color="#fff" />
        <Text style={{ color: "#fff", fontWeight: "700" }}>DigiLocker <Text style={{ fontWeight: "400", opacity: 0.8 }}>· sandbox</Text></Text>
      </View>
      <View style={{ padding: 14 }}>
        <Body><Text style={{ fontWeight: "700" }}>Northstar Sandbox Advisors</Text> is asking to see these documents from your DigiLocker:</Body>
        <Rows items={[["PAN Verification Record", "Income Tax Dept."], ["Aadhaar", "UIDAI (verified by OTP)"]]} />
        <Body muted small style={{ marginTop: 8 }}>Purpose: KYC under SEBI rules. Access is one-time. If you deny, a person will check your PAN by hand.</Body>
        {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
        <Button label="Allow" busy={busy === "allow"} disabled={!!busy} onPress={() => answer(true)} />
        <Button label="Deny" variant="secondary" busy={busy === "deny"} disabled={!!busy} onPress={() => answer(false)} />
      </View>
    </View>
  );
}

const CARD = { pan: "PAN card", aadhaar: "Aadhaar card", photo: "Photo of you" } as const;

async function pick(from: "camera" | "library", front = false): Promise<Photo | null> {
  const permission = from === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error(from === "camera" ? "Allow camera access in Settings to photograph your card." : "Allow photo access in Settings to choose a picture.");
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.85, exif: false,
    ...(front ? { cameraType: ImagePicker.CameraType.front } : {}) };
  const result = from === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets?.length) return null;
  const a = result.assets[0];
  const type = a.mimeType ?? "image/jpeg";
  return { uri: a.uri, name: a.fileName ?? `card.${type.split("/")[1] ?? "jpg"}`, type, width: a.width };
}

/** Sandbox: a specimen card drawn by the server for the details being verified, saved so it uploads like a photo. */
async function sampleCard(clientId: string, kind: "pan" | "aadhaar"): Promise<Photo> {
  const url = `${API_URL}/v1/clients/${clientId}/kyc/session/specimen/${kind}`;
  const name = `${kind}-sample-${Date.now()}.png`;
  if (Platform.OS === "web") {
    const response = await fetch(url, { headers: authHeaders() });
    if (!response.ok) throw new Error("Could not make a sample card. Try again.");
    return { uri: URL.createObjectURL(await response.blob()), name, type: "image/png" };
  }
  const saved = await LegacyFS.downloadAsync(url, `${LegacyFS.cacheDirectory}${name}`, { headers: authHeaders() });
  if (saved.status !== 200) throw new Error("Could not make a sample card. Try again.");
  return { uri: saved.uri, name, type: "image/png" };
}

function CardUpload({ id, kind, session, onState, reload }: {
  id: string; kind: "pan" | "aadhaar" | "photo"; session: Session; onState: (s: KycState) => void; reload: () => void;
}) {
  const { c } = useTheme();
  const own = kind === "photo";
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const done = session.documents_done.includes(kind);
  const left = session.document_attempts_left[kind] ?? 3;

  const choose = async (task: () => Promise<Photo | null>) => {
    setError("");
    try {
      const p = await task();
      if (p) setPhoto(p);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const send = async () => {
    if (!photo) return;
    setBusy(true);
    setError("");
    try {
      onState(await api<KycState>(own ? `/clients/${id}/kyc/session/photo/encoded` : `/clients/${id}/kyc/session/document/encoded`,
        { body: own ? await encodePhoto(photo) : { kind, ...(await encodePhoto(photo)) } }));
      setPhoto(null);
    } catch (e) {
      setError((e as Error).message);
      reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={CARD[kind]} icon={own ? "person-circle-outline" : kind === "pan" ? "card-outline" : "id-card-outline"}
      right={done ? <Badge tone="good" label={own ? "Checked" : "Read"} /> : own ? undefined : <Text style={{ color: c.ink3, fontSize: 12 }}>{left} {left === 1 ? "try" : "tries"} left</Text>}>
      {done && own ? (
        <Body>
          {session.card_photos?.photo === true ? "One face found. Only an encrypted face fingerprint is kept, until the video check compares it with you on camera. " : "Photo received. "}
          The image itself was deleted.
        </Body>
      ) : done ? (
        <Body>
          {kind === "aadhaar" && session.aadhaar_card ? `Aadhaar ending ${session.aadhaar_card.last4 || "unreadable"} read. ` : "Card read and compared. "}
          {session.card_photos?.[kind] === true ? "Holder's photo found and kept, encrypted, only until the video check. " : ""}
          The image itself was deleted.
        </Body>
      ) : (
        <>
          {photo ? (
            <Image source={{ uri: photo.uri }} accessibilityLabel={`Your ${CARD[kind]} photo`} resizeMode="contain"
              style={{ width: "100%", height: 180, borderRadius: 10, backgroundColor: c.surface2, marginBottom: 6 }} />
          ) : (
            <Body muted small>{own
              ? "A recent, clear photo of your face looking at the camera, like a passport photo, with nobody else in it. In the video check we compare it with you on camera."
              : "Photograph the front of the card on a flat, dark surface, with all four corners in view and no glare."}</Body>
          )}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label="Take photo" icon="camera-outline" variant="secondary" style={{ flex: 1 }} onPress={() => choose(() => pick("camera", own))} />
            <Button label="Gallery" icon="images-outline" variant="secondary" style={{ flex: 1 }} onPress={() => choose(() => pick("library"))} />
          </View>
          {!own && <Button label="Use a sandbox sample card" variant="ghost" icon="flask-outline" onPress={() => choose(() => sampleCard(id, kind as "pan" | "aadhaar"))} />}
          {!!error && <View style={{ marginTop: 8 }}><ErrorNote message={error} /></View>}
          <Button label={own ? (busy ? "Checking photo" : "Upload photo") : busy ? "Reading card" : `Upload and read ${CARD[kind]}`} busy={busy} disabled={!photo} onPress={send} />
        </>
      )}
    </Card>
  );
}

function Documents({ id, session, onState, reload }: { id: string; session: Session; onState: (s: KycState) => void; reload: () => void }) {
  return (
    <>
      <Body style={{ marginBottom: 12 }}>
        Photograph the front of your PAN card and Aadhaar card. A masked Aadhaar is fine. Each card is read on our server by OCR
        {session.face_recognition ? " and the holder's photo is found by face detection" : ""}, compared with your details, then deleted.
      </Body>
      <CardUpload id={id} kind="pan" session={session} onState={onState} reload={reload} />
      <CardUpload id={id} kind="aadhaar" session={session} onState={onState} reload={reload} />
    </>
  );
}

/** The person's own photo: a real face, in demo mode too, which the next step compares with the camera. */
function OwnPhoto({ id, session, onState, reload }: { id: string; session: Session; onState: (s: KycState) => void; reload: () => void }) {
  return (
    <>
      <Body style={{ marginBottom: 12 }}>
        Add a recent photo of your face. In the next step, the video check, we compare it with you on camera, so the person on camera has to
        be the person in this photo. Unlike the ID cards, this must be a real photo of you.
        {session.face_recognition ? " Only an encrypted face fingerprint is kept until the video check; the photo itself is deleted." : ""}
      </Body>
      <CardUpload id={id} kind="photo" session={session} onState={onState} reload={reload} />
    </>
  );
}

function Ckyc({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = async () => {
    setBusy(true);
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/ckyc`, { method: "POST" }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <Body>The Central KYC Registry (CERSAI) holds KYC records shared across regulated firms. We search it by PAN {session.pan_masked}. If you have no record yet, we register one once you are verified.</Body>
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      <Button label="Search CKYC registry" icon="search-outline" busy={busy} onPress={search} />
    </>
  );
}

const FRAMES = 9;

/** The head-turn video check: nine front-camera frames while the person looks straight, then left, then right. */
function VideoCheck({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const { c } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const send = async (withCamera: boolean) => {
    setBusy(withCamera ? "capture" : "call");
    setError("");
    try {
      const frames: { content_type: string; data: string }[] = [];
      if (withCamera) {
        const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < FRAMES; i++) {
          setPrompt(i < 2 ? "Look straight at the camera" : i < 5 ? "Slowly turn your head to the left" : "Now slowly turn to the right");
          if (i === 0 || i === 2 || i === 5) await wait(700);
          const shot = await camera.current?.takePictureAsync({ quality: 0.5, base64: true, shutterSound: false });
          if (!shot?.base64) throw new Error("The camera picture did not come through. Try again.");
          frames.push({ content_type: "image/jpeg", data: shot.base64.replace(/^data:image\/\w+;base64,/, "") });
          setProgress((i + 1) / FRAMES);
          await wait(200);
        }
        setPrompt("Checking");
      }
      onState(await api<KycState>(`/clients/${id}/kyc/session/ipv/encoded`, { body: { camera: withCamera, frames } }));
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
      setPrompt("");
      setProgress(0);
    }
  };

  return (
    <>
      <View style={{ backgroundColor: c.surface2, borderRadius: 6, padding: 14, marginBottom: 12, alignItems: "center" }}>
        <Text style={{ color: c.ink3, fontSize: 12 }}>Read out your code</Text>
        <Text style={{ color: c.ink, fontSize: 30, fontWeight: "700", letterSpacing: 8, marginTop: 4 }}>{session.ipv_code}</Text>
      </View>
      {permission?.granted ? (
        <View style={{ aspectRatio: 3 / 4, borderRadius: 14, overflow: "hidden", backgroundColor: "#111" }}>
          <CameraView ref={camera} facing="front" style={{ flex: 1 }} onCameraReady={() => setReady(true)} accessibilityLabel="Your camera" />
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)", padding: 12 }}>
            <Text accessibilityLiveRegion="assertive" style={{ color: "#fff", fontSize: 17, fontWeight: "700", textAlign: "center" }}>
              {prompt || "Hold the phone at eye level, then press Start check"}
            </Text>
            {!!prompt && (
              <View style={{ height: 5, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.25)", marginTop: 8, overflow: "hidden" }}>
                <View style={{ width: `${progress * 100}%`, height: 5, backgroundColor: "#fff" }} />
              </View>
            )}
          </View>
        </View>
      ) : (
        <Card title="Camera access needed" icon="videocam-outline" sub="The video check needs your front camera for about four seconds.">
          <Button label={permission?.canAskAgain === false ? "Open Settings" : "Allow camera"} icon="camera-outline"
            onPress={() => (permission?.canAskAgain === false ? Linking.openSettings() : requestPermission())} />
        </Card>
      )}
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      {permission?.granted && <Button label="Start check" icon="shield-checkmark-outline" busy={busy === "capture"} disabled={!ready || !!busy} onPress={() => send(true)} />}
      <Button label="No camera? Ask for a video call" variant="ghost" busy={busy === "call"} disabled={!!busy} onPress={() => send(false)} />
      <Body muted small style={{ marginTop: 6 }}>
        SEBI allows in-person verification by video. We check that someone is really in front of the camera, that it is the person in the photo you uploaded, and that the head really turns, which a printed photo cannot do. This is checked in demo mode too. The pictures are checked and then deleted.
        {session.face_recognition ? " Face match and head-turn liveness run on our server; location is simulated in this sandbox." : " This server has no face models, so face match and liveness are simulated."}
      </Body>
    </>
  );
}

function Review({ id, session, onState }: { id: string; session: Session; onState: (s: KycState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needs = session.checks.filter((k) => k.pass !== true);
  const submit = async () => {
    setBusy(true);
    try {
      onState(await api<KycState>(`/clients/${id}/kyc/session/submit`, { method: "POST" }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <Rows items={[
        ["Name", session.name], ["Date of birth", session.date_of_birth], ["PAN", session.pan_masked],
        ["Aadhaar", `XXXX XXXX ${session.aadhaar_last4}`], ["Gender (UIDAI)", session.uidai?.gender ?? "—"],
        ["Address (UIDAI)", session.uidai?.address ?? "—"],
        ["CKYC", session.ckyc?.found ? `KIN ${session.ckyc.kin_masked}` : "New record to be registered"],
      ]} />
      <View style={{ marginTop: 12 }}>
        {needs.length
          ? <Notice tone="warning" icon="person-outline">{needs.length} {needs.length === 1 ? "check needs" : "checks need"} a person. You can still submit: our compliance team reviews files, usually within one working day.</Notice>
          : <Notice>Every check passed. Submitting verifies your identity now.</Notice>}
      </View>
      {!!error && <ErrorNote message={error} />}
      <Button label="Submit for verification" busy={busy} onPress={submit} />
    </>
  );
}

/** The whole e-KYC flow. Calls onVerified when identity is verified, so onboarding can move on. */
export function KycFlow({ id, clientName, category, demo = false, onVerified }: { id: string; clientName: string; category: string; demo?: boolean; onVerified: () => void }) {
  const { c } = useTheme();
  const [state, setState] = useState<KycState | null>(null);
  const [restart, setRestart] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await api<KycState>(`/clients/${id}/kyc/session`);
      setState((prev) => ({ ...next, sandbox_message: next.sandbox_message ?? (prev?.session?.id === next.session?.id && next.session?.step === "otp" ? prev?.sandbox_message : undefined) }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const onState = (next: KycState) => {
    setRestart(false);
    setState((prev) => ({ ...next, sandbox_message: next.sandbox_message ?? (prev?.session?.id === next.session?.id && next.session?.step === "otp" ? prev?.sandbox_message : undefined) }));
    if (next.record?.status === "verified" && next.session?.status === "submitted") onVerified();
  };

  if (error) return <ErrorNote message={error} />;
  if (!state) return <Loading />;
  const { session, record } = state;
  const step = restart || !session || session.status === "abandoned" ? "details"
    : session.status === "failed" ? "failed" : session.status === "submitted" ? "submitted" : session.step;
  const at = step === "submitted" ? ORDER.length : Math.max(0, ORDER.indexOf(step === "failed" ? session?.step ?? "otp" : step));
  const titles: Record<string, string> = {
    details: "Verify your identity", otp: "Enter the OTP", digilocker: "Share your PAN record", document: "Photograph your ID cards",
    ckyc: "Search the CKYC registry", photo: "Add a photo of yourself", ipv: "Video check", review: "Check and submit", submitted: "Identity verification", failed: "Verification stopped",
  };

  return (
    <>
      <Steps steps={LABELS} current={at} />
      <Card title={titles[step]} icon="finger-print-outline" sub={demo
        ? "Demo mode · identity records (UIDAI, DigiLocker, CKYC) are simulated and pass. The photo and video check are real: you must be in front of the camera."
        : "e-KYC Agent. External systems are simulated in this sandbox."}>
        {step === "failed" && (
          <>
            <ErrorNote message="This verification was stopped after too many wrong OTPs." />
            <Button label="Start again" icon="refresh" onPress={() => setRestart(true)} />
          </>
        )}
        {step === "details" && <Details id={id} category={category} initialName={clientName} demo={demo} onState={onState} />}
        {session && step === "otp" && <Otp id={id} session={session} message={state.sandbox_message} onState={onState} reload={load} />}
        {step === "digilocker" && <DigiLocker id={id} onState={onState} />}
        {session && step === "document" && <Documents id={id} session={session} onState={onState} reload={load} />}
        {session && step === "ckyc" && <Ckyc id={id} session={session} onState={onState} />}
        {session && step === "photo" && <OwnPhoto id={id} session={session} onState={onState} reload={load} />}
        {session && step === "ipv" && <VideoCheck id={id} session={session} onState={onState} />}
        {session && step === "review" && <Review id={id} session={session} onState={onState} />}
        {step === "submitted" && record && (
          record.status === "verified" ? (
            <>
              <Notice tone="good" icon="shield-checkmark-outline">Identity verified.</Notice>
              <Button label="Continue to the risk conversation" onPress={onVerified} />
            </>
          ) : record.status === "rejected" ? (
            <>
              <ErrorNote message={record.checks.manual_review?.detail ?? "Your verification was not accepted."} />
              <Button label="Start again" icon="refresh" onPress={() => setRestart(true)} />
            </>
          ) : (
            <>
              <Text style={{ color: c.ink, fontWeight: "700", marginBottom: 6 }}>With our compliance team</Text>
              <Body>Some checks need a person. Our compliance team usually reviews files within one working day. We will send you a notification when it is done.</Body>
              <Pressable onPress={load} style={{ marginTop: 10 }}><Text style={{ color: c.brand, fontWeight: "600" }}>Check for an update</Text></Pressable>
            </>
          )
        )}
      </Card>
      {step !== "details" && <CheckList checks={session?.checks ?? []} />}
    </>
  );
}
