"use client";
import { Bot, Building2, ClipboardCheck, FileCheck2, Flag, FlaskConical, Gauge, Handshake, Inbox, KeyRound, Layers, LogOut, Menu, MessagesSquare, Radar, Receipt, ScrollText, ShieldCheck, TrendingDown, UserPlus, Users, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Logo } from "@/components/brand";
import { Backdrop, markNavigation } from "@/components/motion";
import { ThemeSwitch } from "@/components/theme";
import { Avatar } from "@/components/ui";
import { api, getUser, useApi, homeFor, loginUrl, restoreSession, SESSION_CHANGED, settingUp, setupUrl, signOut as endSession, type SessionUser } from "@/lib/api";
import { cn } from "@/lib/utils";

/** badge: which count from /advisor/badges shows beside the link, when something is waiting there. */
type NavItem = { href: string; label: string; Icon: LucideIcon; roles?: string[]; badge?: keyof Badges };
interface Badges { requests: number; attention: number; grievances: number }
const BADGE_LABEL: Record<keyof Badges, string> = { requests: "waiting for your answer", attention: "need attention", grievances: "open" };

const STAFF_NAV: { group: string; items: NavItem[] }[] = [
  { group: "Advice", items: [
    { href: "/", label: "Overview", Icon: Gauge },
    { href: "/clients/", label: "Clients", Icon: Users },
    { href: "/proposals/", label: "Proposals", Icon: FileCheck2 },
    { href: "/tax/", label: "Tax harvesting", Icon: TrendingDown },
  ] },
  { group: "Intelligence", items: [
    { href: "/research/", label: "Research", Icon: FlaskConical },
    { href: "/agents/", label: "Agents", Icon: Bot },
    { href: "/copilot/", label: "Copilot", Icon: MessagesSquare },
  ] },
  { group: "Oversight", items: [
    { href: "/compliance/", label: "Compliance", Icon: ShieldCheck },
    { href: "/billing/", label: "Fees", Icon: Receipt },
    { href: "/audit/", label: "Audit ledger", Icon: ScrollText },
  ] },
  { group: "Platform", items: [
    { href: "/team/", label: "Team", Icon: UserPlus, roles: ["admin"] },
    { href: "/developer/", label: "Developer API", Icon: KeyRound, roles: ["admin"] },
  ] },
];

// Advisers work only with the clients who accepted them; the firm-wide screens are for compliance and admins.
const ADVISER_NAV: { group: string; items: NavItem[] }[] = [
  { group: "Clients", items: [
    { href: "/advisor/", label: "Dashboard", Icon: Gauge },
    { href: "/advisor/requests/", label: "Client requests", Icon: Inbox, badge: "requests" },
    { href: "/advisor/clients/", label: "My clients", Icon: Users, badge: "attention" },
    { href: "/advisor/check/", label: "Portfolio check", Icon: Radar },
    { href: "/advisor/recommendations/", label: "Recommendations", Icon: FileCheck2 },
  ] },
  { group: "Compliance", items: [
    { href: "/advisor/fees/", label: "Fees", Icon: Receipt },
    { href: "/advisor/audit/", label: "Audit ledger", Icon: ScrollText },
    { href: "/advisor/grievances/", label: "Grievances", Icon: ShieldCheck, badge: "grievances" },
  ] },
  { group: "Tools", items: [
    { href: "/advisor/tax/", label: "Tax harvesting", Icon: TrendingDown },
    { href: "/research/", label: "Research", Icon: FlaskConical },
    { href: "/copilot/", label: "Copilot", Icon: MessagesSquare },
  ] },
];

const CLIENT_NAV = [{ group: "", items: [
  { href: "/portal/", label: "My portfolio", Icon: Building2 },
  { href: "/portal/advice/", label: "Advice", Icon: Inbox },
  { href: "/portal/advisor/", label: "My adviser", Icon: Handshake },
  { href: "/portal/investments/", label: "Investments", Icon: Layers },
  { href: "/portal/plan/", label: "Money plan", Icon: Flag },
] }];

/** Until onboarding is done a client has no portfolio, advice, adviser, investments or plan to show. */
const setupNav = (user: SessionUser) => [{ group: "", items: [
  { href: setupUrl(user), label: "Set up your account", Icon: ClipboardCheck },
] }];

const PUBLIC_PATHS = ["/login", "/signup", "/forgot-password", "/reset-password", "/terms", "/privacy", "/account-deletion", "/advisors"];
const CLIENT_PATHS = ["/portal", "/onboarding", "/account"];
const ADVISER_ONLY = ["/advisor/"];
const NOT_FOR_ADVISERS = ["/clients", "/proposals", "/agents", "/compliance", "/billing", "/audit", "/developer", "/team"];
const FIRM = "Northstar Sandbox Advisors";

interface SystemStatus {
  llm_provider: string;
  llm_model: string;
  llm_available: boolean;
  llm_host?: string;
}

function aiStatus(s: SystemStatus | null): { label: string; ok: boolean | null } {
  if (!s) return { label: "Checking AI model", ok: null };
  if (s.llm_provider === "offline") return { label: "AI off: rule-based fallbacks", ok: false };
  if (!s.llm_available) return { label: "AI model unreachable: fallbacks", ok: false };
  if (s.llm_provider === "vllm") return { label: `${s.llm_host === "google" ? "Gemini API" : "Private model"} · ${s.llm_model}`, ok: true };
  return { label: "Claude API", ok: true };
}

function NavLinks({ nav, pathname, badges }: { nav: { group: string; items: NavItem[] }[]; pathname: string; badges?: Badges | null }) {
  const list = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  // Moves the paper tab behind the open page's link. The first placement jumps; later ones slide.
  useLayoutEffect(() => {
    const tab = slider.current;
    const link = list.current?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!tab) return;
    if (!link) { tab.style.opacity = "0"; return; }
    const still = !placed.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) tab.style.transition = "none";
    tab.style.transform = `translateY(${link.offsetTop}px)`;
    tab.style.height = `${link.offsetHeight}px`;
    tab.style.opacity = "1";
    if (still) { void tab.offsetHeight; tab.style.transition = ""; }
    placed.current = true;
  }, [pathname, nav]);
  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto py-3 pl-3">
      <div ref={list} className="relative space-y-6">
      {/* One strip of paper slides to whichever page is open. */}
      <span ref={slider} aria-hidden className="page-tab tab-slider pointer-events-none absolute left-0 right-0 top-0 rounded-l-md opacity-0" />
      {nav.map(({ group, items }) => (
        <div key={group || "main"}>
          {group && <p className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-[0.14em] text-thread">{group}</p>}
          <ul className="space-y-0.5">
            {items.map(({ href, label, Icon, badge }) => {
              const n = badge && badges ? badges[badge] : 0;
              const path = href.split("?")[0];
              const exact = path === "/" || path === "/portal/" || path === "/advisor/";
              const active = exact ? pathname === path || pathname === path.slice(0, -1) : pathname.startsWith(path);
              return (
                <li key={href}>
                  <Link prefetch={false} href={href} aria-current={active ? "page" : undefined}
                    className={cn("group relative z-[1] flex min-h-10 items-center gap-2.5 rounded-l-md py-2 pl-3 pr-4 text-[15px] transition-[color,background-color] duration-200",
                      active ? "font-semibold text-ink" : "binding-muted hover:bg-black/15 hover:text-[#fbeee0]")}>
                    <Icon className={cn("size-4 shrink-0", active ? "text-mark" : "text-thread/90")} aria-hidden />
                    {label}
                    {n > 0 && (
                      <span className={cn("stamp ml-auto min-w-5 rounded-[2px] px-1 text-center text-[11px] font-bold leading-4",
                        active ? "text-critical" : "text-thread")}
                        aria-label={`${n} ${BADGE_LABEL[badge!]}`}>{n}</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      </div>
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [restored, setRestored] = useState(false);
  const [offline, setOffline] = useState(false);
  const [open, setOpen] = useState(false);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  // Counts beside the adviser's links: what is waiting, and on which page. Refreshed while the page is open.
  const { data: badges, refresh: refreshBadges } = useApi<Badges>(user?.role === "adviser" ? "/advisor/badges" : null, { live: true });
  // Accepting a request or answering a client changes the counts: refresh on every page change too.
  useEffect(() => { void refreshBadges(); }, [pathname, refreshBadges]);
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  // Cards on a page that has just opened lift into place; the clock starts before they mount.
  const opened = useRef("");
  if (opened.current !== pathname) {
    opened.current = pathname;
    markNavigation();
  }

  // The session is restored from the server before any screen is chosen: the cached name only draws the menu.
  useEffect(() => {
    // Sign-in pages end whatever session the shell knew; the next screen asks the server again.
    if (isPublic) {
      setRestored(false);
      setUser(null);
      return;
    }
    if (restored) return;
    setUser(getUser());
    restoreSession()
      .then((u) => {
        setUser(u);
        setRestored(true);
        if (u) api<SystemStatus>("/system").then(setSystem).catch(() => setSystem(null));
      })
      .catch(() => setOffline(true));
  }, [isPublic, restored]);

  // Onboarding has just finished, or something else changed what the signed-in person may see.
  useEffect(() => {
    const refresh = () => { restoreSession().then((u) => u && setUser(u)).catch(() => undefined); };
    window.addEventListener(SESSION_CHANGED, refresh);
    return () => window.removeEventListener(SESSION_CHANGED, refresh);
  }, []);

  useEffect(() => {
    setOpen(false);
    if (isPublic || !restored) return;
    if (!user) return router.replace(loginUrl());
    const on = (paths: string[]) => paths.some((p) => pathname.startsWith(p));
    if (user.role === "client" && !on(CLIENT_PATHS)) router.replace(settingUp(user) ? setupUrl(user) : "/portal/");
    else if (settingUp(user) && pathname.startsWith("/portal")) router.replace(setupUrl(user));
    else if (user.role !== "client" && pathname.startsWith("/portal")) router.replace(homeFor(user.role));
    else if (user.role === "adviser" && (pathname === "/" || on(NOT_FOR_ADVISERS))) router.replace("/advisor/");
    else if (user.role !== "adviser" && on(ADVISER_ONLY)) router.replace(homeFor(user.role));
  }, [pathname, isPublic, restored, user, router]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (isPublic) return <>{children}</>;
  if (offline) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div className="max-w-sm">
          <p className="font-display text-2xl">Cannot reach the Advisly server</p>
          <p className="mt-1 text-sm text-ink-2">Your work is saved. Check your connection, then try again.</p>
          <button onClick={() => { setOffline(false); setRestored(false); }} className="btn-primary mt-4 min-h-10 rounded-md px-4 text-sm font-semibold">Try again</button>
        </div>
      </div>
    );
  }
  if (!restored || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 text-sm text-ink-3" role="status">
        <Logo />
        Restoring your session…
      </div>
    );
  }

  const nav = user.role === "client"
    ? settingUp(user) ? setupNav(user) : CLIENT_NAV
    : user.role === "adviser"
      ? ADVISER_NAV
      : STAFF_NAV.map((g) => ({ ...g, items: g.items.filter((n) => !n.roles || n.roles.includes(user.role)) })).filter((g) => g.items.length);
  const ai = aiStatus(system);

  const signOut = async () => {
    await endSession();
    router.replace(user.role === "client" ? "/login/?as=client" : "/login/?as=advisor");
  };

  const sidebar = (
    <>
      <div className="flex items-center justify-between pb-3 pl-5 pr-6 pt-5">
        <Link prefetch={false} href={settingUp(user) ? setupUrl(user) : homeFor(user.role)} className="min-w-0 rounded-md">
          <Logo sub={FIRM} inverted />
        </Link>
        <button aria-label="Close menu" onClick={() => setOpen(false)} className="rounded-md p-2 text-[#fbeee0] hover:bg-black/15 lg:hidden">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <NavLinks nav={nav} pathname={pathname} badges={badges} />
      <div className="space-y-3 border-t border-black/20 py-3 pl-3 pr-6">
        <p className="flex items-center gap-2 px-2 text-xs binding-muted">
          <span className={cn("size-2 shrink-0 rounded-full ring-2 ring-black/20", ai.ok === null ? "bg-[#fbeee0]/40" : ai.ok ? "bg-[#8fe0a5]" : "bg-thread")} aria-hidden />
          <span className="truncate">{ai.label}</span>
        </p>
        <div className="flex items-center gap-2">
          <Link prefetch={false} href="/account/" title="Account settings" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 hover:bg-black/15">
            <Avatar name={user.name} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-[#fbeee0]">{user.name}</span>
              <span className="block text-xs capitalize binding-muted">{user.role}</span>
            </span>
          </Link>
          <button aria-label="Sign out" title="Sign out" onClick={signOut} className="rounded-md p-2 binding-muted hover:bg-black/15 hover:text-[#fbeee0]">
            <LogOut className="size-4" aria-hidden />
          </button>
        </div>
        <ThemeSwitch className="w-full justify-between" />
      </div>
    </>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[256px_1fr]">
      <Backdrop />
      <header className="binding sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 lg:hidden">
        <Logo inverted />
        <button aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)} className="rounded-md p-2 text-[#fbeee0] hover:bg-black/15">
          <Menu className="size-5" aria-hidden />
        </button>
      </header>

      {/* Phone and tablet: the menu slides over the page. */}
      <div className={cn("fixed inset-0 z-40 lg:hidden", open ? "" : "pointer-events-none")} aria-hidden={!open}>
        <div className={cn("absolute inset-0 bg-black/45 transition-opacity", open ? "opacity-100" : "opacity-0")} onClick={() => setOpen(false)} />
        <aside className={cn("binding absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col shadow-overlay transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]",
          open ? "translate-x-0" : "-translate-x-full")}>
          {open && sidebar}
        </aside>
      </div>

      <aside className="binding hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col">
        {sidebar}
      </aside>

      <main className="min-w-0 px-4 py-7 sm:px-6 lg:px-12 lg:py-10">
        <div className="rise mx-auto max-w-6xl" key={pathname}>{children}</div>
      </main>
    </div>
  );
}
