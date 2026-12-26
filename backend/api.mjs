// The site's API surface (backend-contract.md). Every route answers honestly
// for the environment it runs in: with no payment provider and no Google
// credentials bound, paid and signed-in paths say so instead of pretending.
// The contact form is the one route that must always work, so it stores in R2;
// no route needs a D1 database (this account's D1 quota is full).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function wantsBrowser(request) {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function notConnectedResponse(request, path) {
  // A visitor who opens the address by hand gets a page, not raw JSON; a
  // script gets the machine-readable error the contract names.
  if (wantsBrowser(request)) {
    return Response.redirect(new URL(`${path}?payments_not_connected=1`, request.url).toString(), 303);
  }
  return json({ error: "payments_not_connected" }, 503);
}

// --- Rate limiting (in-memory; one isolate serves many requests) ----------
const hitWindows = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const entry = hitWindows.get(key);
  if (!entry || now - entry.start > windowMs) {
    hitWindows.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

// --- Plans (the pricing contract's own numbers) ---------------------------
// Pro is 9 USD a month, or 90 USD a year billed once, in USD. Every amount
// this Worker quotes or charges for Pro — the plan list, the entry offer's
// words, the Waffo product prices and the checkout order record — is derived
// from these two constants, so content/pricing.json, the schema.org offers
// and the backend stay one number. No first-month offer: a paid checkout is
// charged exactly one of these two amounts.
export const priceMonthly = 9;
export const priceAnnual = 90;
export const PLANS = [
  {
    id: "free",
    name: "Free",
    priceMonthly: 0,
    priceYearly: 0,
    limits: { compressionsPerMonth: 5, maxResolution: "720p", maxMinutes: 5, filesPerRun: 1, watermark: true, exactTarget: false },
    features: ["5 compressions a month", "One file at a time", "Output up to 720p, clips up to 5 minutes", "Preset target sizes (Discord, WhatsApp, Email)", "Small watermark on free output", "Nothing uploaded, no ads"],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthly,
    priceYearly: priceAnnual,
    billingPeriod: "monthly",
    limits: { compressionsPerMonth: 200, maxResolution: "4K", maxMinutes: 15, filesPerRun: 5, watermark: false, exactTarget: true },
    features: ["200 compressions a month (unlimited on yearly billing)", "Up to 5 videos in one run", "Sources up to 4K and 15 minutes", "Exact custom target size", "No watermark"],
  },
];

export const ENTRY_OFFER = {
  id: "pro",
  tierId: "pro",
  offer: "pro",
  periods: ["monthly", "yearly"],
  button: `Upgrade to Pro — ${priceMonthly}/month`,
  terms: `${priceMonthly}/month or ${priceAnnual}/year. Cancel anytime.`,
  href: "/api/pay/checkout?offer=pro&period=monthly",
};

export function paymentsConnected(env) {
  return Boolean(env.PAYMENT_PROVIDER && (env.STRIPE_SECRET_KEY || env.PAYMENT_SECRET_KEY));
}

// --- Contact ---------------------------------------------------------------
// Stored as one JSON object per message in the R2 contact bucket. D1 could
// not be created on this account (the account's database limit was already
// reached by the owner's other projects), so the one route that must always
// work stores in R2 instead; the bucket is recorded in wrangler.toml for
// both environments.
async function contact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (rateLimited(`contact:${clientIp(request)}`, 10, 60 * 60 * 1000)) {
    return json({ error: "rate_limited" }, 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!message || message.length < 1 || message.length > 5000) {
    return json({ error: "message_required" }, 422);
  }
  if (!EMAIL_RE.test(email)) {
    return json({ error: "invalid_email" }, 422);
  }
  const id = crypto.randomUUID();
  const record = { id, email, message, submitted_at: new Date().toISOString() };
  await env.CONTACT_BUCKET.put(`contact/${id}.json`, JSON.stringify(record), {
    httpMetadata: { contentType: "application/json" },
  });
  return json({ ok: true, id });
}

// --- Auth ------------------------------------------------------------------
// Google OAuth + HMAC session cookie. Users and monthly usage live as JSON
// objects in the R2 contact bucket (no D1/KV bound on this account).
// plan/pro_until are the entitlement fields a payment webhook will set.
const SESSION_COOKIE = "vc_session";
const HINT_COOKIE = "shipsite_session_hint";
// Billing-period limits inside the one paid plan (2026-12-13): free 5/mo,
// Pro on monthly billing 200/mo, Pro on yearly billing unlimited.
// null = unlimited.
const TIER_LIMITS = {
  free: { compressionsPerMonth: 5, maxOutputHeight: 720, maxMinutes: 5, filesPerRun: 1, watermark: true, exactTarget: false },
  monthly: { compressionsPerMonth: 200, maxOutputHeight: 2160, maxMinutes: 15, filesPerRun: 5, watermark: false, exactTarget: true },
  yearly: { compressionsPerMonth: null, maxOutputHeight: 2160, maxMinutes: 30, filesPerRun: 10, watermark: false, exactTarget: true },
};

export function googleConnected(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));
function unb64url(str) {
  const pad = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}
async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
async function makeSession(env, email) {
  const payload = b64urlJson({ email, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  return `${payload}.${await hmac(env, payload)}`;
}
async function readSession(request, env) {
  if (!env.SESSION_SECRET) return null;
  const cookie = request.headers.get("cookie") ?? "";
  let token = null;
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) token = decodeURIComponent(v.join("="));
  }
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if ((await hmac(env, payload)) !== sig) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64url(payload)));
    if (!data.email || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}
function sessionCookies(token) {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
    `${HINT_COOKIE}=1; Path=/; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
  ];
}
function clearCookies() {
  return [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
    `sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  ];
}
const userKey = (email) => `users/${encodeURIComponent(email.toLowerCase())}.json`;
const monthKey = (email) => `usage/${encodeURIComponent(email.toLowerCase())}/${new Date().toISOString().slice(0, 7)}.json`;
async function r2Json(env, key) {
  if (!env.CONTACT_BUCKET) return null;
  const obj = await env.CONTACT_BUCKET.get(key);
  return obj ? JSON.parse(await obj.text()) : null;
}
async function r2Put(env, key, value) {
  await env.CONTACT_BUCKET.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });
}
function planOf(user, env) {
  if (user?.plan !== "pro") return "free";
  // A Pro granted by a Waffo TEST payment (pro_source/pro_environment=test)
  // must not carry into production: once WAFFO_ENVIRONMENT=prod it reads as
  // free again until a real payment credits it. The record itself is left
  // untouched so test history stays auditable.
  const testGranted = user.pro_source === "test" || user.pro_environment === "test";
  if (testGranted && env && String(env.WAFFO_ENVIRONMENT || "test").trim().toLowerCase() === "prod") return "free";
  if (!user.pro_until || user.pro_until > Date.now()) return "pro";
  return "free";
}
// Billing-period tier: free | monthly | yearly. A Pro record with no
// period on file reads as monthly (the smaller allowance), never yearly.
function tierOf(user, env) {
  if (planOf(user, env) !== "pro") return "free";
  const period = user.billing_period || user.waffo_plan;
  return period === "yearly" ? "yearly" : "monthly";
}
async function usageOf(env, email, tier = "free") {
  const rec = await r2Json(env, monthKey(email));
  return { used: rec?.used ?? 0, limit: TIER_LIMITS[tier].compressionsPerMonth, month: new Date().toISOString().slice(0, 7) };
}

async function authMe(request, env) {
  const session = await readSession(request, env);
  if (!session) return json({ signedIn: false, error: "no_session" }, 401);
  const user = (await r2Json(env, userKey(session.email))) ?? { email: session.email, plan: "free" };
  const plan = planOf(user, env);
  const tier = tierOf(user, env);
  const limits = TIER_LIMITS[tier];
  const usage = await usageOf(env, user.email, tier);
  const proUntil = plan === "pro" ? (user.pro_until ?? null) : null;
  return json({
    signedIn: true,
    user: { email: user.email, name: user.name ?? null, picture: user.picture ?? null },
    plan,
    tier,
    plan_label: tier === "free" ? "Free" : "Pro",
    billing_period: tier === "free" ? null : tier,
    limits,
    entitlements: {
      compressions_per_month: limits.compressionsPerMonth,
      max_output_height: limits.maxOutputHeight,
      resolution: limits.maxOutputHeight >= 2160 ? "4K" : `${limits.maxOutputHeight}p`,
      max_minutes_per_file: limits.maxMinutes,
      files_per_run: limits.filesPerRun,
      watermark: limits.watermark,
      exact_target_size: limits.exactTarget,
    },
    pro_until: proUntil,
    pro_until_iso: proUntil ? new Date(proUntil).toISOString() : null,
    waffo_plan: user.waffo_plan ?? null,
    subscription: plan === "pro",
    usage: { ...usage, remaining: usage.limit == null ? null : Math.max(0, usage.limit - usage.used) },
  });
}

async function logout(request, env) {
  const headers = new Headers();
  for (const c of clearCookies()) headers.append("set-cookie", c);
  if (wantsBrowser(request) && request.headers.get("x-requested-with") !== "fetch") {
    headers.set("location", new URL("/", request.url).toString());
    return new Response(null, { status: 303, headers });
  }
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

async function usageConsume(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const session = await readSession(request, env);
  if (!session) return json({ error: "auth_required" }, 401);
  let body = {};
  try { body = await request.json(); } catch { /* default 1 */ }
  const count = Math.max(1, Math.min(10, Number(body.count) || 1));
  const user = (await r2Json(env, userKey(session.email))) ?? { email: session.email, plan: "free" };
  const plan = planOf(user, env);
  const tier = tierOf(user, env);
  const limits = TIER_LIMITS[tier];
  // Server-side check of the declared job shape against the tier. The
  // encode itself runs in the browser, so these fields are what the
  // server can verify; the tool enforces the same limits before encoding.
  if (count > limits.filesPerRun) {
    return json({ error: "batch_limit_exceeded", plan, tier, limits }, 403);
  }
  const durationSec = Number(body.durationSec);
  if (Number.isFinite(durationSec) && durationSec > limits.maxMinutes * 60) {
    return json({ error: "duration_limit_exceeded", plan, tier, limits }, 403);
  }
  const outputHeight = Number(body.outputHeight);
  if (Number.isFinite(outputHeight) && outputHeight > limits.maxOutputHeight) {
    return json({ error: "resolution_limit_exceeded", plan, tier, limits }, 403);
  }
  if (body.exactTarget === true && !limits.exactTarget) {
    return json({ error: "exact_target_pro_only", plan, tier, limits }, 403);
  }
  const usage = await usageOf(env, session.email, tier);
  if (limits.compressionsPerMonth != null && usage.used + count > limits.compressionsPerMonth) {
    return json({ error: tier === "free" ? "free_limit_reached" : "monthly_limit_reached", plan, tier, usage }, 402);
  }
  const next = { used: usage.used + count, updated_at: new Date().toISOString() };
  await r2Put(env, monthKey(session.email), next);
  return json({ ok: true, plan, tier, limits, usage: { used: next.used, limit: limits.compressionsPerMonth } });
}

async function googleCallback(request, env, url) {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = request.headers.get("cookie") ?? "";
  let expected = null, returnTo = "/";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "vc_oauth_state") {
      try { const d = JSON.parse(new TextDecoder().decode(unb64url(decodeURIComponent(v.join("="))))); expected = d.state; returnTo = d.returnTo || "/"; } catch { /* invalid */ }
    }
  }
  if (!code || !state || state !== expected) return json({ error: "oauth_state_invalid" }, 400);
  if (!googleConnected(env)) return json({ error: "google_auth_not_configured" }, 400);
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return json({ error: "google_token_exchange_failed" }, 502);
  const tokens = await tokenRes.json();
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) return json({ error: "google_userinfo_failed" }, 502);
  const info = await infoRes.json();
  if (!info.email || info.email_verified === false) return json({ error: "google_email_unverified" }, 403);
  const existing = await r2Json(env, userKey(info.email));
  const user = {
    ...(existing ?? {}),
    email: info.email.toLowerCase(),
    name: info.name ?? null,
    picture: info.picture ?? null,
    plan: existing?.plan ?? "free",
    pro_until: existing?.pro_until ?? null,
    created_at: existing?.created_at ?? new Date().toISOString(),
    last_login_at: new Date().toISOString(),
  };
  await r2Put(env, userKey(user.email), user);
  const headers = new Headers({ location: new URL(returnTo.startsWith("/") ? returnTo : "/", url.origin).toString() });
  for (const c of sessionCookies(await makeSession(env, user.email))) headers.append("set-cookie", c);
  headers.append("set-cookie", "vc_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  return new Response(null, { status: 302, headers });
}


// --- Waffo subscription checkout -------------------------------------------
// Sealed until owner runs /api/waffo/admin-setup (creates Pro monthly/yearly
// subscription products + webhook in the Waffo store, setup record in R2).
// Dual mode via WAFFO_ENVIRONMENT=test|prod (default test — Alexander:
// test-mode verification before production, 2026-12-13):
//   test: WAFFO_TEST_PRIVATE_KEY (secret) + WAFFO_TEST_STORE_ID (var),
//         setup record R2 waffo/setup-test.json, test webhook (testMode:true).
//         Test checkout/webhook credit ONLY the owner email, marked source=test.
//   prod: WAFFO_PRIVATE_KEY (secret) + WAFFO_STORE_ID (var),
//         setup record R2 waffo/setup-live.json, live webhook.
// WAFFO_MERCHANT_ID is account-wide. Store ID may also come from
// ?storeId=STO_... on the first admin-setup run of that mode.
const WAFFO_OWNER = "yufe99@gmail.com";
function waffoMode(env) {
  const test = String(env.WAFFO_ENVIRONMENT || "test").trim().toLowerCase() !== "prod";
  return {
    test,
    environment: test ? "test" : "prod",
    privateKey: test ? env.WAFFO_TEST_PRIVATE_KEY : env.WAFFO_PRIVATE_KEY,
    privateKeyName: test ? "WAFFO_TEST_PRIVATE_KEY" : "WAFFO_PRIVATE_KEY",
    storeId: test ? env.WAFFO_TEST_STORE_ID : env.WAFFO_STORE_ID,
    storeIdName: test ? "WAFFO_TEST_STORE_ID" : "WAFFO_STORE_ID",
    setupKey: test ? "waffo/setup-test.json" : "waffo/setup-live.json",
  };
}
// The Waffo products' prices are the plan constants written the way Waffo
// takes them (a decimal string): $9.00 a month, $90.00 a year.
const WAFFO_PRODUCTS = {
  monthly: { name: "Video Compressor Pro — monthly", amount: priceMonthly.toFixed(2), currency: "USD", billingPeriod: "monthly", days: 31 },
  yearly: { name: "Video Compressor Pro — yearly", amount: priceAnnual.toFixed(2), currency: "USD", billingPeriod: "yearly", days: 366 },
};

// A charged amount that is the annual price ("90", "90.00") reads as yearly;
// anything else ("9", "9.00") is the monthly price.
const ANNUAL_AMOUNT = new RegExp(`^${priceAnnual}(?:\\.\\d{1,2})?// The site's API surface (backend-contract.md). Every route answers honestly
// for the environment it runs in: with no payment provider and no Google
// credentials bound, paid and signed-in paths say so instead of pretending.
// The contact form is the one route that must always work, so it stores in R2;
// no route needs a D1 database (this account's D1 quota is full).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function wantsBrowser(request) {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function notConnectedResponse(request, path) {
  // A visitor who opens the address by hand gets a page, not raw JSON; a
  // script gets the machine-readable error the contract names.
  if (wantsBrowser(request)) {
    return Response.redirect(new URL(`${path}?payments_not_connected=1`, request.url).toString(), 303);
  }
  return json({ error: "payments_not_connected" }, 503);
}

// --- Rate limiting (in-memory; one isolate serves many requests) ----------
const hitWindows = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const entry = hitWindows.get(key);
  if (!entry || now - entry.start > windowMs) {
    hitWindows.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

// --- Plans (the pricing contract's own numbers) ---------------------------
// Pro is 9 USD a month, or 90 USD a year billed once, in USD. Every amount
// this Worker quotes or charges for Pro — the plan list, the entry offer's
// words, the Waffo product prices and the checkout order record — is derived
// from these two constants, so content/pricing.json, the schema.org offers
// and the backend stay one number. No first-month offer: a paid checkout is
// charged exactly one of these two amounts.
export const priceMonthly = 9;
export const priceAnnual = 90;
export const PLANS = [
  {
    id: "free",
    name: "Free",
    priceMonthly: 0,
    priceYearly: 0,
    limits: { compressionsPerMonth: 5, maxResolution: "720p", maxMinutes: 5, filesPerRun: 1, watermark: true, exactTarget: false },
    features: ["5 compressions a month", "One file at a time", "Output up to 720p, clips up to 5 minutes", "Preset target sizes (Discord, WhatsApp, Email)", "Small watermark on free output", "Nothing uploaded, no ads"],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthly,
    priceYearly: priceAnnual,
    billingPeriod: "monthly",
    limits: { compressionsPerMonth: 200, maxResolution: "4K", maxMinutes: 15, filesPerRun: 5, watermark: false, exactTarget: true },
    features: ["200 compressions a month (unlimited on yearly billing)", "Up to 5 videos in one run", "Sources up to 4K and 15 minutes", "Exact custom target size", "No watermark"],
  },
];

export const ENTRY_OFFER = {
  id: "pro",
  tierId: "pro",
  offer: "pro",
  periods: ["monthly", "yearly"],
  button: `Upgrade to Pro — ${priceMonthly}/month`,
  terms: `${priceMonthly}/month or ${priceAnnual}/year. Cancel anytime.`,
  href: "/api/pay/checkout?offer=pro&period=monthly",
};

export function paymentsConnected(env) {
  return Boolean(env.PAYMENT_PROVIDER && (env.STRIPE_SECRET_KEY || env.PAYMENT_SECRET_KEY));
}

// --- Contact ---------------------------------------------------------------
// Stored as one JSON object per message in the R2 contact bucket. D1 could
// not be created on this account (the account's database limit was already
// reached by the owner's other projects), so the one route that must always
// work stores in R2 instead; the bucket is recorded in wrangler.toml for
// both environments.
async function contact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (rateLimited(`contact:${clientIp(request)}`, 10, 60 * 60 * 1000)) {
    return json({ error: "rate_limited" }, 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!message || message.length < 1 || message.length > 5000) {
    return json({ error: "message_required" }, 422);
  }
  if (!EMAIL_RE.test(email)) {
    return json({ error: "invalid_email" }, 422);
  }
  const id = crypto.randomUUID();
  const record = { id, email, message, submitted_at: new Date().toISOString() };
  await env.CONTACT_BUCKET.put(`contact/${id}.json`, JSON.stringify(record), {
    httpMetadata: { contentType: "application/json" },
  });
  return json({ ok: true, id });
}

// --- Auth ------------------------------------------------------------------
// Google OAuth + HMAC session cookie. Users and monthly usage live as JSON
// objects in the R2 contact bucket (no D1/KV bound on this account).
// plan/pro_until are the entitlement fields a payment webhook will set.
const SESSION_COOKIE = "vc_session";
const HINT_COOKIE = "shipsite_session_hint";
// Billing-period limits inside the one paid plan (2026-12-13): free 5/mo,
// Pro on monthly billing 200/mo, Pro on yearly billing unlimited.
// null = unlimited.
const TIER_LIMITS = {
  free: { compressionsPerMonth: 5, maxOutputHeight: 720, maxMinutes: 5, filesPerRun: 1, watermark: true, exactTarget: false },
  monthly: { compressionsPerMonth: 200, maxOutputHeight: 2160, maxMinutes: 15, filesPerRun: 5, watermark: false, exactTarget: true },
  yearly: { compressionsPerMonth: null, maxOutputHeight: 2160, maxMinutes: 30, filesPerRun: 10, watermark: false, exactTarget: true },
};

export function googleConnected(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));
function unb64url(str) {
  const pad = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}
async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
async function makeSession(env, email) {
  const payload = b64urlJson({ email, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  return `${payload}.${await hmac(env, payload)}`;
}
async function readSession(request, env) {
  if (!env.SESSION_SECRET) return null;
  const cookie = request.headers.get("cookie") ?? "";
  let token = null;
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) token = decodeURIComponent(v.join("="));
  }
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if ((await hmac(env, payload)) !== sig) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(unb64url(payload)));
    if (!data.email || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}
function sessionCookies(token) {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
    `${HINT_COOKIE}=1; Path=/; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
  ];
}
function clearCookies() {
  return [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
    `sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  ];
}
const userKey = (email) => `users/${encodeURIComponent(email.toLowerCase())}.json`;
const monthKey = (email) => `usage/${encodeURIComponent(email.toLowerCase())}/${new Date().toISOString().slice(0, 7)}.json`;
async function r2Json(env, key) {
  if (!env.CONTACT_BUCKET) return null;
  const obj = await env.CONTACT_BUCKET.get(key);
  return obj ? JSON.parse(await obj.text()) : null;
}
async function r2Put(env, key, value) {
  await env.CONTACT_BUCKET.put(key, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });
}
function planOf(user, env) {
  if (user?.plan !== "pro") return "free";
  // A Pro granted by a Waffo TEST payment (pro_source/pro_environment=test)
  // must not carry into production: once WAFFO_ENVIRONMENT=prod it reads as
  // free again until a real payment credits it. The record itself is left
  // untouched so test history stays auditable.
  const testGranted = user.pro_source === "test" || user.pro_environment === "test";
  if (testGranted && env && String(env.WAFFO_ENVIRONMENT || "test").trim().toLowerCase() === "prod") return "free";
  if (!user.pro_until || user.pro_until > Date.now()) return "pro";
  return "free";
}
// Billing-period tier: free | monthly | yearly. A Pro record with no
// period on file reads as monthly (the smaller allowance), never yearly.
function tierOf(user, env) {
  if (planOf(user, env) !== "pro") return "free";
  const period = user.billing_period || user.waffo_plan;
  return period === "yearly" ? "yearly" : "monthly";
}
async function usageOf(env, email, tier = "free") {
  const rec = await r2Json(env, monthKey(email));
  return { used: rec?.used ?? 0, limit: TIER_LIMITS[tier].compressionsPerMonth, month: new Date().toISOString().slice(0, 7) };
}

async function authMe(request, env) {
  const session = await readSession(request, env);
  if (!session) return json({ signedIn: false, error: "no_session" }, 401);
  const user = (await r2Json(env, userKey(session.email))) ?? { email: session.email, plan: "free" };
  const plan = planOf(user, env);
  const tier = tierOf(user, env);
  const limits = TIER_LIMITS[tier];
  const usage = await usageOf(env, user.email, tier);
  const proUntil = plan === "pro" ? (user.pro_until ?? null) : null;
  return json({
    signedIn: true,
    user: { email: user.email, name: user.name ?? null, picture: user.picture ?? null },
    plan,
    tier,
    plan_label: tier === "free" ? "Free" : "Pro",
    billing_period: tier === "free" ? null : tier,
    limits,
    entitlements: {
      compressions_per_month: limits.compressionsPerMonth,
      max_output_height: limits.maxOutputHeight,
      resolution: limits.maxOutputHeight >= 2160 ? "4K" : `${limits.maxOutputHeight}p`,
      max_minutes_per_file: limits.maxMinutes,
      files_per_run: limits.filesPerRun,
      watermark: limits.watermark,
      exact_target_size: limits.exactTarget,
    },
    pro_until: proUntil,
    pro_until_iso: proUntil ? new Date(proUntil).toISOString() : null,
    waffo_plan: user.waffo_plan ?? null,
    subscription: plan === "pro",
    usage: { ...usage, remaining: usage.limit == null ? null : Math.max(0, usage.limit - usage.used) },
  });
}

async function logout(request, env) {
  const headers = new Headers();
  for (const c of clearCookies()) headers.append("set-cookie", c);
  if (wantsBrowser(request) && request.headers.get("x-requested-with") !== "fetch") {
    headers.set("location", new URL("/", request.url).toString());
    return new Response(null, { status: 303, headers });
  }
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

async function usageConsume(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const session = await readSession(request, env);
  if (!session) return json({ error: "auth_required" }, 401);
  let body = {};
  try { body = await request.json(); } catch { /* default 1 */ }
  const count = Math.max(1, Math.min(10, Number(body.count) || 1));
  const user = (await r2Json(env, userKey(session.email))) ?? { email: session.email, plan: "free" };
  const plan = planOf(user, env);
  const tier = tierOf(user, env);
  const limits = TIER_LIMITS[tier];
  // Server-side check of the declared job shape against the tier. The
  // encode itself runs in the browser, so these fields are what the
  // server can verify; the tool enforces the same limits before encoding.
  if (count > limits.filesPerRun) {
    return json({ error: "batch_limit_exceeded", plan, tier, limits }, 403);
  }
  const durationSec = Number(body.durationSec);
  if (Number.isFinite(durationSec) && durationSec > limits.maxMinutes * 60) {
    return json({ error: "duration_limit_exceeded", plan, tier, limits }, 403);
  }
  const outputHeight = Number(body.outputHeight);
  if (Number.isFinite(outputHeight) && outputHeight > limits.maxOutputHeight) {
    return json({ error: "resolution_limit_exceeded", plan, tier, limits }, 403);
  }
  if (body.exactTarget === true && !limits.exactTarget) {
    return json({ error: "exact_target_pro_only", plan, tier, limits }, 403);
  }
  const usage = await usageOf(env, session.email, tier);
  if (limits.compressionsPerMonth != null && usage.used + count > limits.compressionsPerMonth) {
    return json({ error: tier === "free" ? "free_limit_reached" : "monthly_limit_reached", plan, tier, usage }, 402);
  }
  const next = { used: usage.used + count, updated_at: new Date().toISOString() };
  await r2Put(env, monthKey(session.email), next);
  return json({ ok: true, plan, tier, limits, usage: { used: next.used, limit: limits.compressionsPerMonth } });
}

async function googleCallback(request, env, url) {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = request.headers.get("cookie") ?? "";
  let expected = null, returnTo = "/";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "vc_oauth_state") {
      try { const d = JSON.parse(new TextDecoder().decode(unb64url(decodeURIComponent(v.join("="))))); expected = d.state; returnTo = d.returnTo || "/"; } catch { /* invalid */ }
    }
  }
  if (!code || !state || state !== expected) return json({ error: "oauth_state_invalid" }, 400);
  if (!googleConnected(env)) return json({ error: "google_auth_not_configured" }, 400);
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return json({ error: "google_token_exchange_failed" }, 502);
  const tokens = await tokenRes.json();
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) return json({ error: "google_userinfo_failed" }, 502);
  const info = await infoRes.json();
  if (!info.email || info.email_verified === false) return json({ error: "google_email_unverified" }, 403);
  const existing = await r2Json(env, userKey(info.email));
  const user = {
    ...(existing ?? {}),
    email: info.email.toLowerCase(),
    name: info.name ?? null,
    picture: info.picture ?? null,
    plan: existing?.plan ?? "free",
    pro_until: existing?.pro_until ?? null,
    created_at: existing?.created_at ?? new Date().toISOString(),
    last_login_at: new Date().toISOString(),
  };
  await r2Put(env, userKey(user.email), user);
  const headers = new Headers({ location: new URL(returnTo.startsWith("/") ? returnTo : "/", url.origin).toString() });
  for (const c of sessionCookies(await makeSession(env, user.email))) headers.append("set-cookie", c);
  headers.append("set-cookie", "vc_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  return new Response(null, { status: 302, headers });
}


// --- Waffo subscription checkout -------------------------------------------
// Sealed until owner runs /api/waffo/admin-setup (creates Pro monthly/yearly
// subscription products + webhook in the Waffo store, setup record in R2).
// Dual mode via WAFFO_ENVIRONMENT=test|prod (default test — Alexander:
// test-mode verification before production, 2026-12-13):
//   test: WAFFO_TEST_PRIVATE_KEY (secret) + WAFFO_TEST_STORE_ID (var),
//         setup record R2 waffo/setup-test.json, test webhook (testMode:true).
//         Test checkout/webhook credit ONLY the owner email, marked source=test.
//   prod: WAFFO_PRIVATE_KEY (secret) + WAFFO_STORE_ID (var),
//         setup record R2 waffo/setup-live.json, live webhook.
// WAFFO_MERCHANT_ID is account-wide. Store ID may also come from
// ?storeId=STO_... on the first admin-setup run of that mode.
const WAFFO_OWNER = "yufe99@gmail.com";
function waffoMode(env) {
  const test = String(env.WAFFO_ENVIRONMENT || "test").trim().toLowerCase() !== "prod";
  return {
    test,
    environment: test ? "test" : "prod",
    privateKey: test ? env.WAFFO_TEST_PRIVATE_KEY : env.WAFFO_PRIVATE_KEY,
    privateKeyName: test ? "WAFFO_TEST_PRIVATE_KEY" : "WAFFO_PRIVATE_KEY",
    storeId: test ? env.WAFFO_TEST_STORE_ID : env.WAFFO_STORE_ID,
    storeIdName: test ? "WAFFO_TEST_STORE_ID" : "WAFFO_STORE_ID",
    setupKey: test ? "waffo/setup-test.json" : "waffo/setup-live.json",
  };
}
);
const isAnnualAmount = (text) => ANNUAL_AMOUNT.test(String(text ?? "").trim());

// --- One checkout contract -------------------------------------------------
// Every purchase button sends the same pair: one paid offer (Pro) and one
// billing period. The Waffo product map is keyed by the period
// (WAFFO_PRODUCTS.monthly / .yearly), so the pair resolves to exactly one
// product. Older links sent plan=monthly, plan=annual or offer=monthly; those
// are normalized here instead of becoming an unknown product key.
const CHECKOUT_OFFER = "pro";
const CHECKOUT_PERIODS = ["monthly", "yearly"];
const CHECKOUT_PERIOD_ALIASES = new Map([
  ["monthly", "monthly"], ["month", "monthly"], ["mo", "monthly"], ["m", "monthly"],
  ["pro-monthly", "monthly"], ["plan-monthly", "monthly"],
  ["yearly", "yearly"], ["year", "yearly"], ["annual", "yearly"], ["annually", "yearly"],
  ["y", "yearly"], ["yr", "yearly"], ["pro-yearly", "yearly"], ["pro-annual", "yearly"],
]);
const CHECKOUT_OFFER_ALIASES = new Map([
  ["pro", "pro"], ["pro-plan", "pro"], ["pro-monthly", "pro"], ["pro-yearly", "pro"],
  ["pro-annual", "pro"], ["paid", "pro"], ["premium", "pro"],
]);

function checkoutPeriodOf(value) {
  const key = String(value ?? "").trim().toLowerCase();
  if (!key) return "";
  return CHECKOUT_PERIOD_ALIASES.get(key) ?? null;
}

function checkoutOfferOf(value) {
  const key = String(value ?? "").trim().toLowerCase();
  if (!key) return "";
  return CHECKOUT_OFFER_ALIASES.get(key) ?? null;
}

function checkoutParam(source, name) {
  if (source && typeof source.get === "function") return source.get(name);
  return source && typeof source === "object" ? source[name] : undefined;
}

function checkoutParamFirst(source, names) {
  for (const name of names) {
    const value = checkoutParam(source, name);
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return "";
}

/** The canonical pair, or a 400-shaped error for an offer or period this site does not sell. */
function resolveCheckoutSelection(source) {
  const offerField = String(checkoutParamFirst(source, ["offer", "product", "tier"]) ?? "").trim().toLowerCase();
  const planField = String(checkoutParamFirst(source, ["plan"]) ?? "").trim().toLowerCase();
  const periodField = String(checkoutParamFirst(source, ["period", "billing", "interval", "cycle"]) ?? "").trim().toLowerCase();
  let offerText = offerField || planField;
  let periodText = periodField;
  if (!periodText && planField && checkoutPeriodOf(planField) && offerText === CHECKOUT_OFFER) periodText = planField;
  let offer = checkoutOfferOf(offerText);
  let period = checkoutPeriodOf(periodText);
  if (periodText && period === null) {
    return { ok: false, code: "unknown_period", error: "unknown_period", detail: periodText, status: 400 };
  }
  const offerAsPeriod = checkoutPeriodOf(offerText);
  if (offerText && offerAsPeriod) {
    if (period && period !== offerAsPeriod) {
      return { ok: false, code: "conflicting_period", error: "conflicting_period", detail: `${offerText}/${periodText}`, status: 400 };
    }
    period = offerAsPeriod;
    offer = CHECKOUT_OFFER;
  } else if (offerText && offer === null) {
    return { ok: false, code: "unknown_offer", error: "unknown_offer", detail: offerText, status: 400 };
  } else if (!offerText) {
    offer = CHECKOUT_OFFER;
  }
  if (!period) period = "monthly";
  if (offer !== CHECKOUT_OFFER) {
    return { ok: false, code: "unknown_offer", error: "unknown_offer", detail: offerText || String(offer), status: 400 };
  }
  return { ok: true, offer: CHECKOUT_OFFER, period, legacy: offerText !== CHECKOUT_OFFER || periodText !== period };
}

function checkoutPath(selection) {
  return `/api/pay/checkout?offer=${encodeURIComponent(selection.offer)}&period=${encodeURIComponent(selection.period)}`;
}

function checkoutErrorResponse(selection) {
  return json({
    error: selection.error,
    code: selection.code,
    detail: selection.detail,
    allowed: { offers: [CHECKOUT_OFFER], periods: CHECKOUT_PERIODS },
  }, selection.status ?? 400);
}

// Waffo's currentPeriodEnd is not trustworthy as an entitlement expiry (a
// monthly TEST subscription reported +13 months, 2026-12-13), so cap it:
// monthly at most base+31d, yearly at most base+366d. Renewals extend from
// max(now, old expiry) under the same cap. A test-granted expiry never seeds
// a production credit (and vice versa the caller guards prod records).
function cappedProUntil(planKey, periodEnd, user, creditEnv, extend) {
  const now = Date.now();
  const testGranted = user?.pro_source === "test" || user?.pro_environment === "test";
  const existing = testGranted && creditEnv === "prod" ? 0 : (user?.pro_until || 0);
  const base = extend ? Math.max(now, existing) : now;
  const cap = base + WAFFO_PRODUCTS[planKey].days * 24 * 3600 * 1000;
  const candidate = Number.isFinite(periodEnd) && periodEnd > now ? periodEnd : cap;
  return Math.min(Math.max(candidate, Math.min(existing, cap)), cap);
}
const WAFFO_WEBHOOK_EVENTS = ["order.completed","subscription.activated","subscription.payment_succeeded","subscription.renewed","subscription.recovered","subscription.plan_changed","subscription.canceling","subscription.canceled","subscription.past_due","refund.succeeded"];
const waffoConfigured = (env) => Boolean(env.WAFFO_MERCHANT_ID && String(waffoMode(env).privateKey || "").trim());
async function readWaffoSetup(env) { try { return await r2Json(env, waffoMode(env).setupKey); } catch { return null; } }
async function waffoReady(env) {
  if (!waffoConfigured(env)) return null;
  const setup = await readWaffoSetup(env);
  return setup?.ready && setup.products?.monthly && setup.products?.yearly ? setup : null;
}
function waffoKeyBytes(raw) {
  const s = String(raw || "").replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(s); return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function waffoPost(env, path, bodyObj) {
  const bodyStr = JSON.stringify(bodyObj);
  const ts = Math.floor(Date.now() / 1000).toString();
  const hash = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bodyStr))).replace(/-/g, "+").replace(/_/g, "/");
  const hashB64 = hash + "=".repeat((4 - (hash.length % 4)) % 4);
  const key = await crypto.subtle.importKey("pkcs8", waffoKeyBytes(waffoMode(env).privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`POST\n${path}\n${ts}\n${hashB64}`));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  const res = await fetch(`https://api.waffo.ai${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Merchant-Id": env.WAFFO_MERCHANT_ID, "X-Timestamp": ts, "X-Signature": sigB64 },
    body: bodyStr, signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const unwrap = (e) => (e && typeof e === "object" ? (e.data && typeof e.data === "object" ? e.data : e) : null);

async function waffoAdminSetup(request, env, url) {
  const session = await readSession(request, env);
  if (!session) return json({ error: "not_signed_in" }, 401);
  if (session.email.toLowerCase() !== WAFFO_OWNER) return json({ error: "forbidden" }, 403);
  const mode = waffoMode(env);
  if (!waffoConfigured(env)) return json({ ok: false, error: "waffo_not_configured", environment: mode.environment, hint: `Set ${mode.privateKeyName} secret (${mode.environment} key) on the Worker first.` }, 503);
  const existing = (await readWaffoSetup(env)) || {};
  const storeId = url.searchParams.get("storeId") || mode.storeId || existing.store_id || null;
  if (!storeId) return json({ ok: false, error: "store_id_required", environment: mode.environment, hint: `Set ${mode.storeIdName} var, or visit /api/waffo/admin-setup?storeId=STO_xxx signed in as owner.` }, 503);
  const products = { ...(existing.products || {}) };
  const createdNow = [];
  for (const [planKey, plan] of Object.entries(WAFFO_PRODUCTS)) {
    if (products[planKey]) continue;
    const created = await waffoPost(env, "/v1/actions/subscription-product/create-product", {
      storeId, name: mode.test ? `${plan.name} (test)` : plan.name, billingPeriod: plan.billingPeriod,
      prices: { USD: { amount: plan.amount, taxCategory: "saas" } },
      successUrl: "https://videocompressor.cc/pricing/?waffo_success=1",
    });
    const d = unwrap(created.data); const product = (d && (d.product || d)) || {};
    if (created.status >= 300 || !product.id) return json({ ok: false, step: `create_${planKey}`, http_status: created.status, response: created.data }, 502);
    const pub = await waffoPost(env, "/v1/actions/subscription-product/publish-product", { id: product.id });
    if (pub.status >= 300) products[planKey + "_publish_warning"] = pub.status;
    products[planKey] = product.id; createdNow.push(planKey);
  }
  let webhookRegistered = Boolean(existing.webhook_registered && existing.store_id === storeId && existing.webhook_events_v === 2);
  if (!webhookRegistered) {
    const hook = await waffoPost(env, "/v1/actions/store/add-webhook", {
      storeId, channel: "http", url: "https://videocompressor.cc/api/waffo/webhook",
      events: WAFFO_WEBHOOK_EVENTS, testMode: mode.test,
    });
    if (hook.status >= 300) return json({ ok: false, step: "add_webhook", http_status: hook.status, response: hook.data }, 502);
    webhookRegistered = true;
  }
  const setup = { store_id: storeId, products, ready: Boolean(products.monthly && products.yearly),
    webhook_url: "https://videocompressor.cc/api/waffo/webhook", webhook_registered: webhookRegistered, webhook_events_v: 2, webhook_events: WAFFO_WEBHOOK_EVENTS,
    environment: mode.environment, test_mode: mode.test, at: new Date().toISOString() };
  await r2Put(env, mode.setupKey, setup);
  return json({ ok: true, environment: mode.environment, test_mode: mode.test, created_now: createdNow, setup });
}

async function createWaffoCheckout(request, env, selection) {
  const session = await readSession(request, env);
  if (!session) {
    return { ok: false, status: 401, body: { error: "auth_required", sign_in: `/api/auth/google/start?returnTo=${encodeURIComponent(checkoutPath(selection))}` } };
  }
  const { offer, period } = selection;
  const product = WAFFO_PRODUCTS[period];
  if (!product) {
    return { ok: false, status: 400, body: { error: "unknown_period", code: "unknown_period", detail: period, allowed: CHECKOUT_PERIODS } };
  }
  const mode = waffoMode(env);
  if (mode.test && session.email.toLowerCase() !== WAFFO_OWNER) {
    return { ok: false, status: 403, body: { error: "test_mode_owner_only", environment: "test" } };
  }
  const setup = await waffoReady(env);
  if (!setup) return { ok: false, status: 503, body: { error: "store_not_ready", environment: mode.environment } };
  const orderId = `ord_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
  const order = { id: orderId, email: session.email.toLowerCase(), offer, plan: period,
    amount: product.amount, status: "pending", created_at: new Date().toISOString(),
    environment: mode.environment, test_mode: mode.test, source: mode.test ? "test" : "waffo" };
  const opened = await writeOrderRecord(env, order);
  if (!opened.ok) return { ok: false, status: opened.status ?? 503, body: { error: opened.error } };
  const sess = await waffoPost(env, "/v1/actions/checkout/create-session", {
    productId: setup.products[period], currency: product.currency || "USD", buyerEmail: order.email,
    orderMerchantExternalId: orderId, metadata: { offer, period, plan: period, email: order.email, environment: mode.environment },
  });
  const d = unwrap(sess.data);
  const checkoutUrl = d && (d.checkoutUrl || (d.session && d.session.checkoutUrl));
  if (sess.status >= 300 || !checkoutUrl) {
    return { ok: false, status: 502, body: { error: "checkout_failed", http_status: sess.status, response: sess.data } };
  }
  order.waffo_session_id = d.sessionId || null;
  const updated = await writeOrderRecord(env, order);
  if (!updated.ok) console.error(`waffo-order-update-failed:${updated.error}`);
  return { ok: true, status: 200, body: { checkout_url: checkoutUrl, order_id: orderId, offer, period, plan: period, amount: product.amount, currency: product.currency, environment: mode.environment, test_mode: mode.test } };
}

async function waffoCheckout(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body = {}; try { body = await request.json(); } catch { /* default */ }
  const selection = resolveCheckoutSelection(body);
  if (!selection.ok) return checkoutErrorResponse(selection);
  const result = await createWaffoCheckout(request, env, selection);
  return json(result.body, result.status);
}

/** GET /api/pay/checkout: a purchase button's navigation. Signed in, it opens
 * the Waffo session and redirects there; signed out, it sends the browser to
 * Google sign-in and comes back to this same canonical URL. */
async function payCheckoutEntry(request, env, url) {
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
  const selection = resolveCheckoutSelection(url.searchParams);
  if (!selection.ok) return checkoutErrorResponse(selection);
  const result = await createWaffoCheckout(request, env, selection);
  if (!result.ok) {
    if (result.status === 401 && result.body.sign_in && wantsBrowser(request)) {
      return Response.redirect(new URL(result.body.sign_in, request.url).toString(), 302);
    }
    if (wantsBrowser(request)) {
      const target = new URL("/pricing/", request.url);
      target.searchParams.set("checkout_error", result.body.error || "checkout_failed");
      return Response.redirect(target.toString(), 303);
    }
    return json(result.body, result.status);
  }
  if (wantsBrowser(request)) return Response.redirect(result.body.checkout_url, 303);
  return json(result.body, 200);
}

// Waffo platform public keys (from official SDK; test then production).
const WAFFO_WEBHOOK_KEYS = [
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZGb1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgnF49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wpOTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4xwIDAQAB",
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz+xApdTIb4ua+DgZKQ54iBsD82ybyhGCLRETONW4Jgbb3A8DUM1LqBk6r/CmTOCHqLalTQHNigvP3R5zkDNXiRJz6gA4MJ/+8K0+mnEE2RISQzN+Qu65TNd6svb+INm/kMaftY4uIXr6y6kchtTJdwnQhcKdAL2v7h7IFnkVelQsKxDdb2PqX8xX/qwd01iXvMcpCCaXovUwZsxH2QN5ZKBTseJivbhUeyJCco4fdUyxOMHe2ybCVhyvim2uxAl1nkvL5L8RCWMCAV55LLo09OhmLahz/DYNu13YLVP6dvIT09ZFBYU6Owj1NxdinTynlJCFS9VYwBgmftosSE1UdwIDAQAB",
];
async function verifyWaffoWebhook(raw, header) {
  // Returns "test"/"prod" by which platform key verifies, or null.
  if (!header) return null;
  let t = "", v1 = "";
  for (const pair of header.split(",")) { const i = pair.indexOf("="); if (i < 0) continue;
    const k = pair.slice(0, i).trim(), v = pair.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") v1 = v; }
  if (!t || !v1) return null;
  const ts = Number(t);
  if (!Number.isNaN(ts) && Math.abs(Date.now() - ts) > 5 * 60 * 1000) return null;
  let sig; try { sig = waffoKeyBytes(v1); } catch { return null; }
  for (let i = 0; i < WAFFO_WEBHOOK_KEYS.length; i++) {
    try {
      const key = await crypto.subtle.importKey("spki", waffoKeyBytes(WAFFO_WEBHOOK_KEYS[i]), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(`${t}.${raw}`))) return i === 0 ? "test" : "prod";
    } catch { /* next key */ }
  }
  return null;
}

async function waffoWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const raw = await request.text();
  const hookEnv = await verifyWaffoWebhook(raw, request.headers.get("X-Waffo-Signature"));
  if (!hookEnv) return new Response("invalid signature", { status: 401 });
  let evt; try { evt = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const type = evt.eventType || request.headers.get("X-Waffo-Event") || evt.type || "";
  const done = (result, extra = {}) => json({ received: true, result, ...extra });
  if (!["order.completed","subscription.activated","subscription.payment_succeeded","subscription.renewed","subscription.recovered","subscription.plan_changed"].includes(type)) return done("ignored_type", { ignored: type });
  const d = (evt.data && typeof evt.data === "object") ? evt.data : {};
  const externalId = d.orderMerchantExternalId || d.merchantExternalId || (d.order && d.order.merchantExternalId) || evt.orderMerchantExternalId || null;
  const eventId = evt.id || d.orderId || externalId;
  if (eventId) {
    const dedupKey = `waffo/dedup/${hookEnv}-${encodeURIComponent(eventId)}.json`;
    if (await r2Json(env, dedupKey).catch(() => null)) return done("duplicate");
    await r2Put(env, dedupKey, { at: new Date().toISOString(), type });
  }
  let order = null;
  if (externalId) {
    const found = await readOrderRecord(env, externalId);
    order = found.ok ? found.order : null;
  }
  if (order?.status === "credited" && !["subscription.renewed","subscription.recovered"].includes(type)) return done("already_credited");
  const meta = d.orderMetadata || d.metadata || {};
  const email = (order?.email || d.buyerEmail || meta.email || "").toLowerCase();
  const amountText = String(d.amount ?? d.chargedAmount ?? "");
  const planKey = order?.plan || meta.plan || (isAnnualAmount(amountText) ? "yearly" : "monthly");
  if (!email || !WAFFO_PRODUCTS[planKey]) return done("no_buyer_or_plan", { warning: "no_buyer_or_plan" });
  // Test-mode payments credit only the owner, so a test checkout can never
  // hand a real visitor a free Pro. Marked source=test for easy cleanup.
  if (hookEnv === "test" && email !== WAFFO_OWNER) return done("ignored_test_non_owner", { environment: "test" });
  const user = (await r2Json(env, userKey(email))) ?? { email, plan: "free", created_at: new Date().toISOString() };
  if (hookEnv === "test" && user.pro_environment === "prod" && user.plan === "pro") return done("ignored_test_over_prod", { environment: "test" });
  const periodEnd = Date.parse(d.currentPeriodEnd || d.current_period_end || (d.subscription && d.subscription.currentPeriodEnd) || "");
  user.plan = "pro";
  user.pro_until = cappedProUntil(planKey, periodEnd, user, hookEnv, ["subscription.renewed","subscription.recovered"].includes(type));
  user.waffo_plan = planKey;
  user.billing_period = planKey;
  user.pro_source = hookEnv === "test" ? "test" : "waffo";
  user.pro_environment = hookEnv;
  user.updated_at = new Date().toISOString();
  await r2Put(env, userKey(email), user);
  if (order) { order.status = "credited"; order.credited_at = new Date().toISOString();
    const stored = await writeOrderRecord(env, order);
    if (!stored.ok) console.error(`waffo-order-credit-failed:${stored.error}`); }
  return done("credited", { plan: planKey, pro_until: user.pro_until, environment: hookEnv, source: user.pro_source });
}


async function waffoReconcile(request, env) {
  const session = await readSession(request, env);
  if (!session) return json({ error: "auth_required" }, 401);
  const email = session.email.toLowerCase();
  const mode = waffoMode(env);
  if (mode.test && email !== WAFFO_OWNER) return json({ error: "test_mode_owner_only" }, 403);
  const setup = await waffoReady(env);
  if (!setup) return json({ ok: false, error: "store_not_ready", environment: mode.environment }, 503);
  const query = `query ($storeId: String!) { subscriptionOrders(storeId: $storeId) { id buyerEmail status billingPeriod currentPeriodStart currentPeriodEnd testMode createdAt subscriptionProduct { id name } } }`;
  const res = await waffoPost(env, "/v1/graphql", { query, variables: { storeId: setup.store_id } });
  const orders = res.data?.data?.subscriptionOrders || res.data?.subscriptionOrders || [];
  if (res.status >= 300 || !Array.isArray(orders)) return json({ ok: false, error: "waffo_query_failed", http_status: res.status, response: res.data }, 502);
  const productIds = new Set([setup.products.monthly, setup.products.yearly]);
  const mine = orders.filter((o) => String(o.buyerEmail || "").toLowerCase() === email && productIds.has(o.subscriptionProduct?.id) && Boolean(o.testMode) === mode.test);
  const paid = mine.filter((o) => !["canceled","cancelled","pending","incomplete","failed","expired"].includes(String(o.status || "").toLowerCase()));
  if (!paid.length) return json({ ok: true, upgraded: false, found: mine.length, environment: mode.environment });
  paid.sort((a, b) => Date.parse(b.currentPeriodEnd || b.createdAt || 0) - Date.parse(a.currentPeriodEnd || a.createdAt || 0));
  const best = paid[0];
  const planKey = best.subscriptionProduct?.id === setup.products.yearly || String(best.billingPeriod).toLowerCase().includes("year") ? "yearly" : "monthly";
  const user = (await r2Json(env, userKey(email))) ?? { email, plan: "free", created_at: new Date().toISOString() };
  if (mode.test && user.pro_environment === "prod" && user.plan === "pro") return json({ ok: true, upgraded: false, reason: "prod_record_kept", environment: mode.environment });
  const periodEnd = Date.parse(best.currentPeriodEnd || "");
  user.plan = "pro";
  user.pro_until = cappedProUntil(planKey, periodEnd, user, mode.environment, false);
  user.waffo_plan = planKey; user.billing_period = planKey; user.waffo_subscription_id = best.id;
  user.pro_source = mode.test ? "test" : "waffo"; user.pro_environment = mode.environment;
  user.updated_at = new Date().toISOString();
  await r2Put(env, userKey(email), user);
  return json({ ok: true, upgraded: true, plan: "pro", tier: planKey, billing_period: planKey, waffo_plan: planKey, pro_until: user.pro_until, environment: mode.environment, status: best.status });
}

// --- Order records (R2, no database) ---------------------------------------
// One JSON object per order in the R2 bucket bound as CONTACT_BUCKET, under
// orders/: the Waffo checkout below opens an order there and the verified
// webhook reads it back, and the Worker's own paid routes (worker.mjs) use the
// same helpers, so one order is readable across the whole checkout flow with no
// database bound. An order written before the store moved still answers from
// the older waffo/orders/ prefix, so nothing already recorded is lost.
export const ORDER_PREFIX = "orders/";
const ORDER_LEGACY_PREFIX = "waffo/orders/";
const ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

const orderKey = (id) => `${ORDER_PREFIX}${id}.json`;

/** Write one order (pending, then credited) as orders/<id>.json. */
export async function writeOrderRecord(env, order) {
  const id = typeof order?.id === "string" ? order.id.trim() : "";
  if (!ORDER_ID.test(id)) return { ok: false, code: "invalid_order_id", error: "invalid_order_id", status: 400 };
  if (!env?.CONTACT_BUCKET) return { ok: false, code: "orders_storage_unbound", error: "orders_storage_unbound", status: 503 };
  try {
    await env.CONTACT_BUCKET.put(orderKey(id), JSON.stringify(order), { httpMetadata: { contentType: "application/json" } });
  } catch (error) {
    console.error(`order-record-write-failed:${error?.name ?? "Error"}`);
    return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
  }
  return { ok: true, id, stored: "r2" };
}

/** The order as it was last written, or { ok: true, order: null } when there is none. */
export async function readOrderRecord(env, id) {
  const key = typeof id === "string" ? id.trim() : "";
  if (!ORDER_ID.test(key)) return { ok: false, code: "invalid_order_id", error: "invalid_order_id", status: 400 };
  if (!env?.CONTACT_BUCKET) return { ok: false, code: "orders_storage_unbound", error: "orders_storage_unbound", status: 503 };
  for (const objectKey of [orderKey(key), `${ORDER_LEGACY_PREFIX}${key}.json`]) {
    try {
      const object = await env.CONTACT_BUCKET.get(objectKey);
      if (!object) continue;
      const order = JSON.parse(await object.text());
      if (order && typeof order === "object") return { ok: true, order, stored: objectKey === orderKey(key) ? "r2" : "legacy" };
    } catch (error) {
      console.error(`order-record-read-failed:${error?.name ?? "Error"}`);
      return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
    }
  }
  return { ok: true, order: null };
}

// --- Payments -------------------------------------------------------------
async function payStatus(env) {
  const mode = waffoMode(env);
  const setup = await waffoReady(env);
  return json({
    keysBound: waffoConfigured(env),
    ready: Boolean(setup),
    environment: mode.environment,
    test_mode: mode.test,
    mode: setup ? (mode.test ? "test" : "live") : "setup",
    provider: "waffo",
    project: env.SHIPSITE_PROJECT_ID ?? null,
    products: setup ? Object.keys(WAFFO_PRODUCTS) : [],
    limits: TIER_LIMITS,
  });
}

async function payPlan() {
  return json({ plans: PLANS, entryOffer: ENTRY_OFFER });
}

// --- Events (owner-accounts.md "Events") ------------------------------------
// The site's event contract: the plan's page events are stored as one JSON
// object per event in the R2 bucket bound as EVENTS_BUCKET, and in
// shipsite_events (migrations/0002_shipsite_events.sql) when a Worker also
// binds D1. No environment needs D1: this account's database quota is full, so
// the bucket is the store a deployment relies on. A browser's page_view,
// task_start, task_complete, task_error, export, tool_job, paywall_shown,
// cta_click and checkout_start are written by the page; purchase is written
// only by the Worker's own payment code. Every event is normalized before it
// is written, and an unknown name or a malformed field is refused with a code
// the caller can diagnose.
export const EVENT_NAMES = Object.freeze([
  "page_view",
  "task_start",
  "task_complete",
  "task_error",
  "export",
  "tool_job",
  "paywall_shown",
  "cta_click",
  "checkout_start",
  "purchase",
]);

const EVENT_NAME_SET = new Set(EVENT_NAMES);
const EVENT_PATH_LIMIT = 512;
const EVENT_SESSION = /^[0-9a-f]{16}$/;
const EVENT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const EVENT_PROP_KEY = /^[a-z][a-z0-9_]{0,39}$/i;
// A prop key a visitor's own data would travel under (an address, a query, a
// session, an agent, a checkout reference): dropped, never stored.
const EVENT_UNSAFE_KEY = /(?:^|_)(?:url|uri|href|link|query|search|qs|fragment|hash|email|e_mail|mail|phone|address|ip|ua|user_?agent|cookie|token|password|secret|session|sid|uid|user|visitor|fingerprint|attempt|ref)(?:$|_)/i;
const EVENT_PROPS_LIMIT = 1024;
const EVENT_PROP_COUNT = 20;
// Names only the Worker's own code writes (a provider checkout, a verified
// payment, a paid task's transitions): a browser can send anything.
const SERVER_ONLY_EVENTS = new Set(["purchase", "refund", "paid_task", "checkout_started", "checkout_completed", "checkout_expired", "payment_failed"]);
// The event store without D1: exactly one JSON object per accepted event at
// events/<id>.json. Its custom metadata carries the event's name and time, so
// a window query filters while listing and reads only the events it answers
// with; no second object is written beside an event.
const EVENT_ID_RE = /^evt_[0-9a-f]{16}$/;
const EVENT_NAME_SHAPE = /^[a-z][a-z0-9_]{1,39}$/;
const EVENT_RECORD_PREFIX = "events/";
const EVENT_LIST_PAGE = 1000;
const EVENT_LIST_SCAN_LIMIT = 5000;
const EVENT_WINDOW_DAYS = 90;
// One event body is small: a name, a path, a visit and a few short props. A
// larger body is refused before it is parsed.
const EVENT_BODY_LIMIT = 8 * 1024;
// The page reports JSON (sendBeacon's Blob) or a plain string (sendBeacon's
// string body); any other declared type is refused.
const EVENT_MEDIA_TYPE = /^(?:application\/(?:[a-z0-9.+-]+\+)?json|text\/plain)$/;
// The entrance's campaign labels and the placement code: short slugs only,
// never an address, a query string or a fragment.
const EVENT_CAMPAIGN_KEYS = new Set(["utm_source", "utm_medium", "utm_campaign", "utm_content"]);
const EVENT_CAMPAIGN_VALUE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// A request from an automated browser is a probe: its row never counts as
// organic traffic.
const EVENT_AUTOMATION_UA = /(?:headlesschrome|playwright|puppeteer|selenium|webdriver|phantomjs|lighthouse)/i;

export function isEventName(name) {
  return typeof name === "string" && EVENT_NAME_SET.has(name);
}

/** One row's id: "evt_" and 16 lowercase hex characters. */
function eventId() {
  return "evt_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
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

function eventTs(value, now) {
  if (value === undefined || value === null || value === "") return new Date(now).toISOString();
  if (typeof value !== "string" || !EVENT_ISO.test(value)) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function eventSession(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const text = value.trim();
  return EVENT_SESSION.test(text) ? text : null;
}

/** A prop value that would carry an address, a query string or an identifier. */
function unsafePropValue(value) {
  if (value.length > 120) return true;
  if (/^(?:[a-z][a-z0-9+.-]*:|mailto:|tel:|data:|javascript:)/i.test(value)) return true;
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
      // A campaign label is a short slug, never an address or a query string.
      if (EVENT_CAMPAIGN_KEYS.has(key) && !EVENT_CAMPAIGN_VALUE.test(text)) continue;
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

/** One event body as the contract defines it: the seven names only, a path, a time, a visit and safe props. */
export function normalizeSiteEvent(input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, code: "invalid_event", error: "invalid_event" };
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!isEventName(name)) {
    return { ok: false, code: "unknown_event", error: `unknown_event:${name || "missing"}` };
  }
  const path = eventPath(input.path);
  if (!path) return { ok: false, code: "invalid_path", error: "invalid_path" };
  const ts = eventTs(input.ts ?? input.at, now);
  if (!ts) return { ok: false, code: "invalid_ts", error: "invalid_ts" };
  const session = eventSession(input.session ?? input.sid);
  if (session === null) return { ok: false, code: "invalid_session", error: "invalid_session" };
  return { ok: true, event: { name, ts, path, session, props: eventProps(input.props) } };
}

export const validateSiteEvent = normalizeSiteEvent;

/** The one record shape an event has in the bucket (the D1 table's columns). */
function eventRecord(env, id, event, props, occurredAt) {
  return {
    id,
    name: event.name,
    path: event.path,
    props,
    occurred_at: occurredAt,
    sid: event.session || "",
    environment: env.SHIPSITE_ENVIRONMENT ?? "unknown",
  };
}


/**
 * Write one normalized event, and only one object per event. With a D1 binding
 * the row goes to shipsite_events; with no D1 (this account) the event is one
 * JSON object in the bucket bound as EVENTS_BUCKET at events/<id>.json, whose
 * custom metadata carries the name and the time for window reads. The caller
 * learns the answer only after the write resolved: a failed write is a
 * non-2xx, never an event reported as stored. Neither store reports
 * site_db_unbound: the bucket is a complete store, not a fallback.
 */
export async function writeSiteEvent(env, event, now = Date.now()) {
  const id = eventId();
  const occurredAt = new Date(now).toISOString();
  const props = JSON.stringify(event.props ?? {});
  if (env?.DB) {
    try {
      await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, event.name, event.path, props, occurredAt, event.session || "")
        .run();
    } catch (error) {
      console.error(`site-events-insert-failed:${error?.name ?? "Error"}`);
      return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
    }
    return { ok: true, id, stored: "d1" };
  }
  if (env?.EVENTS_BUCKET) {
    const record = JSON.stringify(eventRecord(env, id, event, props, occurredAt));
    try {
      // Exactly one object per accepted event. Its custom metadata carries the
      // name and the time, so a window is one listing that reads only the
      // events it answers with. The write is awaited, and a write that does
      // not resolve is a failure the caller sees: an event is never reported
      // as stored when the bucket does not hold it.
      await env.EVENTS_BUCKET.put(`${EVENT_RECORD_PREFIX}${id}.json`, record, {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { name: event.name, occurred_at: occurredAt, sid: event.session || "" },
      });
    } catch (error) {
      console.error(`site-events-bucket-failed:${error?.name ?? "Error"}`);
      return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
    }
    return { ok: true, id, stored: "r2" };
  }
  return { ok: false, code: "events_storage_unbound", error: "events_storage_unbound", status: 503 };
}

/** One stored row as the read path answers it: name, ts, path, session and safe props. */
function eventRow(row) {
  return {
    id: row.id,
    name: row.name,
    ts: row.occurred_at,
    path: row.path,
    session: row.sid ?? "",
    props: eventProps(row.props),
  };
}

/** A read's id, name, window and limit, validated once for both stores. */
function eventQuery(options) {
  const id = options.id === undefined || options.id === null ? "" : String(options.id).trim();
  if (id && !EVENT_ID_RE.test(id)) return { ok: false, code: "invalid_id", error: "invalid_id", status: 400 };
  const name = options.name === undefined || options.name === null ? "" : String(options.name).trim();
  if (name && !isEventName(name)) return { ok: false, code: "unknown_event", error: `unknown_event:${name}`, status: 422 };
  let since = "";
  let until = "";
  if (options.since !== undefined && options.since !== null && options.since !== "") {
    since = eventTs(options.since, Date.now());
    if (!since) return { ok: false, code: "invalid_ts", error: "invalid_ts", status: 400 };
  }
  if (options.until !== undefined && options.until !== null && options.until !== "") {
    until = eventTs(options.until, Date.now());
    if (!until) return { ok: false, code: "invalid_ts", error: "invalid_ts", status: 400 };
  }
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 50));
  return { ok: true, id, name, since, until, limit };
}

async function readD1SiteEvents(env, query) {
  const clauses = [];
  const binds = [];
  if (query.id) { clauses.push("id = ?"); binds.push(query.id); }
  if (query.name) { clauses.push("name = ?"); binds.push(query.name); }
  if (query.since) { clauses.push("occurred_at >= ?"); binds.push(query.since); }
  if (query.until) { clauses.push("occurred_at <= ?"); binds.push(query.until); }
  const sql = `SELECT id, name, path, props, occurred_at, sid FROM shipsite_events${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY occurred_at DESC LIMIT ?`;
  try {
    const rows = await env.DB.prepare(sql).bind(...binds, query.limit).all();
    return { ok: true, events: (rows.results ?? []).map(eventRow) };
  } catch (error) {
    console.error(`site-events-read-failed:${error?.name ?? "Error"}`);
    return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
  }
}

/** One bucket record as the read path answers it; null when it is missing or unreadable. */
async function readBucketEvent(env, id) {
  try {
    const object = await env.EVENTS_BUCKET.get(`${EVENT_RECORD_PREFIX}${id}.json`);
    if (!object) return null;
    const record = JSON.parse(await object.text());
    if (!record || typeof record !== "object") return null;
    return eventRow({
      id: typeof record.id === "string" && EVENT_ID_RE.test(record.id) ? record.id : id,
      name: typeof record.name === "string" ? record.name : "",
      path: typeof record.path === "string" ? record.path : "",
      props: record.props,
      occurred_at: typeof record.occurred_at === "string" ? record.occurred_at : "",
      sid: typeof record.sid === "string" ? record.sid : "",
    });
  } catch (error) {
    console.error(`site-events-bucket-read-failed:${error?.name ?? "Error"}`);
    return null;
  }
}

/** One stored object's key as its event id, or null for a key of another shape. */
function eventRecordId(key) {
  if (typeof key !== "string" || !key.startsWith(EVENT_RECORD_PREFIX) || !key.endsWith(".json")) return null;
  const id = key.slice(EVENT_RECORD_PREFIX.length, -".json".length);
  return EVENT_ID_RE.test(id) ? id : null;
}

/**
 * The events a window holds, newest first. Every event is one object under
 * events/, and its custom metadata carries the name and the time, so a name or
 * a time window is filtered while listing and only the events the answer holds
 * are read. An object an older writer stored without that metadata is read
 * once and filtered on its own fields. With no `since` the window is the last
 * 90 days; a bucket larger than the scan limit reports truncated: true.
 */
async function readBucketEventWindow(env, query) {
  const since = query.since || new Date(Date.now() - EVENT_WINDOW_DAYS * 24 * 3600 * 1000).toISOString();
  const listed = [];
  let cursor;
  let scanned = 0;
  let truncated = false;
  for (;;) {
    let page;
    try {
      page = await env.EVENTS_BUCKET.list({
        prefix: EVENT_RECORD_PREFIX,
        limit: EVENT_LIST_PAGE,
        include: ["customMetadata"],
        ...(cursor ? { cursor } : {}),
      });
    } catch (error) {
      console.error(`site-events-list-failed:${error?.name ?? "Error"}`);
      return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
    }
    for (const object of page.objects ?? []) {
      scanned += 1;
      const id = eventRecordId(object.key);
      if (!id) continue;
      listed.push({ id, meta: object.customMetadata && typeof object.customMetadata === "object" ? object.customMetadata : null });
    }
    if (!page.truncated || !page.cursor) break;
    if (scanned >= EVENT_LIST_SCAN_LIMIT) {
      truncated = true;
      break;
    }
    cursor = page.cursor;
  }
  const events = [];
  for (const entry of listed) {
    const occurredAt = typeof entry.meta?.occurred_at === "string" && EVENT_ISO.test(entry.meta.occurred_at) ? entry.meta.occurred_at : "";
    const name = typeof entry.meta?.name === "string" ? entry.meta.name : "";
    if (occurredAt) {
      if (occurredAt < since) continue;
      if (query.until && occurredAt > query.until) continue;
      if (query.name && name !== query.name) continue;
    }
    const event = await readBucketEvent(env, entry.id);
    if (!event) continue;
    if (query.name && event.name !== query.name) continue;
    if (event.ts < since) continue;
    if (query.until && event.ts > query.until) continue;
    events.push(event);
  }
  events.sort((a, b) => (a.ts === b.ts ? (a.id < b.id ? 1 : -1) : a.ts < b.ts ? 1 : -1));
  return { ok: true, events: events.slice(0, query.limit), ...(truncated ? { truncated: true } : {}) };
}

/**
 * Read the latest events by id, name and time window. Fields returned: name, ts
 * (occurred_at), path and session (sid), plus id and safe props. A D1 binding
 * reads shipsite_events; with no D1 the bucket bound as EVENTS_BUCKET answers
 * from the JSON objects writeSiteEvent stored. Neither reports site_db_unbound:
 * no environment needs a database.
 */
export async function readSiteEvents(env, options = {}) {
  const query = eventQuery(options);
  if (!query.ok) return query;
  if (env?.DB) return readD1SiteEvents(env, query);
  if (!env?.EVENTS_BUCKET) return { ok: false, code: "events_storage_unbound", error: "events_storage_unbound", status: 503 };
  if (query.id) {
    const event = await readBucketEvent(env, query.id);
    return { ok: true, events: event ? [event] : [] };
  }
  return readBucketEventWindow(env, query);
}

/** An answer that stored nothing: no body, and never cached. */
function noContent() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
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

async function siteEvents(request, env) {
  if (request.method === "GET" || request.method === "HEAD") {
    const url = new URL(request.url);
    const result = await readSiteEvents(env, {
      id: url.searchParams.get("id") ?? undefined,
      name: url.searchParams.get("name") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
      until: url.searchParams.get("until") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!result.ok) return json({ ok: false, code: result.code, error: result.error }, result.status ?? 503);
    return json({ ok: true, events: result.events, ...(result.truncated ? { truncated: true } : {}) });
  }
  if (request.method !== "POST") return json({ ok: false, code: "method_not_allowed", error: "method_not_allowed" }, 405);
  // DNT and GPC are the visitor's own answer, sent by the browser on every
  // request: the event is acknowledged and stored nowhere.
  if (request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") {
    return noContent();
  }
  if (rateLimited(`events:${clientIp(request)}`, 120, 60 * 1000)) {
    return json({ ok: false, code: "rate_limited", error: "rate_limited" }, 429);
  }
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType && !EVENT_MEDIA_TYPE.test(mediaType)) {
    return json({ ok: false, code: "unsupported_media_type", error: "unsupported_media_type" }, 415);
  }
  const text = await readEventBody(request);
  if (text === null) {
    return json({ ok: false, code: "payload_too_large", error: "payload_too_large" }, 413);
  }
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, code: "invalid_json", error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, code: "invalid_event", error: "invalid_event" }, 400);
  }
  // The page's own consent control answers in the body: an opt-out is
  // acknowledged and stored nowhere.
  if (body.consent === false || body.opt_out === true) {
    return noContent();
  }
  const normalized = normalizeSiteEvent(body);
  if (!normalized.ok) {
    const status = normalized.code === "unknown_event" ? 422 : 400;
    return json({ ok: false, code: normalized.code, error: normalized.error }, status);
  }
  if (SERVER_ONLY_EVENTS.has(normalized.event.name)) {
    return json({ ok: false, code: "server_only_event", error: "server_only_event" }, 400);
  }
  // A probe (a check's or a QA visit's header, or an automated browser) is
  // marked on the row itself, so Shipsite's copy of the record never counts it
  // as organic traffic.
  if (
    request.headers.get("x-shipsite-probe") === "1" ||
    request.headers.get("x-shipsite-qa-visit") === "1" ||
    EVENT_AUTOMATION_UA.test(request.headers.get("user-agent") ?? "")
  ) {
    normalized.event.props.probe = 1;
  }
  const written = await writeSiteEvent(env, normalized.event);
  if (!written.ok) {
    return json({
      ok: false,
      code: written.code,
      error: written.error,
      ...(written.stored ? { stored: written.stored } : {}),
      ...(written.id ? { id: written.id } : {}),
    }, written.status ?? 503);
  }
  return json({ ok: true, id: written.id, stored: written.stored });
}

// --- Router ----------------------------------------------------------------
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (path === "/api/_site/events") return siteEvents(request, env);
  if (path === "/api/_site/contact") return contact(request, env);
  if (path === "/api/auth/config") {
    return json({ sign_in_ready: googleConnected(env), google: googleConnected(env) ? { clientId: env.GOOGLE_CLIENT_ID } : null, limits: TIER_LIMITS });
  }
  if (path === "/api/auth/google/start" || path === "/api/auth/google") {
    if (!env.GOOGLE_CLIENT_ID) {
      if (wantsBrowser(request)) return Response.redirect(new URL("/?sign_in=google_auth_not_configured", request.url).toString(), 302);
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const state = crypto.randomUUID();
    const returnTo = url.searchParams.get("returnTo") || "/";
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    google.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    google.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
    google.searchParams.set("response_type", "code");
    google.searchParams.set("scope", "openid email profile");
    google.searchParams.set("state", state);
    const headers = new Headers({ location: google.toString() });
    headers.append("set-cookie", `vc_oauth_state=${encodeURIComponent(b64urlJson({ state, returnTo }))}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
    return new Response(null, { status: 302, headers });
  }
  if (path === "/api/auth/google/callback") return googleCallback(request, env, url);
  if (path === "/api/auth/me") {
    if (method !== "GET" && method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
    return authMe(request, env);
  }
  if (path === "/api/auth/logout") return logout(request, env);
  if (path === "/api/usage/consume") return usageConsume(request, env);
  if (path === "/api/pay/status") return payStatus(env);
  if (path === "/api/pay/plan") return payPlan();
  if (path === "/api/waffo/admin-setup") return waffoAdminSetup(request, env, url);
  if (path === "/api/waffo/checkout") return waffoCheckout(request, env);
  if (path === "/api/waffo/webhook") return waffoWebhook(request, env);
  if (path === "/api/pay/reconcile" || path === "/api/waffo/reconcile") return waffoReconcile(request, env);
  if (path === "/api/pay/checkout") {
    if (method === "POST") return waffoCheckout(request, env);
    return payCheckoutEntry(request, env, url);
  }
  if (path === "/api/pay/return" || path === "/api/pay/portal") return notConnectedResponse(request, "/pricing/");
  if (path === "/api/pay/webhook") return waffoWebhook(request, env);
  if (path === "/api/pay") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const session = await readSession(request, env);
    if (!session) return json({ error: "auth_required" }, 401);
    if (!paymentsConnected(env)) return json({ error: "payments_not_connected" }, 503);
    return json({ error: "payments_not_connected" }, 503);
  }
  return json({ error: "not_found" }, 404);
}
