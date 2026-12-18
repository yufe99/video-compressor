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

import { handleApi } from "./backend/api.mjs";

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
// {name, path, props, sid} with sendBeacon or a keepalive fetch. This route
// keeps it in the D1 bound as DB, table shipsite_events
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
// When the Worker binds no D1, this route returns null and falls through to
// backend/api.mjs, whose EVENTS_BUCKET path keeps the event as one JSON object,
// so no event is lost.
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

/** POST /api/_site/events on D1, or null when this Worker binds no D1 (backend/api.mjs keeps the EVENTS_BUCKET path then). */
async function handleSiteEvents(request, env) {
  if (!env.DB) return null;
  if (request.method !== "POST") return eventJson(405, { ok: false, error: "method_not_allowed" });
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
      const siteEvents = url.pathname.replace(/\/+$/, "") === SITE_EVENTS_PATH ? await handleSiteEvents(request, env) : null;
      const apiResponse = siteEvents ?? (await handleApi(request, env));
      const apiHeaders = new Headers(apiResponse.headers);
      if (env.SHIPSITE_ENVIRONMENT === "preview") apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(apiResponse.body, { status: apiResponse.status, headers: apiHeaders });
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(url.pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // A preview (any host that is not the site's production domain) keeps
    // every page out of search: the header on every page and redirect.
    if (env.SHIPSITE_ENVIRONMENT === "preview" && response.status < 400) {
      headers.set("X-Robots-Tag", "noindex, nofollow");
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
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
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
