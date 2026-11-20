// Talking to the Advisly API, and keeping the session on the device.
import Constants from "expo-constants";
import * as LegacyFS from "expo-file-system/legacy";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Where the Advisly server is. A set EXPO_PUBLIC_API_URL always wins (use it for a hosted server).
 * Otherwise, in development the phone loads the app from the laptop running Expo, and the server
 * runs on that same laptop, so its address is taken from the Expo connection. This way the app
 * keeps working when the laptop's Wi-Fi address changes, with nothing to type.
 */
function findServer(): string {
  const set = process.env.EXPO_PUBLIC_API_URL;
  if (set) return set;
  const host = (Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost ?? "").split(":")[0];
  if (Platform.OS !== "web" && host) return `http://${host}:8000`;
  return "http://localhost:8000";
}

export const API_URL = findServer().replace(/\/$/, "");

export type Role = "admin" | "adviser" | "compliance" | "client";
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  client_id: string | null;
  /** For clients: "onboarding" until the agreement is signed, then "active". Set by /me. */
  client_status?: string | null;
}

/** A client who has not finished setting up their account sees only the set-up screens. */
export function settingUp(user: SessionUser | null | undefined) {
  return user?.role === "client" && user.client_status === "onboarding";
}
export interface Session {
  token: string;
  user: SessionUser;
}

// The device keychain on iOS and Android. A browser has none, so the web preview uses session storage.
export const storage = Platform.OS === "web"
  ? {
      getItemAsync: async (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } },
      setItemAsync: async (key: string, value: string) => { try { sessionStorage.setItem(key, value); } catch { /* blocked */ } },
      deleteItemAsync: async (key: string) => { try { sessionStorage.removeItem(key); } catch { /* blocked */ } },
    }
  : SecureStore;

const SESSION_KEY = "magellan.session";

export async function loadSession(): Promise<Session | null> {
  const raw = await storage.getItemAsync(SESSION_KEY);
  try {
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export async function saveSession(session: Session | null) {
  if (session) await storage.setItemAsync(SESSION_KEY, JSON.stringify(session));
  else await storage.deleteItemAsync(SESSION_KEY);
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) {
    super(message);
  }
}

/** A readable sentence from FastAPI's error detail: a string, a field list, or {message}. */
function messageFrom(detail: unknown, status: number) {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] as { loc?: (string | number)[]; msg?: string } | undefined;
    const field = String(first?.loc?.[first.loc.length - 1] ?? "").replace(/_/g, " ");
    const msg = (first?.msg ?? "is not valid").replace(/^Value error, /, "");
    return field && field !== "body" ? `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${msg}` : msg;
  }
  if (detail && typeof detail === "object" && "message" in detail) return String((detail as { message: string }).message);
  if (status === 401) return "Your session has ended. Please sign in again.";
  return "That didn't work. Please try again.";
}

let currentToken: string | null = null;
let onUnauthorised: (() => void) | null = null;

export function setToken(token: string | null) {
  currentToken = token;
}

/** The sign-in header, for downloads that do not go through api(). */
export function authHeaders(): Record<string, string> {
  return currentToken ? { Authorization: `Bearer ${currentToken}` } : {};
}

/** Called when the server says the session is no longer valid, so the app can return to sign-in. */
export function onSessionExpired(handler: () => void) {
  onUnauthorised = handler;
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}) },
    });
  } catch {
    throw new ApiError(0, `Cannot reach the Advisly server at ${API_URL.replace(/^https?:\/\//, "")}. Check that the server is running and that this phone is on the same Wi-Fi, then try again.`);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && currentToken && !path.startsWith("/auth/")) onUnauthorised?.();
    throw new ApiError(response.status, messageFrom(data.detail, response.status), data.detail);
  }
  return data as T;
}

export function api<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { body } = options;
  return send<T>(path, {
    method: options.method ?? (body !== undefined ? "POST" : "GET"),
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** A local photo (from the camera or gallery) ready for a multipart upload. */
export interface Photo {
  uri: string;
  name: string;
  type: string;
  width?: number;
  base64?: string;
}

const MAX_WIDTH = 1600; // plenty for OCR, and keeps uploads small on mobile data

/** A photo as base64 JSON, the form the phone sends reliably on every network and platform. */
export async function encodePhoto(photo: Photo): Promise<{ content_type: string; data: string }> {
  if (photo.base64) return { content_type: photo.type, data: photo.base64 };
  if (Platform.OS === "web") {
    const blob = await (await fetch(photo.uri)).blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("That photo could not be read. Try another."));
      reader.readAsDataURL(blob);
    });
    return { content_type: blob.type || photo.type, data: dataUrl.slice(dataUrl.indexOf(",") + 1) };
  }
  if (photo.type === "image/png" && (!photo.width || photo.width <= MAX_WIDTH)) {
    return { content_type: "image/png", data: await LegacyFS.readAsStringAsync(photo.uri, { encoding: LegacyFS.EncodingType.Base64 }) };
  }
  const context = ImageManipulator.manipulate(photo.uri);
  if (!photo.width || photo.width > MAX_WIDTH) context.resize({ width: MAX_WIDTH });
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG, base64: true });
  if (!saved.base64) throw new Error("That photo could not be prepared. Try another.");
  return { content_type: "image/jpeg", data: saved.base64 };
}

/** Multipart upload. React Native posts local files by uri; the web preview needs real blobs. */
export async function upload<T = any>(path: string, fields: Record<string, string>, files: { field: string; photo: Photo }[]): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  for (const { field, photo } of files) {
    if (Platform.OS === "web") {
      const blob = await (await fetch(photo.uri)).blob();
      form.append(field, blob, photo.name);
    } else {
      form.append(field, { uri: photo.uri, name: photo.name, type: photo.type } as unknown as Blob);
    }
  }
  return send<T>(path, { method: "POST", body: form });
}
