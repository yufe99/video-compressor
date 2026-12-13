"use client";

// The header's account area (Shipsite's starter; the site's engineer owns the file once it is in the tree).
// Owner, 2026-12-04 (bpmfinderonline.com): "Sign-in usually sits at the top right, isn't it? I signed in successfully
// and nothing changed." Render <AccountArea /> at the header's right end, after the nav links, and
// <AccountArea layout="list" /> in the phone menu. Its look is the site's: the CSS variables its globals.css defines
// (--accent, --on-accent, --surface, --text, --text-muted, --line, --radius, --radius-control); every word is a prop.
//
//   - Signed out: one "Sign in" control (data-shipsite-google-login) from GET /api/auth/config: ready, a link to
//     /api/auth/google/start?returnTo=<this page>; not ready or no answer, a disabled "Sign-in coming soon" button.
//   - Signed in: the avatar (the Google picture, else the initial) and the name or the email before the @
//     (data-shipsite-account), opening a menu: the plan, Manage subscription (/api/pay/portal) for a subscriber or
//     Upgrade (/pricing/) on the free plan, and Sign out (POST /api/auth/logout with X-Requested-With: fetch,
//     data-shipsite-sign-out — a button that fetches, never a bare link to the API).
//   - The state is read from GET /api/auth/me on every page load and on pageshow (a page restored by Back), so the page
//     the Google sign-in returns to shows the account at once, with no manual refresh. /api/auth/me is asked only
//     while the readable shipsite_session_hint cookie says a session is stored: a signed-out visit logs no 401.
//
// The Worker's side (read_plan("owner-accounts.md"), sign-in): GET /api/auth/me answers
// {"signedIn": true, "user": {"email", "name", "picture"}, "plan": "<tier id>"|"free", "subscription": true|false}
// for a session, 401 without one; POST /api/auth/logout ends it and clears both cookies — and answers 303 to the
// home page when the request is a browser navigation (a form post or link, an Accept for text/html, no fetch
// marker), so signing out never leaves a raw {"ok":true} page on screen; a fetch keeps the JSON answer.

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

export type AccountUser = { email: string; name: string | null; picture: string | null };
export type AccountLimits = { compressionsPerMonth: number | null; maxOutputHeight: number; maxMinutes: number; filesPerRun: number; watermark: boolean; exactTarget: boolean };
export type Account =
  | { status: "loading" }
  | { status: "signed-out"; signInReady: boolean }
  | { status: "signed-in"; user: AccountUser; plan: string; tier: string; subscription: boolean; proUntil: number | null; usage: { used: number; limit: number | null } | null; limits: AccountLimits | null };

const HINT_COOKIE = "shipsite_session_hint";

let current: Account = { status: "loading" };
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (next: Account) => { current = next; listeners.forEach((listener) => listener()); };

function hasSessionHint(): boolean {
  return typeof document !== "undefined" && document.cookie.split(";").some((part) => part.trim().startsWith(`${HINT_COOKIE}=`));
}

function clearSessionHint(): void {
  try { document.cookie = `${HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; } catch { /* no cookie access */ }
}

/** The signed-in user in an account answer, whatever its envelope ({data: …}, signedIn or authenticated). */
export function accountOf(body: unknown): { user: AccountUser; plan: string; tier: string; subscription: boolean; proUntil: number | null; usage: { used: number; limit: number | null } | null; limits: AccountLimits | null } | null {
  const outer = body && typeof body === "object" ? body as Record<string, unknown> : null;
  const data = outer && outer.data && typeof outer.data === "object" ? outer.data as Record<string, unknown> : outer;
  if (!data || data.signedIn === false || data.authenticated === false) return null;
  const raw = data.user && typeof data.user === "object" ? data.user as Record<string, unknown> : null;
  const email = String(raw?.email ?? data.email ?? "").trim();
  if (!email && !raw?.name) return null;
  const plan = String(data.plan ?? raw?.plan ?? "free").trim() || "free";
  const rawTier = String(data.tier ?? data.billing_period ?? data.waffo_plan ?? "").trim();
  const tier = plan !== "pro" ? "free" : rawTier === "yearly" ? "yearly" : "monthly";
  return {
    user: { email, name: raw?.name ? String(raw.name) : null, picture: typeof raw?.picture === "string" && /^https:\/\//.test(raw.picture) ? raw.picture : null },
    plan,
    tier,
    subscription: data.subscription === true || (data.subscription === undefined && plan !== "free"),
    proUntil: typeof data.pro_until === "number" ? data.pro_until : null,
    usage: data.usage && typeof data.usage === "object" ? { used: Number((data.usage as Record<string, unknown>).used ?? 0), limit: (data.usage as Record<string, unknown>).limit == null ? null : Number((data.usage as Record<string, unknown>).limit) } : null,
    limits: data.limits && typeof data.limits === "object" ? (() => { const l = data.limits as Record<string, unknown>; return { compressionsPerMonth: l.compressionsPerMonth == null ? null : Number(l.compressionsPerMonth), maxOutputHeight: Number(l.maxOutputHeight ?? 720), maxMinutes: Number(l.maxMinutes ?? 5), filesPerRun: Number(l.filesPerRun ?? 1), watermark: l.watermark === true, exactTarget: l.exactTarget === true }; })() : null,
  };
}

async function readAccount(): Promise<void> {
  const readiness = fetch("/api/auth/config", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" })
    .then((response) => response.ok ? response.json() : null).then((body) => Boolean(body?.sign_in_ready)).catch(() => false);
  if (hasSessionHint()) {
    try {
      if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("waffo_success")) {
        await fetch("/api/pay/reconcile", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
      }
      const response = await fetch("/api/auth/me", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" });
      const signedIn = response.ok ? accountOf(await response.json().catch(() => null)) : null;
      if (signedIn) { publish({ status: "signed-in", ...signedIn }); return; }
      if (response.status === 401) clearSessionHint();
    } catch { /* read as signed out */ }
  }
  publish({ status: "signed-out", signInReady: await readiness });
}

/** The account as last read (loading until the first read ends). */
export function accountNow(): Account {
  return current;
}

/** Reads the account again (after a sign-in or sign-out elsewhere on the page). */
export function refreshAccount(): Promise<void> {
  pending ??= readAccount().finally(() => { pending = null; });
  return pending;
}

/** Ends the session: the Worker clears its cookies, the header shows Sign in again at once. The fetch marker keeps the JSON answer — this is a button that fetches, never a bare link to the API. */
export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "x-requested-with": "fetch" } }).then((response) => response.body?.cancel()).catch(() => undefined);
  clearSessionHint();
  publish({ status: "signed-out", signInReady: true });
}

/** The visitor's account, read once per page load and shared by every caller (the header, the phone menu, a paywall). */
export function useAccount(): Account {
  const account = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => current,
    () => ({ status: "loading" }) as Account,
  );
  useEffect(() => {
    if (current.status === "loading") void refreshAccount();
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void refreshAccount(); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  return account;
}

export type AccountAreaLabels = {
  signIn: string;
  comingSoon: string;
  signOut: string;
  manage: string;
  upgrade: string;
  /** The menu button's accessible name, e.g. "Account". */
  account: string;
  /** The plan line, e.g. (plan) => `Plan: ${plan}`; the plan id is mapped to its name by planName. */
  plan: (planName: string) => string;
};

const ENGLISH: AccountAreaLabels = {
  signIn: "Sign in", comingSoon: "Sign-in coming soon", signOut: "Sign out", manage: "Manage subscription", upgrade: "Upgrade",
  account: "Account", plan: (name) => `Plan: ${name}`,
};

export type AccountAreaProps = {
  /** "menu" (the header: a button opening a small menu) or "list" (the phone menu: every item in a column). */
  layout?: "menu" | "list";
  labels?: Partial<AccountAreaLabels>;
  /** The plan's name for its id (the pricing contract's tier names); "free" → "Free" when absent. */
  planName?: (planId: string) => string;
  pricingHref?: string;
  portalHref?: string;
  className?: string;
};

const look: Record<string, CSSProperties> = {
  area: { position: "relative", display: "inline-flex", alignItems: "center", marginInlineStart: "auto" },
  list: { display: "grid", gap: "8px", width: "100%" },
  signIn: { display: "inline-flex", alignItems: "center", minHeight: "40px", padding: "8px 16px", border: "1px solid var(--accent, currentColor)", borderRadius: "var(--radius-control, 10px)", background: "var(--accent, transparent)", color: "var(--on-accent, inherit)", font: "inherit", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap", cursor: "pointer" },
  disabled: { opacity: 0.6, cursor: "not-allowed" },
  trigger: { display: "inline-flex", alignItems: "center", gap: "8px", minHeight: "40px", padding: "4px 10px 4px 4px", border: "1px solid var(--line, rgba(127, 127, 127, 0.35))", borderRadius: "999px", background: "transparent", color: "var(--text, inherit)", font: "inherit", cursor: "pointer", maxWidth: "220px" },
  avatar: { flex: "0 0 auto", display: "inline-grid", placeItems: "center", width: "32px", height: "32px", borderRadius: "999px", overflow: "hidden", background: "var(--accent, CanvasText)", color: "var(--on-accent, Canvas)", fontWeight: 700, fontSize: "0.875rem" },
  name: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  menu: { position: "absolute", insetInlineEnd: 0, top: "calc(100% + 8px)", zIndex: 50, display: "grid", gap: "2px", minWidth: "300px", maxWidth: "calc(100vw - 24px)", padding: "8px", background: "var(--surface, Canvas)", color: "var(--text, CanvasText)", border: "1px solid var(--line, rgba(127, 127, 127, 0.35))", borderRadius: "var(--radius, 12px)", boxShadow: "0 12px 32px rgba(0, 0, 0, 0.16)" },
  meta: { margin: 0, padding: "6px 10px", fontSize: "0.875rem", color: "var(--text-muted, inherit)", overflowWrap: "anywhere" },
  item: { display: "block", width: "100%", padding: "10px", border: "none", borderRadius: "var(--radius-control, 8px)", background: "transparent", color: "var(--text, inherit)", font: "inherit", textAlign: "start", textDecoration: "none", cursor: "pointer" },
};

/** The name a signed-in visitor is shown by: their name, else their email before the @. */
export function displayName(user: AccountUser): string {
  return (user.name?.trim() || user.email.split("@")[0] || user.email).slice(0, 40);
}

function Avatar({ user }: { user: AccountUser }) {
  const [broken, setBroken] = useState(false);
  return (
    <span aria-hidden="true" style={look.avatar}>
      {user.picture && !broken
        ? <img src={user.picture} alt="" width={32} height={32} referrerPolicy="no-referrer" onError={() => setBroken(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        : displayName(user).charAt(0).toUpperCase()}
    </span>
  );
}

/** The header's account area: Sign in, then the avatar and the account menu, from the visitor's account. */
export function AccountArea(props: AccountAreaProps) {
  return <AccountAreaView {...props} account={useAccount()} />;
}

/** The account area for a given account (what AccountArea renders; a page that already holds the account may use it). */
export function AccountAreaView({ account, layout = "menu", labels, planName, pricingHref = "/pricing/", portalHref = "/api/pay/portal", className }: AccountAreaProps & { account: Account }) {
  const words = { ...ENGLISH, ...labels };
  const [open, setOpen] = useState(false);
  const [here, setHere] = useState("/");
  const menuId = useId();
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setHere(`${window.location.pathname}${window.location.search}`); }, []);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", escape); };
  }, [open]);
  const leave = useCallback(() => { setOpen(false); void signOut(); }, []);

  if (account.status !== "signed-in") {
    const ready = account.status === "signed-out" && account.signInReady;
    return (
      <div ref={root} className={className} data-shipsite-account="signed-out" style={layout === "list" ? look.list : look.area}>
        {ready
          ? <a href={`/api/auth/google/start?returnTo=${encodeURIComponent(here)}`} data-shipsite-google-login="true" style={look.signIn}>{words.signIn}</a>
          : <button type="button" disabled data-shipsite-google-login="true" style={{ ...look.signIn, ...look.disabled }}>{account.status === "loading" ? words.signIn : words.comingSoon}</button>}
      </div>
    );
  }

  const { user, plan, tier, subscription, proUntil, usage, limits } = account;
  const until = proUntil ? new Date(proUntil).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : null;
  const usageLine = usage
    ? usage.limit == null
      ? `${usage.used} compressions used this month · unlimited`
      : `${usage.used} / ${usage.limit} compressions used this month`
    : null;
  const shownPlan = planName?.(plan) ?? (tier === "yearly" ? "Pro Yearly" : tier === "monthly" ? "Pro Monthly" : "Free");
  const benefitLines = limits ? [
    limits.maxOutputHeight >= 2160 ? "Up to 4K output" : `Up to ${limits.maxOutputHeight}p output`,
    limits.watermark ? "Watermark on exports" : "No watermark",
    limits.filesPerRun > 1 ? `Batch up to ${limits.filesPerRun} files` : "One file at a time",
    `Files up to ${limits.maxMinutes} minutes`,
    limits.exactTarget ? "Exact target-size mode" : "Preset sizes only",
  ] : [];
  const items = (
    <>
      <div style={look.meta}>
        <strong style={{ color: "var(--text, inherit)", fontSize: "1rem" }}>{displayName(user)}</strong><br />
        {user.email}<br />
        <strong>{words.plan(shownPlan)}</strong>
        {until ? <><br />Pro until {until}</> : plan === "free" ? <><br />No expiry — free plan</> : null}
        {usageLine ? <><br />{usageLine}</> : null}
        {benefitLines.length ? <><br /><span style={{ display: "inline-block", marginTop: "6px" }}>{benefitLines.map((line) => <span key={line} style={{ display: "block" }}>✓ {line}</span>)}</span></> : null}
      </div>
      {plan === "free"
        ? <a href={pricingHref} style={{ ...look.item, fontWeight: 700 }}>{words.upgrade} to Pro</a>
        : <>
            {subscription ? <a href={portalHref} data-shipsite-billing-portal="true" style={look.item}>{words.manage}</a> : null}
            <a href={pricingHref} style={{ ...look.item, fontWeight: 700 }}>{tier === "monthly" ? "Upgrade to Pro Yearly" : "Renew Pro"}</a>
          </>}
      <button type="button" data-shipsite-sign-out="true" onClick={leave} style={look.item}>{words.signOut}</button>
    </>
  );
  if (layout === "list") {
    return (
      <div ref={root} className={className} data-shipsite-account="signed-in" style={look.list}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}><Avatar user={user} /><span style={look.name}>{displayName(user)}</span></span>
        {items}
      </div>
    );
  }
  return (
    <div ref={root} className={className} data-shipsite-account="signed-in" style={look.area}>
      <button type="button" aria-expanded={open} aria-controls={menuId} aria-label={`${words.account}: ${displayName(user)}`} onClick={() => setOpen((was) => !was)} style={look.trigger}>
        <Avatar user={user} />
        <span style={look.name}>{displayName(user)}</span><span style={{ fontSize: "0.75rem", fontWeight: 700 }}>{shownPlan}</span>
      </button>
      {open ? <div id={menuId} style={look.menu}>{items}</div> : null}
    </div>
  );
}
