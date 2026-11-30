// Who is signed in, the biometric lock, and push registration, shared by every screen.
import * as LocalAuthentication from "expo-local-authentication";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { api, ApiError, loadSession, onSessionExpired, saveSession, setToken, storage, type Session, type SessionUser } from "./api";
import { clearNavState } from "./navstate";
import { registerForPush, unregisterPush, type PushStatus } from "./notifications";

const BIOMETRIC_KEY = "magellan.biometric";
const LOCK_AFTER_MS = 60_000; // lock again after a minute in the background

interface SessionContextValue {
  ready: boolean;
  session: Session | null;
  locked: boolean;
  biometric: { available: boolean; enabled: boolean; label: string };
  push: PushStatus | null;
  signIn: (s: Session) => Promise<void>;
  /** Reads the signed-in user again from the server, for example when onboarding has just finished. */
  refreshUser: () => Promise<void>;
  signOut: () => Promise<void>;
  unlock: () => Promise<boolean>;
  setBiometric: (on: boolean) => Promise<string | null>;
  retryPush: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

async function biometricLabel(): Promise<{ available: boolean; label: string }> {
  if (Platform.OS === "web") return { available: false, label: "fingerprint or face" };
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const enrolled = hasHardware && (await LocalAuthentication.isEnrolledAsync());
  const types = hasHardware ? await LocalAuthentication.supportedAuthenticationTypesAsync() : [];
  const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
  return { available: enrolled, label: face ? (Platform.OS === "ios" ? "Face ID" : "Face unlock") : Platform.OS === "ios" ? "Touch ID" : "Fingerprint" };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [locked, setLocked] = useState(false);
  const [bio, setBio] = useState({ available: false, enabled: false, label: "fingerprint or face" });
  const [push, setPush] = useState<PushStatus | null>(null);
  const backgroundAt = useRef<number | null>(null);

  const signOut = useCallback(async () => {
    if (push?.state === "on") await unregisterPush(push.token);
    setToken(null);
    await saveSession(null);
    if (session) await clearNavState(session.user.id);
    setSession(null);
    setLocked(false);
    setPush(null);
  }, [push, session]);

  useEffect(() => {
    onSessionExpired(() => { void signOut(); });
  }, [signOut]);

  useEffect(() => {
    (async () => {
      const [saved, info, enabled] = await Promise.all([loadSession(), biometricLabel(), storage.getItemAsync(BIOMETRIC_KEY)]);
      const on = enabled === "1" && info.available;
      setBio({ ...info, enabled: on });
      if (saved) {
        setToken(saved.token);
        // The server, not the phone, decides whether this session is still good and what role it has.
        try {
          const me = await api<{ user: SessionUser | null }>("/me");
          const fresh = me.user ? { ...saved, user: me.user } : saved;
          await saveSession(fresh);
          setSession(fresh);
          setLocked(on);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) {
            setToken(null);
            await saveSession(null);
          } else {
            setSession(saved); // offline: screens show their own connection errors
            setLocked(on);
          }
        }
      }
      setReady(true);
    })();
  }, []);

  // Register for push once signed in and unlocked.
  useEffect(() => {
    if (session && !locked && push === null) void registerForPush().then(setPush);
  }, [session, locked, push]);

  // Lock again after a minute away, when biometric unlock is on.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") backgroundAt.current = Date.now();
      if (state === "active" && backgroundAt.current && bio.enabled && session && Date.now() - backgroundAt.current > LOCK_AFTER_MS) setLocked(true);
    });
    return () => sub.remove();
  }, [bio.enabled, session]);

  const signIn = async (s: Session) => {
    setToken(s.token);
    // The sign-in answer does not say whether a client has finished onboarding; /me does.
    let fresh = s;
    try {
      const me = await api<{ user: SessionUser | null }>("/me");
      if (me.user) fresh = { ...s, user: me.user };
    } catch {
      // keep what the sign-in returned; screens show their own errors
    }
    await saveSession(fresh);
    setSession(fresh);
    setLocked(false);
  };

  const refreshUser = async () => {
    if (!session) return;
    const me = await api<{ user: SessionUser | null }>("/me");
    if (!me.user) return;
    const fresh = { ...session, user: me.user };
    await saveSession(fresh);
    setSession(fresh);
  };

  const unlock = async () => {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock Advisly", fallbackLabel: "Use passcode" });
    if (result.success) setLocked(false);
    return result.success;
  };

  const setBiometric = async (on: boolean) => {
    if (on) {
      const check = await LocalAuthentication.authenticateAsync({ promptMessage: `Turn on ${bio.label}` });
      if (!check.success) return `${bio.label} was not confirmed, so it is still off.`;
    }
    await storage.setItemAsync(BIOMETRIC_KEY, on ? "1" : "0");
    setBio((b) => ({ ...b, enabled: on }));
    return null;
  };

  const retryPush = async () => setPush(await registerForPush());

  return (
    <SessionContext.Provider value={{ ready, session, locked, biometric: bio, push, signIn, refreshUser, signOut, unlock, setBiometric, retryPush }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be inside SessionProvider");
  return value;
}

/** Load data for a screen, with reload for pull-to-refresh. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const run = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await load());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void run(); }, [run]);
  return { data, error, refreshing, reload: run, setData };
}
