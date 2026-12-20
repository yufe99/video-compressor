// The site's API surface (backend-contract.md). Every route answers honestly
// for the environment it runs in: with no payment provider and no Google
// credentials bound, paid and signed-in paths say so instead of pretending.
// The contact form is the one route that must always work, so it stores in D1.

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
    name: "Pro Monthly",
    priceMonthly: 4.99,
    priceYearly: null,
    billingPeriod: "monthly",
    limits: { compressionsPerMonth: 200, maxResolution: "4K", maxMinutes: 15, filesPerRun: 5, watermark: false, exactTarget: true },
    features: ["200 compressions a month", "Up to 5 videos in one run", "Sources up to 4K and 15 minutes", "Exact custom target size", "No watermark"],
  },
  {
    id: "pro-annual",
    name: "Pro Yearly",
    priceMonthly: 3.25,
    priceYearly: 39,
    billingPeriod: "yearly",
    limits: { compressionsPerMonth: null, maxResolution: "4K", maxMinutes: 30, filesPerRun: 10, watermark: false, exactTarget: true },
    features: ["Unlimited compressions", "Up to 10 videos in one run", "Sources up to 4K and 30 minutes", "Exact custom target size", "No watermark"],
  },
];

export const ENTRY_OFFER = {
  id: "pro",
  tierId: "pro",
  button: "Start Pro — $4.99/month",
  terms: "$4.99/month or $39/year. Cancel anytime.",
  href: "/api/pay/checkout?plan=pro",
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
// Tier limits (2026-12-13): free 5/mo, Pro monthly 200/mo, Pro yearly
// unlimited. null = unlimited.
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
    plan_label: tier === "yearly" ? "Pro Yearly" : tier === "monthly" ? "Pro Monthly" : "Free",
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
const WAFFO_PRODUCTS = {
  monthly: { name: "Video Compressor Pro — monthly", amount: "4.99", billingPeriod: "monthly", days: 31 },
  yearly: { name: "Video Compressor Pro — yearly", amount: "39.00", billingPeriod: "yearly", days: 366 },
};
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

async function waffoCheckout(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const session = await readSession(request, env);
  if (!session) return json({ error: "auth_required", sign_in: "/api/auth/google/start?returnTo=/pricing/" }, 401);
  let body = {}; try { body = await request.json(); } catch { /* default */ }
  const alias = { pro: "monthly", "pro-annual": "yearly", annual: "yearly" };
  const planKey = alias[body.plan] || body.plan || "monthly";
  if (!WAFFO_PRODUCTS[planKey]) return json({ error: "unknown_plan" }, 400);
  const mode = waffoMode(env);
  if (mode.test && session.email.toLowerCase() !== WAFFO_OWNER) {
    return json({ error: "test_mode_owner_only", environment: "test" }, 403);
  }
  const setup = await waffoReady(env);
  if (!setup) return json({ error: "store_not_ready", environment: mode.environment }, 503);
  const orderId = `ord_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
  const order = { id: orderId, email: session.email.toLowerCase(), plan: planKey,
    amount: WAFFO_PRODUCTS[planKey].amount, status: "pending", created_at: new Date().toISOString(),
    environment: mode.environment, test_mode: mode.test, source: mode.test ? "test" : "waffo" };
  await r2Put(env, `waffo/orders/${orderId}.json`, order);
  const sess = await waffoPost(env, "/v1/actions/checkout/create-session", {
    productId: setup.products[planKey], currency: "USD", buyerEmail: order.email,
    orderMerchantExternalId: orderId, metadata: { plan: planKey, email: order.email, environment: mode.environment },
  });
  const d = unwrap(sess.data);
  const checkoutUrl = d && (d.checkoutUrl || (d.session && d.session.checkoutUrl));
  if (sess.status >= 300 || !checkoutUrl) return json({ error: "checkout_failed", http_status: sess.status, response: sess.data }, 502);
  order.waffo_session_id = d.sessionId || null;
  await r2Put(env, `waffo/orders/${orderId}.json`, order);
  return json({ checkout_url: checkoutUrl, order_id: orderId, plan: planKey, environment: mode.environment, test_mode: mode.test });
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
  let order = externalId ? await r2Json(env, `waffo/orders/${externalId}.json`).catch(() => null) : null;
  if (order?.status === "credited" && !["subscription.renewed","subscription.recovered"].includes(type)) return done("already_credited");
  const meta = d.orderMetadata || d.metadata || {};
  const email = (order?.email || d.buyerEmail || meta.email || "").toLowerCase();
  const planKey = order?.plan || meta.plan || (String(d.amount || d.chargedAmount || "").startsWith("39") ? "yearly" : "monthly");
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
    await r2Put(env, `waffo/orders/${order.id}.json`, order); }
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
// The site's event contract: exactly these seven names are stored in
// shipsite_events (migrations/0002_shipsite_events.sql). A browser's page_view,
// task_start, task_complete, paywall_shown, cta_click and checkout_start are
// written by the page; purchase is written only by the Worker's own payment
// code. Every event is normalized before it is written, and an unknown name or
// a malformed field is refused with a code the caller can diagnose.
export const EVENT_NAMES = Object.freeze([
  "page_view",
  "task_start",
  "task_complete",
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

/**
 * Write one normalized event. With a D1 binding this is the only store: no
 * bucket fallback, and an insert failure is an error. Without D1 the route
 * falls back to EVENTS_BUCKET, but says so with the explicit site_db_unbound
 * code instead of reporting success.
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
    try {
      await env.EVENTS_BUCKET.put(`events/${id}.json`, JSON.stringify({
        id,
        name: event.name,
        path: event.path,
        props,
        occurred_at: occurredAt,
        sid: event.session || "",
        environment: env.SHIPSITE_ENVIRONMENT ?? "unknown",
      }), { httpMetadata: { contentType: "application/json" } });
    } catch (error) {
      console.error(`site-events-bucket-failed:${error?.name ?? "Error"}`);
      return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
    }
    return { ok: false, code: "site_db_unbound", error: "site_db_unbound", status: 202, stored: "bucket", id };
  }
  return { ok: false, code: "events_storage_unbound", error: "events_storage_unbound", status: 503 };
}

/**
 * Read the latest events by name and time window. Fields returned: name, ts
 * (occurred_at), path and session (sid), plus id and safe props. A missing D1
 * binding is the explicit site_db_unbound error, never an empty success.
 */
export async function readSiteEvents(env, options = {}) {
  if (!env?.DB) return { ok: false, code: "site_db_unbound", error: "site_db_unbound", status: 503 };
  const name = options.name === undefined || options.name === null ? "" : String(options.name).trim();
  if (name && !isEventName(name)) return { ok: false, code: "unknown_event", error: `unknown_event:${name}`, status: 422 };
  const clauses = [];
  const binds = [];
  if (name) {
    clauses.push("name = ?");
    binds.push(name);
  }
  const sinceValue = options.since;
  if (sinceValue !== undefined && sinceValue !== null && sinceValue !== "") {
    const since = eventTs(sinceValue, Date.now());
    if (!since) return { ok: false, code: "invalid_ts", error: "invalid_ts", status: 400 };
    clauses.push("occurred_at >= ?");
    binds.push(since);
  }
  const untilValue = options.until;
  if (untilValue !== undefined && untilValue !== null && untilValue !== "") {
    const until = eventTs(untilValue, Date.now());
    if (!until) return { ok: false, code: "invalid_ts", error: "invalid_ts", status: 400 };
    clauses.push("occurred_at <= ?");
    binds.push(until);
  }
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 50));
  const sql = `SELECT id, name, path, props, occurred_at, sid FROM shipsite_events${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY occurred_at DESC LIMIT ?`;
  try {
    const rows = await env.DB.prepare(sql).bind(...binds, limit).all();
    return {
      ok: true,
      events: (rows.results ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        ts: row.occurred_at,
        path: row.path,
        session: row.sid ?? "",
        props: eventProps(row.props),
      })),
    };
  } catch (error) {
    console.error(`site-events-read-failed:${error?.name ?? "Error"}`);
    return { ok: false, code: "storage_unavailable", error: "storage_unavailable", status: 503 };
  }
}

async function siteEvents(request, env) {
  if (request.method === "GET" || request.method === "HEAD") {
    const url = new URL(request.url);
    const result = await readSiteEvents(env, {
      name: url.searchParams.get("name") ?? undefined,
      since: url.searchParams.get("since") ?? undefined,
      until: url.searchParams.get("until") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!result.ok) return json({ ok: false, code: result.code, error: result.error }, result.status ?? 503);
    return json({ ok: true, events: result.events });
  }
  if (request.method !== "POST") return json({ ok: false, code: "method_not_allowed", error: "method_not_allowed" }, 405);
  if (rateLimited(`events:${clientIp(request)}`, 120, 60 * 1000)) {
    return json({ ok: false, code: "rate_limited", error: "rate_limited" }, 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, code: "invalid_json", error: "invalid_json" }, 400);
  }
  const normalized = normalizeSiteEvent(body);
  if (!normalized.ok) {
    const status = normalized.code === "unknown_event" ? 422 : 400;
    return json({ ok: false, code: normalized.code, error: normalized.error }, status);
  }
  if (SERVER_ONLY_EVENTS.has(normalized.event.name)) {
    return json({ ok: false, code: "server_only_event", error: "server_only_event" }, 400);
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
    return notConnectedResponse(request, "/pricing/");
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
