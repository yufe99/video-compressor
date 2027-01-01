// The site's measurement (platform-owned, the measurement kit: the builder rewrites this file, lib/shipsite-steps.ts,
// lib/shipsite-funnel.js and components/SiteEvents.tsx on every build, so an edit here never ships). Owner 2026-12-10:
// 「所有的数据上报有效性和准确性，看看是否需要优化成机制」: every site re-wrote this helper from prose, and each drifted (a
// wrong body, no page_view, task_start on load, aliases, double fires, no paywall event). The kit reports what the
// platform can see itself, so a site cannot forget it:
//   - page_view on every page (entrance, referrer host, and a visit's first page's validated utm_source, utm_medium,
//     utm_campaign and placement utm_content, never the address or its query);
//   - task_start / task_complete / task_error from the tool's state (ToolFrame's `state`, data-state);
//   - export on a press of a download link (a[download]) or anything marked data-shipsite-export;
//   - paywall_shown and cta_click from the selling funnel's marks (lib/shipsite-funnel.js).
// The site calls track(name, props) only for the plan's own events. A site whose own helper already reported the
// same step at the same moment keeps its report; the kit's is dropped, so nothing counts twice. The kit sees that
// report wherever it went: window.__shipsiteEvents, or a fetch / sendBeacon to /api/_site/events (an older site's
// helper posts there itself). In "aggregate" mode a browser sending Do Not Track or Global Privacy Control is not
// counted, as the site's privacy page says, and in "session" mode nothing leaves before consent. An automated browser's
// events, and those of a page served for x-shipsite-probe: 1, are marked probe: 1 (automated(), probeRequest()), and no
// props value carries an address, a query string or a visitor identifier (safeProps()).
import measurementMode from "./shipsite-measure-mode";

// The selling funnel's six steps the page reports are FUNNEL_STEPS (lib/shipsite-steps.ts): visit, tool_start,
// result, paywall_shown, cta_click, checkout_start — stored under the contract's own names (page_view, task_start,
// task_complete, paywall_shown, cta_click, checkout_start; FUNNEL_STEP_EVENTS). The marks the kit reads are
// MARKER_ATTRIBUTES: data-shipsite-cta, data-shipsite-paywall, data-shipsite-moment, data-shipsite-offer,
// data-shipsite-variant (and data-shipsite-checkout on a plan control, MARKERS).
export {
  CHECKOUT_ROUTE,
  FUNNEL_MOMENTS,
  FUNNEL_STEPS,
  FUNNEL_STEP_EVENTS,
  MARKER_ATTRIBUTES,
  MARKERS,
  eventStepName,
  funnelTags,
  stepEventName,
} from "./shipsite-steps";
export type { FunnelMoment, FunnelStep, MarkerAttribute } from "./shipsite-steps";

type Props = Record<string, string | number | boolean>;
type Recorded = { name: string; path: string; at: string; props?: Props; kit?: boolean };

const NAME = /^[a-z][a-z0-9_]{1,39}$/;

/**
 * The canonical site_events contract: every name the page may report, plus the
 * server-only names. `purchase` is a valid stored name but is refused from the
 * page: only the Worker's own payment code writes it.
 */
export const EVENT_NAMES = [
  "page_view",
  "task_start",
  "task_complete",
  "task_error",
  "export",
  "tool_job",
  "paywall_shown",
  "cta_click",
  "checkout_start",
  "first_paid_use",
  "review_submitted",
  "purchase",
] as const;

/** Names only the Worker's own code writes (a provider checkout, a verified payment, a paid task's transitions). */
export const SERVER_ONLY_EVENTS = [
  "purchase",
  "refund",
  "paid_task",
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "checkout_error",
  "payment_failed",
] as const;
export type ServerOnlyEventName = (typeof SERVER_ONLY_EVENTS)[number];
export type EventName = (typeof EVENT_NAMES)[number] | ServerOnlyEventName;

/**
 * Every name the event store may hold: the page's own events plus the names
 * only the Worker's code writes. worker.mjs and backend/api.mjs validate
 * against this one set, so the page's events (page_view and every step the kit
 * reports) can never drift out of the server's list.
 */
export const ALL_EVENT_NAMES: readonly EventName[] = [...EVENT_NAMES, ...SERVER_ONLY_EVENTS]
  .filter((name, index, list) => list.indexOf(name) === index);

const SERVER_ONLY_SET: ReadonlySet<string> = new Set<string>(SERVER_ONLY_EVENTS);

export function isServerOnlyEvent(name: unknown): name is ServerOnlyEventName {
  return typeof name === "string" && SERVER_ONLY_SET.has(name);
}

export type EventErrorCode =
  | "invalid_event"
  | "unknown_event"
  | "invalid_path"
  | "invalid_ts"
  | "invalid_session"
  | "invalid_props"
  | "server_only_event";
export type NormalizedEvent = { name: EventName; ts: string; path: string; session: string; props: Props };
export type EventResult = { ok: true; event: NormalizedEvent } | { ok: false; code: EventErrorCode; error: string };

const EVENT_NAME_SET: ReadonlySet<string> = new Set<string>(ALL_EVENT_NAMES);
/** What the page itself may report: the contract names minus the server-only ones. */
const TRACKABLE: ReadonlySet<string> = new Set<string>([...EVENT_NAMES].filter((n) => !SERVER_ONLY_SET.has(n)));
const EVENT_SESSION = /^[0-9a-f]{16}$/;
const EVENT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const EVENT_PATH_LIMIT = 512;

export function isEventName(name: unknown): name is EventName {
  return typeof name === "string" && EVENT_NAME_SET.has(name);
}

/** The page's path only: an address, a query string or a fragment never reaches the row. */
function eventPath(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text.startsWith("/") || text.startsWith("//")) return "";
  const cut = text.search(/[?#]/);
  const path = (cut === -1 ? text : text.slice(0, cut)).replace(/[\u0000-\u001f\u007f]/g, "");
  return path.length > EVENT_PATH_LIMIT ? "" : path;
}

function eventTs(value: unknown, now: number): string {
  if (value === undefined || value === null || value === "") return new Date(now).toISOString();
  if (typeof value !== "string" || !EVENT_ISO.test(value)) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function eventSession(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const text = value.trim();
  return EVENT_SESSION.test(text) ? text : null;
}

/** One event body as the contract defines it: the seven names only, a path, a time, a visit and safe props. */
export function normalizeEvent(input: unknown, now: number = Date.now()): EventResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, code: "invalid_event", error: "invalid_event" };
  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (isServerOnlyEvent(name)) return { ok: false, code: "server_only_event", error: `server_only_event:${name}` };
  if (!isEventName(name)) return { ok: false, code: "unknown_event", error: `unknown_event:${name || "missing"}` };
  const path = eventPath(raw.path);
  if (!path) return { ok: false, code: "invalid_path", error: "invalid_path" };
  const ts = eventTs(raw.ts ?? raw.at, now);
  if (!ts) return { ok: false, code: "invalid_ts", error: "invalid_ts" };
  const session = eventSession(raw.session ?? raw.sid);
  if (session === null) return { ok: false, code: "invalid_session", error: "invalid_session" };
  return { ok: true, event: { name, ts, path, session, props: safeProps((raw.props as Props) ?? {}) } };
}

export const validateEvent = normalizeEvent;

/** A server-written event id: "evs_" and 16 lowercase hex characters. */
export function newServerEventId(): string {
  return `evs_${hex(8)}`;
}

const SITE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const BUILD_COMMIT_RE = /^[0-9a-f]{40}$/;
const AUTOMATION_UA = /(?:headlesschrome|playwright|puppeteer|selenium|webdriver|phantomjs|lighthouse|shipsite)/i;

/** Whether a user agent belongs to a browser driven by a test or agent tool. */
export function isAutomationUa(userAgent: unknown): boolean {
  return typeof userAgent === "string" && AUTOMATION_UA.test(userAgent);
}

export type BuildMarkerSource = {
  /** The deployed build's version id (env.SHIPSITE_EVENT_VERSION), first-party. */
  siteVersionId?: unknown;
  /** The trusted deployment commit (immutable 40-hex lowercase), the fallback. */
  commitSha?: unknown;
};

/**
 * Resolve the first-party build marker: a validated site_version_id when the
 * deployed build has one, else its immutable 40-hex lowercase commit as
 * site_commit_sha, else nothing. It is never inferred from the time, a branch,
 * a query string or any other request field.
 */
export function resolveBuildMarker(source: BuildMarkerSource = {}): Props {
  const version = typeof source.siteVersionId === "string" ? source.siteVersionId.trim() : "";
  if (version && SITE_VERSION_RE.test(version)) return { site_version_id: version };
  const commit = typeof source.commitSha === "string" ? source.commitSha.trim() : "";
  if (commit && BUILD_COMMIT_RE.test(commit)) return { site_commit_sha: commit };
  return {};
}

/** Read the trusted marker from a Worker/Next env: env.SHIPSITE_EVENT_VERSION, else the deployment commit. */
export function buildMarkerFromEnv(env: Record<string, string | undefined> = {}): Props {
  return resolveBuildMarker({
    siteVersionId: env.SHIPSITE_EVENT_VERSION,
    commitSha: env.SHIPSITE_DEPLOY_COMMIT ?? env.SHIPSITE_COMMIT_SHA ?? env.SHIPSITE_BUILD_COMMIT,
  });
}

/**
 * Mark a probe: a page served for x-shipsite-probe: 1 / x-shipsite-qa-visit: 1,
 * an automated browser or a test build reports nobody's visit. Non-probe events
 * are returned unchanged (a fresh copy), never given a probe key.
 */
export function applyProbe(props: Props, probe: boolean): Props {
  const out: Props = { ...(props ?? {}) };
  if (probe) out.probe = 1;
  return out;
}

/** Whether a request is a probe: the header a Shipsite check sends, or an automated browser's user agent. */
export function probeRequestHeaders(headers: Headers | Record<string, string | undefined> | null | undefined, userAgent?: string): boolean {
  if (!headers) return isAutomationUa(userAgent ?? "");
  const get = (key: string): string => {
    if (typeof (headers as Headers).get === "function") return (headers as Headers).get(key) ?? "";
    const record = headers as Record<string, string | undefined>;
    const found = record[key] ?? record[key.toLowerCase()];
    return typeof found === "string" ? found : "";
  };
  if (get("x-shipsite-probe") === "1" || get("x-shipsite-qa-visit") === "1") return true;
  return isAutomationUa(userAgent ?? get("user-agent"));
}

const ROUTE = "/api/_site/events";
/** The same step of the same attempt on the same page within this long is one step. */
const REPEAT_MS = 1_000;
/** How long the kit waits for the site's own helper to report a step it saw, before it reports it itself. */
const OWN_HELPER_MS = 1_200;
const SID_KEY = "shipsite_sid";
const IDLE_MS = 30 * 60_000;

const win = (): any => (typeof window === "undefined" ? null : window);
const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

/** This page load's attempt id: in memory only, never kept in the browser. */
let attempt = "";
export function attemptId(): string {
  attempt ||= hex(8);
  return attempt;
}

/** The site's consent control calls this once the visitor agrees, or withdraws with false: "session" only sends while it is true. */
export function allowMeasurement(allow = true): void {
  const w = win();
  if (w) w.__shipsiteConsent = allow === true;
}

/** A site's consent control may also dispatch CustomEvent("shipsite:analytics-consent", { detail: true | false }). */
function listenForConsent(): void {
  const w = win();
  if (!w || w.__shipsiteConsentListener) return;
  w.__shipsiteConsentListener = true;
  try {
    w.addEventListener("shipsite:analytics-consent", (event: Event) => {
      w.__shipsiteConsent = (event as CustomEvent)?.detail === true;
    });
  } catch { /* the page keeps working */ }
}
listenForConsent();

/** Do Not Track or Global Privacy Control: the aggregate mode's privacy page promises these browsers are not counted. */
export function privacySignal(nav: any = win()?.navigator): boolean {
  try {
    return nav?.doNotTrack === "1" || nav?.doNotTrack === "yes" || nav?.msDoNotTrack === "1" || win()?.doNotTrack === "1" || nav?.globalPrivacyControl === true;
  } catch {
    return false;
  }
}

/** Globals only a browser driven by a test or agent tool leaves behind. */
const AUTOMATION_GLOBALS = ["__playwright", "__puppeteer_evaluation_script__", "__nightmare", "callPhantom", "_phantom", "domAutomation", "domAutomationController"];

/**
 * A page run by automation (navigator.webdriver: every browser Shipsite drives, its QA, live and outcome checks and its
 * agents' browser, and any bot that runs the page) is nobody's visit: its events carry probe: 1, which Shipsite's copy
 * of the record never counts (app/lib/site-event-sync.ts). Its in-page record and preview rows stay for QA to read.
 */
export function automated(nav: any = win()?.navigator): boolean {
  const w = win();
  try {
    if (nav?.webdriver === true) return true;
    if (/headlesschrome|shipsite/i.test(String(nav?.userAgent ?? ""))) return true;
    if (AUTOMATION_GLOBALS.some((key) => Boolean(w?.[key]))) return true;
  } catch {
    return false;
  }
  return false;
}

/**
 * A page served for a request that carried x-shipsite-probe: 1 or x-shipsite-qa-visit: 1. A browser script cannot read
 * request headers, so the serving layer leaves the marker on the document: a shipsite_probe=1 cookie, a
 * <meta name="x-shipsite-probe" content="1"> tag, data-shipsite-probe="1" on <html>, or window.__shipsiteProbe.
 */
export function probeRequest(): boolean {
  const w = win();
  try {
    if (w?.__shipsiteProbe === true || w?.__shipsiteQaVisit === true) return true;
    const doc = w?.document;
    if (doc?.documentElement?.getAttribute?.("data-shipsite-probe") === "1") return true;
    if (doc?.querySelector?.('meta[name="x-shipsite-probe"][content="1"], meta[name="x-shipsite-qa-visit"][content="1"]')) return true;
    return /(?:^|;\s*)shipsite_probe=1(?:;|$)/.test(String(doc?.cookie ?? ""));
  } catch {
    return false;
  }
}

/** A build made for testing: its traffic is test traffic, never a visitor's. */
function testBuild(): boolean {
  return process.env.NEXT_PUBLIC_BUILD_ENV === "test" || process.env.NEXT_PUBLIC_BUILD_ENV === "development";
}

/**
 * The probe contexts, in which every event is marked: a page served for a request that carried x-shipsite-probe: 1 or
 * x-shipsite-qa-visit: 1, an automated browser (Shipsite's own checks, and any bot that runs the page), and a build
 * made for testing. Such a page reports nobody's visit.
 */
export function probeContext(): boolean {
  return probeRequest() || automated() || testBuild();
}

/**
 * The build the platform serves as production. A probe is a check, never a visit: it is marked (x-shipsite-probe: 1 in
 * the header, probe: 1 in its props) and never posted from this build, so no probe or test row ever reaches
 * production's record or the owner's vendors. Preview and local builds still send it, marked, so QA reads the preview.
 */
const PRODUCTION_BUILD = process.env.NEXT_PUBLIC_BUILD_ENV === "production";

/** Whether events may leave the page: never in "none", never for a visitor opted out through DNT or GPC, in "session" only after consent. */
function mayReport(): boolean {
  if (measurementMode === "none") return false;
  if (privacySignal()) return false;
  if (measurementMode === "session") return win()?.__shipsiteConsent === true;
  return true;
}

/** The visit's id, only in "session" after consent: 16 hex in sessionStorage, renewed after 30 idle minutes. */
function visitId(): string {
  if (measurementMode !== "session" || win()?.__shipsiteConsent !== true) return "";
  try {
    const kept = JSON.parse(sessionStorage.getItem(SID_KEY) || "null") as { id?: string; at?: number } | null;
    const id = kept?.id && /^[0-9a-f]{16}$/.test(kept.id) && Date.now() - Number(kept.at) < IDLE_MS ? kept.id : hex(8);
    sessionStorage.setItem(SID_KEY, JSON.stringify({ id, at: Date.now() }));
    return id;
  } catch {
    return "";
  }
}

const last = new Map<string, number>();

/** Reports the site's own helper sent to the events route itself (name, when), for trackSeen; the kit's own sends excluded. */
const ownReports: Array<{ name: string; at: number }> = [];
let kitSending = false;

/** Notes a fetch / sendBeacon to /api/_site/events the kit did not make: the site's own helper reported that event. */
export function noteOwnReport(url: unknown, body: unknown): void {
  const w = win();
  if (!w || kitSending) return;
  try {
    const href = typeof url === "string" || url instanceof URL ? String(url) : (url as { url?: string } | null)?.url;
    if (!href || new URL(href, w.location.href).pathname !== ROUTE) return;
  } catch {
    return;
  }
  const at = Date.now();
  const note = (text: string) => {
    try {
      const sent = JSON.parse(text) as Record<string, unknown>;
      const name = [sent?.name, sent?.eventName, sent?.event].find((value) => typeof value === "string" && NAME.test(value)) as string | undefined;
      if (!name) return;
      ownReports.push({ name, at });
      if (ownReports.length > 100) ownReports.shift();
    } catch { /* not an event body */ }
  };
  if (typeof body === "string") note(body);
  else if (typeof Blob !== "undefined" && body instanceof Blob) body.text().then(note, () => undefined);
}

/** Once per page: see the site's own fetch / sendBeacon reports, so a step its helper already sent is not sent again. */
function watchOwnReports(): void {
  const w = win();
  if (!w || w.__shipsiteOwnReports) return;
  w.__shipsiteOwnReports = true;
  try {
    const send = w.fetch;
    if (typeof send === "function") w.fetch = (...args: any[]) => { noteOwnReport(args[0], args[1]?.body); return send.apply(w, args); };
    const nav = w.navigator;
    const beacon = nav?.sendBeacon;
    if (typeof beacon === "function") nav.sendBeacon = (...args: any[]) => { noteOwnReport(args[0], args[1]); return beacon.apply(nav, args); };
  } catch { /* the page keeps its own fetch */ }
}
watchOwnReports();

/** Props keys a visitor's own data would travel under (an address, a session, a user, an agent): dropped, never sent. */
const UNSAFE_KEY = /(?:^|_)(?:url|uri|href|link|query|search|qs|fragment|hash|email|e_mail|mail|phone|address|ip|ua|user_?agent|cookie|token|password|secret|session|sid|uid|user|visitor|fingerprint)(?:$|_)/i;
const KEY = /^[a-z][a-z0-9_]{0,39}$/i;

/** A value that would carry an address, a query string or an identifier: dropped. */
function unsafeValue(value: string): boolean {
  if (value.length > 120) return true;
  if (/^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|data:|javascript:)/i.test(value)) return true;
  if (/^\/\//.test(value)) return true;
  if (value.includes("?")) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return true;
  return false;
}

/** The approved external-entrance campaign labels and the placement code. */
const CAMPAIGN_KEYS: ReadonlySet<string> = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_content"]);
/** A campaign label is a short plain slug (utm_source, utm_medium, utm_campaign) or a placement code (utm_content). */
const CAMPAIGN = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;

/** The props an event may carry: a few short scalars, never the address the page was on or who visited it. */
function safeProps(props: Props): Props {
  const out: Props = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (!KEY.test(key) || UNSAFE_KEY.test(key)) continue;
    // A browser never labels a row with its own commit; the server resolves the trusted marker.
    if (key === "site_commit_sha") continue;
    if (key === "site_version_id") {
      const version = typeof value === "string" ? value.trim() : "";
      if (version && SITE_VERSION_RE.test(version)) out[key] = version;
      continue;
    }
    if (typeof value === "string") {
      const text = value.trim();
      if (!text || unsafeValue(text)) continue;
      // A campaign label must be a short slug, never a URL or a query string.
      if (CAMPAIGN_KEYS.has(key)) {
        const slug = text.toLowerCase();
        if (CAMPAIGN.test(slug)) out[key] = slug;
        continue;
      }
      out[key] = text;
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) out[key] = value;
    } else if (typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

/** Report one event: the in-page record, every analytics platform the page loads (production), and the site's own record. */
export function track(name: string, props: Props = {}, options: { kit?: boolean } = {}): { ok: true; event: Recorded } | { ok: false; code: EventErrorCode; error: string } {
  const w = win();
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (!w) return { ok: false, code: "invalid_event", error: "invalid_event:no_window" };
  if (isServerOnlyEvent(cleanName)) return { ok: false, code: "server_only_event", error: `server_only_event:${cleanName}` };
  if (!TRACKABLE.has(cleanName)) return { ok: false, code: "unknown_event", error: `unknown_event:${cleanName || "missing"}` };
  const path = w.location.pathname || "/";
  const body = safeProps(props);
  if (/^task_/.test(cleanName) && !body.attempt_id) body.attempt_id = attemptId();
  // A probe, an automated browser or a test build says so in its props and in the header, so Shipsite never counts it.
  const probe = probeContext();
  if (probe) body.probe = 1;
  const browserBody = body;
  const key = `${cleanName}|${path}|${String(browserBody.attempt_id ?? "")}`;
  const now = Date.now();
  const recorded: Recorded = { name: cleanName, path, at: new Date(now).toISOString(), props: browserBody, ...(options.kit ? { kit: true } : {}) };
  if (now - (last.get(key) ?? 0) < REPEAT_MS) return { ok: true, event: recorded };
  last.set(key, now);
  (w.__shipsiteEvents ||= []).push(recorded);
  if (!mayReport()) return { ok: true, event: recorded };
  // A probe, an automated browser or a test build is a check, not a visit: it was marked above, and it is never sent
  // from the production build (never post probes or tests to production). Preview and local builds still send it.
  if (probe && PRODUCTION_BUILD) return { ok: true, event: recorded };
  if (process.env.NEXT_PUBLIC_BUILD_ENV === "production") {
    try { w.gtag?.("event", cleanName, browserBody); } catch { /* a vendor's failure is never the page's */ }
    try { w.plausible?.(cleanName, { props: browserBody }); } catch { /* idem */ }
    try { w.clarity?.("event", cleanName); w.clarity?.("set", "funnel_step", cleanName); } catch { /* idem */ }
  }
  const payload = JSON.stringify({ name: cleanName, path, props: browserBody, sid: visitId(), ts: new Date(now).toISOString() });
  // One POST per event, at the moment it happens: a keepalive fetch, never a beacon (a beacon carries the visitor's
  // cookies and cannot say x-shipsite-probe). Credentials are omitted, and the answer's body is cancelled so a request
  // whose answer is never read does not keep the page from going idle.
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (probe) headers["x-shipsite-probe"] = "1";
  kitSending = true;
  try {
    w.fetch(ROUTE, { method: "POST", body: payload, keepalive: true, credentials: "omit", headers })
      .then((response: Response) => response.body?.cancel()).catch(() => undefined);
  } finally {
    kitSending = false;
  }
  return { ok: true, event: recorded };
}

/**
 * A step the kit saw (a page view, the tool's state, a download): reported unless the site's own helper reported the
 * same name at the same moment (its window.__shipsiteEvents entry, or its own post to the events route), so a site
 * with its own helper counts once.
 */
export function trackSeen(name: string, props: Props = {}): void {
  const w = win();
  if (!w) return;
  const seenAt = Date.now();
  w.setTimeout(() => {
    const near = (at: number) => Math.abs(at - seenAt) <= OWN_HELPER_MS;
    const own = ((w.__shipsiteEvents ?? []) as Recorded[]).some((event) => event.name === name && !event.kit && near(Date.parse(event.at)))
      || ownReports.some((report) => report.name === name && near(report.at));
    if (!own) track(name, props, { kit: true });
  }, OWN_HELPER_MS);
}

/** One utm value from the page's own address: a short slug, or nothing; never the address itself. */
function utm(params: URLSearchParams, key: string): string {
  const value = (params.get(key) ?? "").trim().toLowerCase();
  return CAMPAIGN.test(value) ? value : "";
}

/**
 * The navigation this page load last reported a view of, as pathname + search: marked before anything is sent, so a
 * second mounted watcher, a re-render, React's strict-mode double invoke or a re-hydration of the same navigation
 * sends nothing. A full page load starts a new module, and its own navigation is a new view.
 */
let lastNavigation = "";

/** page_view for the page now shown, once per navigation (pathname + search); a visit's first page says where it came from (a host and validated campaign labels, never an address). */
export function pageView(): void {
  const w = win();
  if (!w) return;
  const shown = `${w.location.pathname || "/"}${w.location.search}`;
  if (shown === lastNavigation) return;
  lastNavigation = shown;
  const props: Props = {};
  let host = "";
  try { host = w.document.referrer ? new URL(w.document.referrer).hostname.toLowerCase() : ""; } catch { host = ""; }
  if (host && !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(host)) host = "";
  const navigation = w.performance?.getEntriesByType?.("navigation")?.[0] as { type?: string } | undefined;
  const first = !(w.__shipsitePageViews > 0);
  w.__shipsitePageViews = (w.__shipsitePageViews || 0) + 1;
  if (first && host !== w.location.hostname && navigation?.type !== "reload") {
    props.entrance = true;
    if (host) props.referrer = host;
    let params: URLSearchParams;
    try { params = new URLSearchParams(w.location.search); } catch { params = new URLSearchParams(); }
    const source = utm(params, "utm_source");
    if (source) props.utm_source = source;
    const medium = utm(params, "utm_medium");
    if (medium) props.utm_medium = medium;
    const campaign = utm(params, "utm_campaign");
    if (campaign) props.utm_campaign = campaign;
    const content = utm(params, "utm_content");
    if (content) props.utm_content = content;
  }
  trackSeen("page_view", props);
}
