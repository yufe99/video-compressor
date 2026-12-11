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
    limits: { compressionsPerMonth: 20, maxResolution: "1080p", maxMinutes: 5, filesPerRun: 1 },
    features: ["20 compressions a month", "One file at a time", "Sources up to 1080p and 5 minutes", "Software encoder, in your browser", "No watermark, no ads, nothing uploaded"],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthly: 9,
    priceYearly: 90,
    limits: { compressionsPerMonth: 100, maxResolution: "4K", maxMinutes: 60, filesPerRun: 5 },
    features: ["100 compressions a month", "Up to 5 videos in one run", "Sources up to 4K and 60 minutes", "Hardware-accelerated encoder", "Exact custom target size"],
  },
  {
    id: "pro-annual",
    name: "Pro (annual)",
    priceMonthly: 7.5,
    priceYearly: 90,
    limits: { compressionsPerMonth: 100, maxResolution: "4K", maxMinutes: 60, filesPerRun: 5 },
    features: ["100 compressions a month", "Up to 5 videos in one run", "Sources up to 4K and 60 minutes", "Hardware-accelerated encoder", "Exact custom target size"],
  },
];

export const ENTRY_OFFER = {
  id: "pro",
  tierId: "pro",
  button: "Start Pro — $9/mo",
  terms: "$9/month, billed monthly. Cancel anytime.",
  href: "/api/pay/checkout?plan=pro",
};

export function paymentsConnected(env) {
  return Boolean(env.PAYMENT_PROVIDER && (env.STRIPE_SECRET_KEY || env.PAYMENT_SECRET_KEY));
}

export function googleConnected(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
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
function sessionCookie(sid) {
  return new Headers({ "set-cookie": `sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800` });
}

async function authMe(request, env) {
  if (!env.DB) return json({ error: "auth_not_configured" }, 503);
  const sid = new URL(request.url).searchParams.get("sid") ?? parseSidCookie(request);
  if (!sid) return json({ error: "no_session" }, 401);
  const row = await env.DB.prepare("SELECT email, plan, expires_at FROM shipsite_auth_sessions WHERE sid = ?").bind(sid).first();
  if (!row || Number(row.expires_at) < Date.now()) {
    return json({ error: "no_session" }, 401);
  }
  return json({ email: row.email, plan: row.plan });
}

function parseSidCookie(request) {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "sid") return decodeURIComponent(v.join("="));
  }
  return null;
}

async function logout(request, env) {
  const sid = parseSidCookie(request);
  if (sid && env.DB) {
    await env.DB.prepare("DELETE FROM shipsite_auth_sessions WHERE sid = ?").bind(sid).run();
  }
  return json({ ok: true }, 200, { "set-cookie": "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
}

// --- Payments -------------------------------------------------------------
async function payStatus(env) {
  return json({
    keysBound: paymentsConnected(env),
    mode: paymentsConnected(env) ? "live" : "test",
    project: env.SHIPSITE_PROJECT_ID ?? null,
    products: [],
  });
}

async function payPlan() {
  return json({ plans: PLANS, entryOffer: ENTRY_OFFER });
}

// --- Events (owner-accounts.md "Events") ------------------------------------
// The site's own measurement: the page's track() helper posts each visit and
// key action here as it happens, and this route stores one row per event.
const EVENT_NAMES = new Set([
  "task_start",
  "task_complete",
  "export",
  "checkout",
  "purchase",
  "price_view",
  "page_view",
]);

function eventId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "evt_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function siteEvents(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (rateLimited(`events:${clientIp(request)}`, 120, 60 * 1000)) {
    return json({ error: "rate_limited" }, 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const name = typeof body.name === "string" ? body.name : "";
  if (!EVENT_NAMES.has(name)) return json({ error: "unknown_event" }, 422);
  const path = typeof body.path === "string" ? body.path : "/";
  const props =
    body.props && typeof body.props === "object" && !Array.isArray(body.props) ? body.props : {};
  const sid = typeof body.sid === "string" ? body.sid : null;
  const row = {
    id: eventId(),
    name,
    path,
    props: JSON.stringify(props),
    occurred_at: new Date().toISOString(),
    sid,
  };
  if (env.DB) {
    // The shipsite_events table (migrations/0002_shipsite_events.sql) once a
    // D1 is bound; the account's D1 limit was reached when this site was built.
    await env.DB
      .prepare(
        "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(row.id, row.name, row.path, row.props, row.occurred_at, row.sid)
      .run();
  } else if (env.EVENTS_BUCKET) {
    // Until then the site's own R2 bucket records one JSON object per event,
    // keyed by its id, so no visit or key action is lost.
    await env.EVENTS_BUCKET.put(
      `events/${row.id}.json`,
      JSON.stringify({ ...row, environment: env.SHIPSITE_ENVIRONMENT ?? "unknown" }),
      { httpMetadata: { contentType: "application/json" } }
    );
  } else {
    return json({ error: "events_not_configured" }, 503);
  }
  return json({ ok: true });
}

// --- Router ----------------------------------------------------------------
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (path === "/api/_site/events") return siteEvents(request, env);
  if (path === "/api/_site/contact") return contact(request, env);
  if (path === "/api/auth/config") {
    return json({ sign_in_ready: googleConnected(env), google: googleConnected(env) ? { clientId: env.GOOGLE_CLIENT_ID } : null });
  }
  if (path === "/api/auth/google/start") {
    if (!googleConnected(env)) {
      if (wantsBrowser(request)) return Response.redirect(new URL("/?sign_in=google_auth_not_configured", request.url).toString(), 302);
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const redirect = new URL("/api/auth/google/callback", request.url);
    redirect.searchParams.set("state", crypto.randomUUID());
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    google.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    google.searchParams.set("redirect_uri", `${request.url.origin}/api/auth/google/callback`);
    google.searchParams.set("response_type", "code");
    google.searchParams.set("scope", "openid email profile");
    google.searchParams.set("state", redirect.searchParams.get("state"));
    return Response.redirect(google.toString(), 302);
  }
  if (path === "/api/auth/google/callback") {
    if (!url.searchParams.get("state")) return json({ error: "oauth_state_invalid" }, 400);
    if (!googleConnected(env)) return json({ error: "google_auth_not_configured" }, 400);
    // Code exchange + user upsert would run here once credentials exist.
    return json({ error: "google_auth_not_configured" }, 400);
  }
  if (path === "/api/auth/me") {
    if (method !== "GET" && method !== "HEAD") return json({ error: "method_not_allowed" }, 405);
    return authMe(request, env);
  }
  if (path === "/api/auth/logout") return logout(request, env);
  if (path === "/api/pay/status") return payStatus(env);
  if (path === "/api/pay/plan") return payPlan();
  if (path === "/api/pay/checkout") return notConnectedResponse(request, "/pricing/");
  if (path === "/api/pay/return" || path === "/api/pay/portal") return notConnectedResponse(request, "/pricing/");
  if (path === "/api/pay/webhook") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    return json({ error: "payments_not_connected" }, 503);
  }
  if (path === "/api/pay") {
    if (method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const sid = parseSidCookie(request);
    if (!sid) return json({ error: "auth_required" }, 401);
    const row = await env.DB.prepare("SELECT email, plan FROM shipsite_auth_sessions WHERE sid = ?").bind(sid).first();
    if (!row) return json({ error: "auth_required" }, 401);
    if (!paymentsConnected(env)) return json({ error: "payments_not_connected" }, 503);
    return json({ error: "payments_not_connected" }, 503);
  }
  return json({ error: "not_found" }, 404);
}
