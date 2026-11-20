"use client";
import { useCallback, useEffect, useState } from "react";

declare global {
  interface Window {
    magellanDesktop?: { apiUrl: string; notify: (title: string, body: string) => void };
  }
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "adviser" | "compliance" | "client";
  client_id: string | null;
  /** For clients: "onboarding" until the agreement is signed, then "active". Set by /me. */
  client_status?: string | null;
}

import type { components } from "./api-types";

/** Request bodies, generated from the API's own models (see scripts/codegen.py). */
export type Schemas = components["schemas"];

// In a browser the session lives in an HttpOnly cookie that scripts cannot read; only the signed-in person's
// name and role are cached here, to draw the menu. The desktop app talks to the server across origins, so it
// keeps a bearer token instead, as the phone app does.
//
// One browser can be signed in as a client and as staff at the same time, in different tabs (so a demo can show
// both sides live). The server keeps a separate cookie for each; every request says which one it means.
const TOKEN_KEY = "magellan.token";
const USER_KEY = "magellan.user";
const TAB_KIND_KEY = "magellan.session-kind"; // sessionStorage: which session this tab is using
const STAFF_ROLES = ["admin", "adviser", "compliance"];

export type SessionKind = "client" | "staff";

export function kindOf(role: string): SessionKind {
  return role === "client" ? "client" : "staff";
}

function userKey(kind: SessionKind) {
  return `${USER_KEY}.${kind}`;
}

function tabKind(): SessionKind | null {
  try {
    const v = window.sessionStorage.getItem(TAB_KIND_KEY);
    return v === "client" || v === "staff" ? v : null;
  } catch {
    return null;
  }
}

function rememberTabKind(kind: SessionKind) {
  try {
    window.sessionStorage.setItem(TAB_KIND_KEY, kind);
  } catch {
    /* private mode: the address still decides */
  }
}

/** Which session this tab uses. Most screens belong to one side; shared ones (account, password reset) use the tab's. */
export function sessionKind(): SessionKind {
  if (typeof window === "undefined") return "client";
  const path = window.location.pathname;
  let kind: SessionKind | null;
  if (/^\/(portal|onboarding|signup)(\/|$)/.test(path)) kind = "client";
  else if (/^\/login(\/|$)/.test(path)) kind = new URLSearchParams(window.location.search).get("as") === "advisor" ? "staff" : "client";
  else if (/^\/advisors(\/|$)/.test(path)) kind = "staff";
  else if (/^\/(account|forgot-password|reset-password|terms|privacy)(\/|$)/.test(path)) kind = null;
  else kind = "staff";
  if (kind) {
    rememberTabKind(kind);
    return kind;
  }
  return tabKind() ?? (read(userKey("staff")) && !read(userKey("client")) ? "staff" : "client");
}

function desktop() {
  return typeof window !== "undefined" && !!window.magellanDesktop?.apiUrl;
}

function base() {
  if (typeof window !== "undefined" && window.magellanDesktop?.apiUrl) return window.magellanDesktop.apiUrl;
  return process.env.NEXT_PUBLIC_API_URL ?? "";
}

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* private mode: the session still works, only the cached name is lost */
  }
}

function token() {
  return desktop() ? read(TOKEN_KEY) : null;
}

export function getUser(): SessionUser | null {
  const raw = typeof window === "undefined" ? null : read(userKey(sessionKind()));
  try {
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

/** Remember who signed in. The token is kept only by the desktop app; browsers get a cookie from the server. */
export function setSession(r: { token?: string; user: SessionUser }) {
  if (desktop() && r.token) write(TOKEN_KEY, r.token);
  const kind = kindOf(r.user.role);
  write(userKey(kind), JSON.stringify(r.user));
  rememberTabKind(kind);
}

/** Forget this tab's session. The other kind of session, in another tab, is left alone. */
export function clearSession(kind: SessionKind = sessionKind()) {
  write(TOKEN_KEY, null);
  write(USER_KEY, null); // from before client and staff sessions were separate
  write(userKey(kind), null);
}

export async function signOut() {
  const kind = sessionKind();
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {
    /* already signed out */
  }
  clearSession(kind);
}

/** Ask the server who is signed in. The answer, not the cache, decides what this browser may show. */
export async function restoreSession(): Promise<SessionUser | null> {
  if (!desktop()) write(TOKEN_KEY, null); // tokens from before cookie sessions
  try {
    const me = await api<{ user: SessionUser | null }>("/me", { quiet: true });
    if (me.user) write(userKey(kindOf(me.user.role)), JSON.stringify(me.user));
    return me.user;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      clearSession();
      return null;
    }
    throw e;
  }
}

export function isStaff(role?: string | null) {
  return !!role && STAFF_ROLES.includes(role);
}

/** A client who has not finished setting up their account sees only the set-up screens. */
export function settingUp(user: SessionUser | null | undefined) {
  return user?.role === "client" && user.client_status === "onboarding";
}

/** The set-up screen for a client who is still onboarding. */
export function setupUrl(user: SessionUser) {
  return user.client_id ? `/onboarding/?id=${user.client_id}` : "/portal/";
}

/** Tells the app shell to fetch the signed-in user again, for example when onboarding has just finished. */
export const SESSION_CHANGED = "magellan:session-changed";

/** Where someone lands after signing in. */
export function homeFor(role: string) {
  return role === "client" ? "/portal/" : role === "adviser" ? "/advisor/" : "/";
}

/** The sign-in page for a screen, remembering the screen so the person returns to it. */
export function loginUrl(path?: string) {
  const here = path ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "/");
  const advisor = path ? !/^\/(portal|onboarding)/.test(here) : sessionKind() === "staff";
  const next = here && here !== "/" && !here.startsWith("/login") ? `&next=${encodeURIComponent(here)}` : "";
  return `/login/?as=${advisor ? "advisor" : "client"}${next}`;
}

/** A return path from a query string, only if it stays on this site. */
export function safeNext(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

function headers(json: boolean): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h["Content-Type"] = "application/json";
  const t = token();
  if (t) h.Authorization = `Bearer ${t}`;
  else {
    // Cookie sessions: the server accepts changes only with this header, which another website cannot add,
    // and uses the cookie for the session this tab means.
    h["X-Magellan-CSRF"] = "1";
    h["X-Magellan-Session"] = sessionKind();
  }
  return h;
}

/** Base URL and fetch options, for callers that need a raw fetch (streams, images). */
export function rawRequest(path: string): { url: string; headers: Record<string, string>; credentials: RequestCredentials } {
  return { url: `${base()}/v1${path}`, headers: headers(false), credentials: "include" };
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) {
    super(message);
  }
}

function messageFrom(detail: unknown, status: number) {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const first = detail[0] as { loc?: (string | number)[]; msg?: string } | undefined;
    const field = String(first?.loc?.[first.loc.length - 1] ?? "").replace(/_/g, " ");
    const msg = (first?.msg ?? "is not valid").replace(/^Value error, /, "");
    return field && field !== "body" ? `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${msg}` : msg;
  }
  if (detail && typeof detail === "object" && "message" in detail) return String((detail as { message: string }).message);
  return `Request failed (${status}).`;
}

async function handle<T>(response: Response, path: string, quiet?: boolean): Promise<T> {
  const data = await response.json().catch(() => ({}));
  // A session that ended while the page was open: sign in again and come back to this screen.
  if (response.status === 401 && !path.startsWith("/auth/") && !quiet && getUser()) {
    clearSession();
    window.location.href = loginUrl();
  }
  if (!response.ok) throw new ApiError(response.status, messageFrom(data.detail, response.status), data.detail);
  return data as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(path: string, options: { method?: string; body?: unknown; quiet?: boolean } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base()}/v1${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      headers: headers(options.body !== undefined),
      credentials: "include",
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Check your connection and try again.");
  }
  return handle<T>(response, path, options.quiet);
}

/** Multipart POST, for images. The browser sets the boundary header itself. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function upload<T = any>(path: string, form: FormData): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base()}/v1${path}`, { method: "POST", headers: headers(false), credentials: "include", body: form });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Check your connection and try again.");
  }
  return handle<T>(response, path);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useApi<T = any>(path: string | null, options: { live?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const live = !!options.live;

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
      setStatus(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setStatus(e instanceof ApiError ? e.status : null);
    } finally {
      setLoading(false);
    }
  }, [path]);

  // A quiet refresh: no loading state, and a passing network blip keeps what is on screen. Losing access (403,
  // 404) does show, so a revoked record disappears; an ended session goes to sign-in as any request would.
  const refresh = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
      setStatus(null);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        setError(e.message);
        setStatus(e.status);
      }
    }
  }, [path]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!live || !path) return;
    const tick = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = setInterval(tick, LIVE_REFRESH_MS);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [live, path, refresh]);

  return { data, error, status, loading, reload, refresh, setData };
}

/** How often live screens check for changes made elsewhere (another adviser, the client, the other window). */
export const LIVE_REFRESH_MS = 4000;

export function useQueryParam(name: string) {
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    setValue(new URLSearchParams(window.location.search).get(name));
  }, [name]);
  return value;
}
