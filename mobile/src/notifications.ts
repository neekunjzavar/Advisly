// Push notifications: ask permission, get this phone's Expo push token and register it with the server.
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export type PushStatus =
  | { state: "on"; token: string }
  | { state: "denied" }
  | { state: "unavailable"; reason: string };

/** The EAS project that Expo's push service sends for. Set by `npx eas init`, which writes it into app.json. */
function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export async function registerForPush(): Promise<PushStatus> {
  if (Platform.OS === "web") return { state: "unavailable", reason: "Push notifications need the phone app." };
  if (!Device.isDevice) return { state: "unavailable", reason: "Push notifications need a real phone, not a simulator." };
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", { name: "Account updates", importance: Notifications.AndroidImportance.HIGH });
  }
  const current = await Notifications.getPermissionsAsync();
  const granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return { state: "denied" };
  const id = projectId();
  if (!id) return { state: "unavailable", reason: "This build has no Expo project ID yet. Run `npx eas init` in the mobile folder to set one up." };
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
    await api("/me/devices", { body: { token, platform: Platform.OS } });
    return { state: "on", token };
  } catch (e) {
    return { state: "unavailable", reason: (e as Error).message };
  }
}

export async function unregisterPush(token: string) {
  try {
    await api(`/me/devices/${encodeURIComponent(token)}`, { method: "DELETE" });
  } catch {
    /* signing out still works offline */
  }
}
