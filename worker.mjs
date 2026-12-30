// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

import { handleApi, readOrderRecord, writeOrderRecord } from "./backend/api.mjs";

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// The deployment's search policy, in one place and read from the environment:
// production pages are indexable, every preview (and any unset or unknown
// environment) stays out of search. The header is set on the response rather
// than trusted from the asset layer, so a static "noindex, nofollow" baked
// into an older build cannot survive in production. Must stay
// behavior-identical to siteEnvironment()/isPreviewDeployment() in
// lib/site-config.ts, which write robots.txt and the pages' robots meta.
export function robotsTagFor(env) {
  const environment = String(env?.SHIPSITE_ENVIRONMENT ?? "").trim().toLowerCase();
  return environment === "production" || environment === "prod" || environment === "live" ? "index, follow" : "noindex, nofollow";
}

export function robotsIndexable(env) {
  return robotsTagFor(env) === "index, follow";
}

// Production only: the Worker's own workers.dev address answers 301 to the
// site's production domain, same path and query, because canonical, sitemap,
// robots.txt and og:url all use NEXT_PUBLIC_SITE_URL. The preview never
// redirects (SHIPSITE_ENVIRONMENT is "preview" there), and a request that
// already sits on the production domain is left alone so the redirect can
// never loop.
export function productionDomainRedirect(requestUrl, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production") return null;
  const siteUrl = String(env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (!siteUrl) return null;
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host !== "workers.dev" && !host.endsWith(".workers.dev")) return null;
  let target;
  try { target = new URL(siteUrl); } catch { return null; }
  if (target.hostname.toLowerCase() === host) return null;
  target.pathname = url.pathname;
  target.search = url.search;
  return target.toString();
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked its script and stylesheet. Hashed files are cached for a
//   year, and a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

// --- POST /api/_site/events: the site's own measurement --------------------
// The measurement kit (lib/shipsite-events.ts) reports one event as
// {name, path, props, sid} with sendBeacon or a keepalive fetch. A deployment
// that binds DB keeps it in the table shipsite_events
// (migrations/0002_shipsite_events.sql and the add-only migrations beside it),
// one row per event, in exactly the contract's columns:
//   id           "evt_" and 16 lowercase hex characters (never "evt_" from a
//                checkout: the Worker's own writes use "evs_")
//   name         ^[a-z][a-z0-9_]{1,39}$ — one of the plan's steps
//   path         the page's path, never an address, a query string or a fragment
//   props        JSON text of a few short scalars, never what the visitor typed
//                or uploaded, never an address, a query string or an identifier
//   occurred_at  this Worker's ISO time, not the page's clock
//   sid          the visit's id, only when the page sent a well-formed one (the
//                "session" mode after consent; empty otherwise)
// purchase, refund, paid_task, checkout_started, checkout_completed,
// checkout_expired and payment_failed are refused with 400 and nothing is
// stored: only the Worker's own code writes them, straight into the table, and
// a payment a page reported is no payment (run_qa_checks posts
// checkout_completed and expects that 400). A body that does not fit the
// contract is refused before anything is written.
// This site binds no D1 (the account's database quota is full): with no
// database the request is delegated to backend/api.mjs's event writer, whose
// EVENTS_BUCKET path keeps the event as one JSON object beside its
// time-ordered index entry and answers ok. With no store bound at all the
// answer is an explicit 503 naming the missing binding, never a 200 or a
// silent drop, and nothing is written. The D1 branch below runs only on a
// deployment that binds DB; no answer ever borrows CONTACT_BUCKET, another
// site's database or a preview binding.
const SITE_EVENTS_PATH = "/api/_site/events";
const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const EVENT_SID = /^[0-9a-f]{16}$/;
const EVENT_PROP_KEY = /^[a-z][a-z0-9_]{0,39}$/i;
// A prop key a visitor's own data would travel under (an address, a query, a
// session, an agent, a checkout reference): dropped, never stored.
const EVENT_UNSAFE_KEY = /(?:^|_)(?:url|uri|href|link|query|search|qs|fragment|hash|email|e_mail|mail|phone|address|ip|ua|user_?agent|cookie|token|password|secret|session|sid|uid|user|visitor|fingerprint|attempt|ref)(?:$|_)/i;
const EVENT_BODY_LIMIT = 8 * 1024;
const EVENT_PROPS_LIMIT = 1_024;
const EVENT_PROP_COUNT = 20;
const EVENT_PATH_LIMIT = 512;
const EVENT_WINDOW_MS = 60_000;
const EVENT_MAX_PER_WINDOW = 240;
// Names only the Worker's own code writes (a provider checkout, a verified
// payment, a paid task's transitions): a browser can send anything.
const SERVER_ONLY_EVENTS = new Set(["purchase", "refund", "paid_task", "checkout_started", "checkout_completed", "checkout_expired", "payment_failed"]);

/** One row's id: "evt_" and 16 lowercase hex characters. */
function eventId() {
  return "evt_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function eventJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** The page's path only: an address, a query string or a fragment never reaches the row. */
function eventPath(value) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (!text.startsWith("/") || text.startsWith("//")) return "";
  const cut = text.search(/[?#]/);
  const path = (cut === -1 ? text : text.slice(0, cut)).replace(/[\u0000-\u001f\u007f]/g, "");
  return path.length > EVENT_PATH_LIMIT ? "" : path;
}

/** A prop value that would carry an address, a query string or an identifier. */
function unsafePropValue(value) {
  if (value.length > 120) return true;
  if (/^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|data:|javascript:)/i.test(value)) return true;
  if (value.startsWith("//") || value.includes("?")) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** The props a row may keep: a few short scalars, never what the visitor gave. */
function eventProps(value) {
  let source = value;
  if (typeof source === "string") {
    try { source = JSON.parse(source); } catch { return {}; }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const props = {};
  let count = 0;
  for (const [key, raw] of Object.entries(source)) {
    if (count >= EVENT_PROP_COUNT) break;
    if (!EVENT_PROP_KEY.test(key) || EVENT_UNSAFE_KEY.test(key)) continue;
    let kept;
    if (typeof raw === "string") {
      const text = raw.trim();
      if (!text || unsafePropValue(text)) continue;
      kept = text;
    } else if (typeof raw === "number") {
      if (!Number.isFinite(raw)) continue;
      kept = raw;
    } else if (typeof raw === "boolean") {
      kept = raw;
    } else {
      continue;
    }
    props[key] = kept;
    count += 1;
    if (JSON.stringify(props).length > EVENT_PROPS_LIMIT) {
      delete props[key];
      break;
    }
  }
  return props;
}

/** The event body, up to EVENT_BODY_LIMIT bytes; null when it is larger. */
async function readEventBody(request) {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > EVENT_BODY_LIMIT) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > EVENT_BODY_LIMIT) {
      try { await reader.cancel(); } catch { /* the client already left */ }
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// Per-visitor rate limit, kept in this isolate's memory only: nothing about the
// visitor is written, and the key is a hash, not the address. A shared address
// is one visitor here, so the limit is generous; a burst over it is a script,
// not a page.
const eventRates = new Map();

function visitorKey(request) {
  const address = request.headers.get("cf-connecting-ip") ?? "";
  let hash = 0x811c9dc5;
  for (let index = 0; index < address.length; index += 1) {
    hash ^= address.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

function rateLimited(key, now) {
  if (eventRates.size > 4096) eventRates.clear();
  const seen = eventRates.get(key);
  if (!seen || now - seen.start >= EVENT_WINDOW_MS) {
    eventRates.set(key, { start: now, count: 1 });
    return false;
  }
  seen.count += 1;
  return seen.count > EVENT_MAX_PER_WINDOW;
}

/**
 * POST /api/_site/events is answered here, by the Worker, so it never falls
 * through to the static assets and never 404s. The event store is the R2
 * bucket bound as EVENTS_BUCKET; with no store bound the answer is an explicit
 * 503 that names the missing binding and stores nothing — never a 200, never a
 * silent drop, and never a write into CONTACT_BUCKET, a preview binding or
 * another site's bucket. Every answer is non-cacheable.
 */
async function handleSiteEvents(request, env) {
  if (request.method === "OPTIONS") {
    const allow = env.DB ? "POST, OPTIONS" : "POST, GET, HEAD, OPTIONS";
    return new Response(null, { status: 204, headers: { Allow: allow, "Cache-Control": "no-store" } });
  }
  if (!env.EVENTS_BUCKET && !env.DB) {
    return eventJson(503, {
      ok: false,
      code: "events_storage_unbound",
      error: "events_storage_unbound",
      missing: ["EVENTS_BUCKET"],
      hint: "Bind this site's event store as EVENTS_BUCKET on the Worker; until then nothing is stored.",
    });
  }
  if (!env.DB) {
    // The writer is backend/api.mjs's: one {name, path, props, sid} body is kept
    // in EVENTS_BUCKET (events/<id>.json beside its time-ordered index entry),
    // the Worker-only names are refused with a 400, and a body it cannot store
    // is answered with a failure, never an ok.
    const response = await handleApi(request, env);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  if (request.method !== "POST") {
    const response = eventJson(405, { ok: false, error: "method_not_allowed" });
    response.headers.set("Allow", "POST, OPTIONS");
    return response;
  }
  const now = Date.now();
  if (rateLimited(visitorKey(request), now)) return eventJson(429, { ok: false, error: "rate_limited" });
  const text = await readEventBody(request);
  if (text === null) return eventJson(413, { ok: false, error: "payload_too_large" });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return eventJson(400, { ok: false, error: "invalid_json" });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return eventJson(400, { ok: false, error: "invalid_event" });
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!EVENT_NAME.test(name)) return eventJson(400, { ok: false, error: "invalid_name" });
  if (SERVER_ONLY_EVENTS.has(name)) return eventJson(400, { ok: false, error: "server_only_event" });
  const path = eventPath(body.path);
  if (!path) return eventJson(400, { ok: false, error: "invalid_path" });
  const props = eventProps(body.props);
  // An automated browser's request carries the probe marker: the row says so,
  // and Shipsite's copy of the record never counts it.
  if (request.headers.get("x-shipsite-probe") === "1" || request.headers.get("x-shipsite-qa-visit") === "1") props.probe = 1;
  const sid = typeof body.sid === "string" && EVENT_SID.test(body.sid.trim()) ? body.sid.trim() : "";
  const id = eventId();
  const occurredAt = new Date(now).toISOString();
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, path, JSON.stringify(props), occurredAt, sid)
      .run();
  } catch (error) {
    console.error(`site-events-insert-failed:${error?.name ?? "Error"}`);
    return eventJson(503, { ok: false, error: "storage_unavailable" });
  }
  return eventJson(200, { ok: true, id });
}

// --- GET /api/pay/checkout, /api/pay/callback: the paid path ----------------
// Every buy button on /pricing/ (components/native/PricingPage.tsx) and the
// tool's own paywall open GET /api/pay/checkout?plan=<tier>. This Worker
// answers that address and /api/pay/callback itself, ahead of
// backend/api.mjs, so a buyer is never sent back to
// /pricing/?payments_not_connected=1:
//   - the plan is resolved from content/pricing.json's paid tiers (monthly
//     4.99, annual 39.00), and the amount and the currency in every answer are
//     computed here from that catalog; an amount, a price or a currency in the
//     query string is never used, and its presence is reported as ignored;
//   - with the provider's bindings present the buyer is sent on to the
//     provider's own checkout page, which backend/api.mjs signs (the session,
//     the store record and the private key stay the backend's business);
//   - with a binding missing the answer is JSON with a code and the exact
//     missing names, never a redirect that reads as a broken pricing page.
// The same two addresses carry an offline test (?test=1): a test order, a
// simulated callback, the Pro grant the site reads (/api/auth/me reads
// users/… in R2) and the receipt JSON — marked test in the record and in the
// answer, never sent to the provider, so no card is charged.
const PAY_CHECKOUT_PATH = "/api/pay/checkout";
const PAY_CALLBACK_PATH = "/api/pay/callback";

// content/pricing.json's two paid plans, as the pricing page prints them.
// amountMinor is the server's own number; nothing in a request may change it.
const PAY_PLANS = {
  monthly: { plan: "monthly", tier: "monthly", product: "pro", name: "Pro Monthly", amountMinor: 499, amount: "4.99", currency: "USD", period: "month", days: 31 },
  annual: { plan: "annual", tier: "yearly", product: "pro", name: "Pro Yearly", amountMinor: 3900, amount: "39.00", currency: "USD", period: "year", days: 366 },
};
// plan=pro is the entry offer's monthly plan (backend/api.mjs ENTRY_OFFER).
const PAY_PLAN_ALIASES = { pro: "monthly", "pro-monthly": "monthly", monthly: "monthly", month: "monthly", "pro-annual": "annual", "pro-yearly": "annual", annual: "annual", yearly: "annual", year: "annual" };
// Query parameters that look like an amount: reported, never used.
const PAY_AMOUNT_PARAMS = ["amount", "amount_minor", "amountMinor", "price", "total", "currency"];
const PAY_TEST_FLAGS = new Set(["1", "true", "yes"]);
const PAY_TEST_BUYER = "pay-test@videocompressor.cc";

function payJson(status, body) {
  return eventJson(status, body);
}

function payHex16() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// --- the Worker's own events ------------------------------------------------
// purchase is written by this Worker's own code, once the grant is stored, with
// an "evs_" id: one JSON object at events/<id>.json in the bucket bound as
// EVENTS_BUCKET plus its time-ordered index entry at
// event-index/<occurred_at>/<name>/<id>.json — the shape backend/api.mjs writes
// and reads for /api/_site/events, so the owner's funnel reads both in one
// place. The shipsite_events table answers only on a deployment that binds DB;
// no environment needs one, and none is created for this site.
const EVENT_RECORD_PREFIX = "events/";
const EVENT_INDEX_PREFIX = "event-index/";

async function writeServerEvent(env, name, path, props, occurredAt) {
  const id = `evs_${payHex16()}`;
  const text = JSON.stringify(props ?? {});
  if (env.EVENTS_BUCKET) {
    const record = JSON.stringify({
      id,
      name,
      path,
      props: text,
      occurred_at: occurredAt,
      sid: "",
      environment: env.SHIPSITE_ENVIRONMENT ?? "unknown",
    });
    try {
      await env.EVENTS_BUCKET.put(`${EVENT_RECORD_PREFIX}${id}.json`, record, { httpMetadata: { contentType: "application/json" } });
    } catch (error) {
      console.error(`site-event-write-failed:${error?.name ?? "Error"}`);
      return { ok: false, id: null, stored: null };
    }
    // The index entry is what makes a time window one listing; the event is
    // already stored by id, so a failed index write is logged, never an error.
    try {
      await env.EVENTS_BUCKET.put(`${EVENT_INDEX_PREFIX}${occurredAt}/${name}/${id}.json`, record, { httpMetadata: { contentType: "application/json" } });
    } catch (error) {
      console.error(`site-event-index-failed:${error?.name ?? "Error"}`);
    }
    return { ok: true, id, stored: "r2" };
  }
  if (env.DB) {
    try {
      await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, name, path, text, occurredAt, "")
        .run();
      return { ok: true, id, stored: "d1" };
    } catch (error) {
      console.error(`site-event-insert-failed:${error?.name ?? "Error"}`);
      return { ok: false, id: null, stored: null };
    }
  }
  console.error("site-event-store-unbound");
  return { ok: false, id: null, stored: null };
}

/** One plan as the server prices it: the pricing page's own numbers. */
function paySummary(plan) {
  return {
    plan: plan.plan,
    tier: plan.tier,
    product: plan.product,
    name: plan.name,
    amount: plan.amount,
    amount_minor: plan.amountMinor,
    currency: plan.currency,
    period: plan.period,
  };
}

function payPlanFor(value) {
  const key = PAY_PLAN_ALIASES[String(value ?? "").trim().toLowerCase()];
  return key ? PAY_PLANS[key] : null;
}

function payFlag(value) {
  return PAY_TEST_FLAGS.has(String(value ?? "").trim().toLowerCase());
}

async function payReadJson(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    const body = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}

/** A page opened from a buy button: the visitor is redirected, a script is answered with JSON. */
function payWantsBrowser(request) {
  const accept = String(request.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("text/html") && !accept.includes("application/json");
}

/**
 * What a test order needs and this Worker does not have: the R2 bucket bound as
 * CONTACT_BUCKET keeps the order record and the Pro grant. No D1 database is
 * required anywhere on this site (the account's quota is full): the purchase
 * event goes to the bucket bound as EVENTS_BUCKET, the store /api/_site/events
 * writes to, and a missing event store is reported in the receipt's warnings
 * rather than blocking the grant.
 */
function payStorageMissing(env) {
  return env.CONTACT_BUCKET ? [] : ["CONTACT_BUCKET"];
}

function payStorageError(env) {
  const missing = payStorageMissing(env);
  if (!missing.length) return null;
  const code = "site_storage_unbound";
  return payJson(503, {
    ok: false,
    code,
    error: code,
    missing,
    test: true,
    hint: `A test order writes the order record (orders/<id>.json) and the Pro grant to the R2 bucket bound as CONTACT_BUCKET. Bind ${missing.join(", ")}; no D1 database is needed.`,
  });
}

/** The provider's bindings, named one by one so a missing one is never guessed at. */
function payProviderBindings(env) {
  const environment = String(env.WAFFO_ENVIRONMENT || "test").trim().toLowerCase() === "prod" ? "prod" : "test";
  const keyName = environment === "prod" ? "WAFFO_PRIVATE_KEY" : "WAFFO_TEST_PRIVATE_KEY";
  const storeName = environment === "prod" ? "WAFFO_STORE_ID" : "WAFFO_TEST_STORE_ID";
  const missing = [];
  if (!String(env.WAFFO_MERCHANT_ID ?? "").trim()) missing.push("WAFFO_MERCHANT_ID");
  if (!String(env[keyName] ?? "").trim()) missing.push(keyName);
  if (!String(env[storeName] ?? "").trim()) missing.push(storeName);
  return { provider: "waffo", environment, keyName, storeName, missing, connected: missing.length === 0 };
}

// Test orders written before the move to backend/api.mjs's order records
// (orders/<id>.json in CONTACT_BUCKET, the file the webhook reads) still
// answer from here.
const payOrderLegacyKey = (id) => `pay/test-orders/${id}.json`;

async function payOrderRead(env, id) {
  try {
    const found = await readOrderRecord(env, id);
    if (found.ok && found.order) return found.order;
  } catch { /* falls through to the older key */ }
  try {
    const object = await env.CONTACT_BUCKET.get(payOrderLegacyKey(id));
    if (!object) return null;
    const order = JSON.parse(await object.text());
    return order && typeof order === "object" ? order : null;
  } catch {
    return null;
  }
}

async function payUserRead(env, key) {
  try {
    const object = await env.CONTACT_BUCKET.get(key);
    if (!object) return null;
    const user = JSON.parse(await object.text());
    return user && typeof user === "object" ? user : null;
  } catch {
    return null;
  }
}

async function payCheckout(request, env, url) {
  const method = request.method;
  if (method !== "GET" && method !== "HEAD" && method !== "POST") {
    return payJson(405, { ok: false, code: "method_not_allowed", error: "method_not_allowed" });
  }
  const body = method === "POST" ? await payReadJson(request) : {};
  const requested = String(url.searchParams.get("plan") ?? body.plan ?? url.searchParams.get("tier") ?? body.tier ?? url.searchParams.get("period") ?? body.period ?? "").trim().toLowerCase();
  const plan = payPlanFor(requested);
  if (!plan) {
    return payJson(400, {
      ok: false,
      code: "unknown_plan",
      error: "unknown_plan",
      requested: requested || null,
      plans: Object.keys(PAY_PLANS),
      hint: "Use plan=monthly or plan=annual; plan=pro is the monthly plan the entry offer uses.",
    });
  }
  const ignored = PAY_AMOUNT_PARAMS.filter((name) => url.searchParams.has(name));
  if (payFlag(url.searchParams.get("test") ?? body.test) || String(body.mode ?? "").trim().toLowerCase() === "test") {
    const complete = payFlag(url.searchParams.get("complete") ?? body.complete);
    return payTestCheckout(env, plan, url, complete);
  }
  return payLiveCheckout(request, env, url, plan, ignored);
}

async function payLiveCheckout(request, env, url, plan, ignored = []) {
  const summary = paySummary(plan);
  const bindings = payProviderBindings(env);
  if (!bindings.connected) {
    return payJson(503, {
      ok: false,
      code: "payments_not_connected",
      error: "payments_not_connected",
      provider: bindings.provider,
      environment: bindings.environment,
      missing: bindings.missing,
      plan: summary,
      ignored,
      charged: false,
      hint: `Bind ${bindings.missing.join(", ")} on this Worker; until then no checkout can start and nothing is charged.`,
    });
  }
  const forwardUrl = new URL("/api/waffo/checkout", url);
  const forwarded = new Request(forwardUrl.toString(), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", cookie: request.headers.get("cookie") ?? "" },
    body: JSON.stringify({ plan: plan.plan === "annual" ? "yearly" : "monthly", amount_minor: plan.amountMinor, currency: plan.currency, plan_tier: plan.plan }),
  });
  let status = 502;
  let data = null;
  try {
    const answer = await handleApi(forwarded, env);
    status = answer.status;
    data = await answer.json().catch(() => null);
  } catch (error) {
    console.error(`pay-checkout-forward-failed:${error?.name ?? "Error"}`);
    return payJson(502, { ok: false, code: "checkout_unavailable", error: "checkout_unavailable", plan: summary, ignored, charged: false });
  }
  if (status >= 200 && status < 300 && data?.checkout_url) {
    if (payWantsBrowser(request)) {
      return new Response(null, { status: 303, headers: { Location: data.checkout_url, "Cache-Control": "no-store" } });
    }
    return payJson(200, {
      ok: true,
      status: "redirecting",
      order_id: data.order_id ?? null,
      plan: summary,
      environment: data.environment ?? bindings.environment,
      test_mode: Boolean(data.test_mode),
      checkout_url: data.checkout_url,
      ignored,
    });
  }
  const code = data?.error || "checkout_failed";
  if (status === 401 && payWantsBrowser(request)) {
    const returnTo = `${url.pathname}${url.search}`;
    const signIn = new URL("/api/auth/google/start", url);
    signIn.searchParams.set("returnTo", returnTo);
    return new Response(null, { status: 303, headers: { Location: signIn.pathname + signIn.search, "Cache-Control": "no-store" } });
  }
  const signInMissing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET"].filter((name) => !String(env[name] ?? "").trim());
  return payJson(status >= 400 && status < 600 ? status : 502, {
    ok: false,
    code,
    error: code,
    plan: summary,
    ignored,
    charged: false,
    ...(data?.environment ? { environment: data.environment } : {}),
    ...(code === "auth_required" ? { sign_in: data?.sign_in ?? "/api/auth/google/start?returnTo=/pricing/", sign_in_missing: signInMissing } : {}),
    provider_status: status,
    hint: code === "auth_required" ? "Sign in first; the buy button opens this address again afterwards." : "The provider's checkout did not start; nothing was charged.",
  });
}

async function payTestCheckout(env, plan, url, complete) {
  const blocked = payStorageError(env);
  if (blocked) return blocked;
  const summary = paySummary(plan);
  const id = `ord_test_${payHex16()}`;
  const createdAt = new Date().toISOString();
  const order = {
    id,
    test: true,
    source: "test",
    status: "pending",
    buyer: PAY_TEST_BUYER,
    plan: plan.plan,
    tier: plan.tier,
    product: plan.product,
    amount: plan.amount,
    amount_minor: plan.amountMinor,
    currency: plan.currency,
    environment: String(env.SHIPSITE_ENVIRONMENT ?? "unknown"),
    created_at: createdAt,
  };
  // The order record backend/api.mjs's webhook and reconcile read back
  // (orders/<id>.json in CONTACT_BUCKET), so one order is readable across the
  // whole checkout flow with no database bound.
  const opened = await writeOrderRecord(env, order);
  if (!opened.ok) {
    console.error(`pay-test-order-failed:${opened.error}`);
    return payJson(503, { ok: false, code: "storage_unavailable", error: "storage_unavailable", test: true, plan: summary });
  }
  if (complete) return payTestCredit(env, order);
  const callback = new URL(PAY_CALLBACK_PATH, url);
  callback.searchParams.set("test", "1");
  callback.searchParams.set("order", id);
  return payJson(200, {
    ok: true,
    test: true,
    mode: "test",
    status: "pending",
    order_id: id,
    plan: summary,
    buyer: order.buyer,
    charged: false,
    callback_url: callback.toString(),
    callback_path: callback.pathname + callback.search,
    note: "Test order: no provider is called and no card is charged. Open callback_url (or call this address again with &complete=1) to simulate the provider's confirmation; the grant it writes is marked pro_source=test.",
  });
}

/** The simulated confirmation: writes the Pro grant and the purchase row, and answers with the receipt. */
async function payTestCredit(env, order) {
  const plan = PAY_PLANS[order.plan];
  if (!plan) return payJson(400, { ok: false, code: "unknown_plan", error: "unknown_plan", order_id: order.id ?? null, plan: order.plan ?? null });
  const summary = paySummary(plan);
  const now = Date.now();
  const proUntil = now + plan.days * 24 * 3600 * 1000;
  const creditedAt = new Date(now).toISOString();
  const warnings = [];
  const stored = { db: false, events: null, purchase_event: null, order: null, user: null };
  const buyer = String(order.buyer || PAY_TEST_BUYER).toLowerCase();
  const userKey = `users/${encodeURIComponent(buyer)}.json`;
  const existing = await payUserRead(env, userKey);
  // The record /api/auth/me reads; pro_source/pro_environment "test" is what
  // backend/api.mjs's planOf() refuses to honour in production.
  const user = {
    ...(existing ?? {}),
    email: buyer,
    plan: "pro",
    pro_until: proUntil,
    billing_period: plan.tier,
    waffo_plan: plan.tier,
    pro_source: "test",
    pro_environment: "test",
    test_order_id: order.id,
    created_at: existing?.created_at ?? creditedAt,
    updated_at: creditedAt,
  };
  try {
    await env.CONTACT_BUCKET.put(userKey, JSON.stringify(user), { httpMetadata: { contentType: "application/json" } });
    stored.user = userKey;
  } catch (error) {
    console.error(`pay-test-grant-failed:${error?.name ?? "Error"}`);
    warnings.push("entitlement_not_stored");
  }
  // The purchase row the funnel reads: the Worker's own write, an "evs_" id,
  // into the store /api/_site/events uses (EVENTS_BUCKET with no D1 bound).
  const purchase = await writeServerEvent(env, "purchase", "/pricing/", {
    plan: plan.plan,
    tier: plan.tier,
    amount_minor: plan.amountMinor,
    currency: plan.currency,
    test: true,
    order: order.id,
  }, creditedAt);
  if (purchase.ok) {
    stored.events = purchase.stored;
    stored.purchase_event = purchase.id;
  } else {
    console.error("pay-test-purchase-failed:not_stored");
    warnings.push("purchase_event_not_stored");
  }
  const credited = { ...order, status: "credited", credited_at: creditedAt, pro_until: proUntil };
  const storedOrder = await writeOrderRecord(env, credited);
  if (storedOrder.ok) stored.order = `orders/${order.id}.json`;
  else {
    console.error(`pay-test-order-update-failed:${storedOrder.error}`);
    warnings.push("order_not_updated");
  }
  return payJson(200, {
    ok: true,
    test: true,
    mode: "test",
    status: "credited",
    order_id: order.id,
    plan: summary,
    charged: false,
    receipt: {
      order_id: order.id,
      plan: plan.plan,
      tier: plan.tier,
      name: plan.name,
      amount: plan.amount,
      amount_minor: plan.amountMinor,
      currency: plan.currency,
      period: plan.period,
      buyer,
      paid: true,
      charged: false,
      test: true,
      credited_at: creditedAt,
    },
    entitlement: { plan: "pro", tier: plan.tier, pro_until: proUntil, pro_until_iso: new Date(proUntil).toISOString(), source: "test", environment: "test" },
    stored,
    ...(warnings.length ? { warnings } : {}),
  });
}

async function payTestCallback(env, url) {
  const blocked = payStorageError(env);
  if (blocked) return blocked;
  const id = String(url.searchParams.get("order") ?? url.searchParams.get("order_id") ?? "").trim();
  if (!/^ord_test_[0-9a-f]{16}$/.test(id)) {
    return payJson(400, { ok: false, code: "invalid_order", error: "invalid_order", test: true, hint: "Pass the ord_test_… id a test checkout returned as ?order=." });
  }
  const order = await payOrderRead(env, id);
  if (!order) return payJson(404, { ok: false, code: "order_not_found", error: "order_not_found", order_id: id, test: true });
  return payTestCredit(env, order);
}

async function payCallback(request, env, url) {
  const signature = request.headers.get("x-waffo-signature") || request.headers.get("x-payment-signature");
  if (signature) {
    // The provider's own callback: it carries the provider's signature, so it
    // goes to the backend's verified handler unchanged.
    if (request.method !== "POST") return payJson(405, { ok: false, code: "method_not_allowed", error: "method_not_allowed" });
    const forwarded = new Request(new URL("/api/waffo/webhook", url).toString(), request);
    return handleApi(forwarded, env);
  }
  if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "POST") {
    return payJson(405, { ok: false, code: "method_not_allowed", error: "method_not_allowed" });
  }
  const body = request.method === "POST" ? await payReadJson(request) : {};
  if (payFlag(url.searchParams.get("test") ?? body.test) || String(body.mode ?? "").trim().toLowerCase() === "test") {
    return payTestCallback(env, url);
  }
  const orderId = String(url.searchParams.get("order") ?? url.searchParams.get("order_id") ?? body.order ?? body.order_id ?? "").trim() || null;
  const status = String(url.searchParams.get("status") ?? body.status ?? "").trim().toLowerCase();
  const failed = ["failed", "canceled", "cancelled", "expired", "error"].includes(status);
  if (payWantsBrowser(request)) {
    const target = new URL(failed ? "/pricing/?checkout_failed=1" : "/pricing/?waffo_success=1", url);
    return new Response(null, { status: 303, headers: { Location: target.pathname + target.search, "Cache-Control": "no-store" } });
  }
  return payJson(200, {
    ok: true,
    received: true,
    status: status || "received",
    order_id: orderId,
    credited: false,
    reconcile: "/api/pay/reconcile",
    note: "The grant is written by the provider's verified callback (/api/waffo/webhook, signature checked by backend/api.mjs) or by /api/pay/reconcile; this address only acknowledges the return.",
  });
}

/** /api/pay/checkout and /api/pay/callback, or null for every other /api path (backend/api.mjs answers those unchanged). */
async function handlePayRoutes(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "");
  if (path === PAY_CHECKOUT_PATH) return payCheckout(request, env, url);
  if (path === PAY_CALLBACK_PATH) return payCallback(request, env, url);
  return null;
}

export default {
  async fetch(request, env) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const productionDomainUrl = productionDomainRedirect(request.url, env);
    if (productionDomainUrl) {
      return new Response(null, { status: 301, headers: { Location: productionDomainUrl, "Cache-Control": "public, max-age=3600" } });
    }
    const url = new URL(request.url);
    if (url.pathname === "/compress-video-to-16mb" || url.pathname === "/compress-video-to-16mb/") {
      const target = new URL("/compress-video-to-10mb/", url);
      target.search = url.search;
      return new Response(null, { status: 301, headers: { Location: target.pathname + target.search, "Cache-Control": "public, max-age=31536000, immutable" } });
    }
    if (url.pathname.startsWith("/api/")) {
      // The two paid addresses are answered here first: a buyer goes to the
      // provider's checkout, or gets JSON naming the missing binding — never a
      // redirect to the pricing page that reads as a failure.
      const payResponse = await handlePayRoutes(request, env, url);
      // The measurement route is handled by the Worker itself. It delegates
      // the EVENTS_BUCKET write to backend/api.mjs below, but never falls
      // through to Pages Functions or a static/private _site directory.
      const siteEvents = payResponse || url.pathname.replace(/\/+$/, "") !== SITE_EVENTS_PATH
        ? null
        : await handleSiteEvents(request, env);
      const apiResponse = payResponse ?? siteEvents ?? (await handleApi(request, env));
      const apiHeaders = new Headers(apiResponse.headers);
      if (!robotsIndexable(env)) apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(apiResponse.body, { status: apiResponse.status, headers: apiHeaders });
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(url.pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The search policy comes from the environment alone, and it replaces
    // whatever the asset layer shipped: production pages are indexable
    // (index, follow), a preview keeps every page and redirect out of search
    // (noindex, nofollow). Setting it here is what removes a static
    // "noindex, nofollow" that an older build wrote into dist/; a 4xx keeps no
    // robots header at all.
    if (response.status < 400) {
      headers.set("X-Robots-Tag", robotsTagFor(env));
    } else {
      headers.delete("X-Robots-Tag");
    }
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")`
    // mismatch — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2877ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the miss stays
    // diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com https://*.waffo.ai https://*.waffo.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
