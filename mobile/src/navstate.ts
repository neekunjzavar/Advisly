// Which screen was open, so reopening the app returns there while the session is still valid.
// Kept per user, holds only screen names and record ids (never form contents), and is cleared on sign-out.
import * as LegacyFS from "expo-file-system/legacy";
import { Platform } from "react-native";

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function fileFor(userId: string) {
  return `${LegacyFS.documentDirectory}navstate-${userId.replace(/[^a-z0-9_]/gi, "")}.json`;
}

export async function loadNavState(userId: string): Promise<object | undefined> {
  try {
    const raw = Platform.OS === "web" ? sessionStorage.getItem(`navstate.${userId}`) : await LegacyFS.readAsStringAsync(fileFor(userId));
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as { at: number; state: object };
    return Date.now() - saved.at < MAX_AGE_MS ? saved.state : undefined;
  } catch {
    return undefined;
  }
}

export async function saveNavState(userId: string, state: object | undefined) {
  if (!state) return;
  const raw = JSON.stringify({ at: Date.now(), state });
  try {
    if (Platform.OS === "web") sessionStorage.setItem(`navstate.${userId}`, raw);
    else await LegacyFS.writeAsStringAsync(fileFor(userId), raw);
  } catch {
    /* not being able to remember the screen never blocks the app */
  }
}

export async function clearNavState(userId: string) {
  try {
    if (Platform.OS === "web") sessionStorage.removeItem(`navstate.${userId}`);
    else await LegacyFS.deleteAsync(fileFor(userId), { idempotent: true });
  } catch {
    /* already gone */
  }
}
