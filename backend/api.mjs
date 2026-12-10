// backend/api.mjs — the site's own API routes (contact form + payments).
//
// Payments run on the owner's Stripe account through Stripe's hosted
// checkout: the Worker creates the checkout session and redirects the buyer
// to Stripe's page, and Stripe's webhook posts the purchase back here. The
// keys and price ids are picked by the environment the Worker runs in
// ([env.preview] / [env.production] in wrangler.toml), never by which keys it
// finds, so production always charges with the live keys and the preview with
// the test ones. Until the owner connects a payment platform and puts the keys
// on the Worker, every payment route answers payments_not_connected and the
// pricing page shows that state instead of a buy button; the moment the keys
// land the same controls start charging, with no code change.
// pricing page keeps its "Coming soon" action.

import { createHmac, timingSafeEqual } from "node:crypto";

const PLANS = {
  free: { id: "free", priceUsd: 0, period: null },
  pro: { id: "pro", priceUsd: 9, period: "monthly" },
  "pro-annual": { id: "pro-annual", priceUsd: 90, period: "annual" },
};

const STRIPE_API = "https://api.stripe.com/v1";

function environment(env) {
  return env?.SHIPSITE_ENVIRONMENT === "preview" ? "preview" : "production";
}

// The key the checkout charges with: the test key on the preview, the live
// one on production — chosen by the environment, never by which key exists.
function paymentKey(env) {
  if (environment(env) === "preview") return env?.PAYMENT_TEST_SECRET_KEY || null;
  return env?.PAYMENT_SECRET_KEY || null;
}

function webhookSecret(env) {
  if (environment(env) === "preview") {
    return env?.PAYMENT_TEST_WEBHOOK_SECRET || env?.PAYMENT_WEBHOOK_SECRET || null;
  }
  return env?.PAYMENT_WEBHOOK_SECRET || null;
}

// The price id checkout charges with for a tier in this environment: the test
// price on the preview, the live price on production.
function priceFor(env, tierId) {
  if (tierId === "pro") return env?.PAY_PRICE_PRO || null;
  if (tierId === "pro-annual") return env?.PAY_PRICE_PRO_ANNUAL || null;
  return null;
}

function keyMode(key) {
  if (!key) return "test";
  return key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test";
}

function paymentsConnected(env) {
  const provider = env?.PAYMENT_PROVIDER;
  return Boolean(provider && paymentKey(env) && provider === "Stripe");
}

function notConnectedResponse() {
  return json({ error: "payments_not_connected" }, 503);
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

async function stripeRequest(key, path, params) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    body.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  const res = await fetch(`${STRIPE_API}/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

// The page the buyer pressed buy on, kept on this site's host: the from
// parameter when the control sets one, else the same-origin Referer's path,
// else /. A value is kept only when it is a plain same-site path.
function keptPath(request) {
  const from = new URL(request.url).searchParams.get("from");
  const referer = request.headers.get("referer") || "";
  let candidate = from && from.startsWith("/") && !from.startsWith("//") && !from.includes("\\") ? from : null;
  if (!candidate && referer) {
    try {
      const ref = new URL(referer);
      if (ref.origin === new URL(request.url).origin) candidate = ref.pathname + ref.search;
    } catch {
      candidate = null;
    }
  }
  if (!candidate || candidate.includes("\\")) candidate = "/";
  return candidate;
}

// One purchase record in the orders bucket, so a later webhook event or a
// GET /api/pay/plan can be matched by session, subscription, customer or
// payment intent.
async function storeOrder(env, record) {
  const bucket = env?.ORDERS_BUCKET;
  if (!bucket) return;
  const key = `orders/${record.id}.json`;
  await bucket.put(key, JSON.stringify(record), {
    httpMetadata: { contentType: "application/json" },
  });
}

async function handlePayStatus(env) {
  const key = paymentKey(env);
  const products = {};
  for (const tierId of Object.keys(PLANS)) {
    if (tierId === "free") continue;
    const priceId = priceFor(env, tierId);
    if (priceId) products[tierId] = priceId;
  }
  return json({
    keysBound: paymentsConnected(env),
    mode: keyMode(key),
    project: env?.SHIPSITE_PROJECT_ID || null,
    products,
  });
}

async function handleCheckout(request, env) {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const key = paymentKey(env);
  const plan = new URL(request.url).searchParams.get("plan");
  if (!paymentsConnected(env) || !PLANS[plan] || plan === "free" || !priceFor(env, plan)) {
    return notConnectedResponse();
  }

  const origin = new URL(request.url).origin;
  const kept = keptPath(request);
  const created = await stripeRequest(key, "checkout/sessions", {
    mode: "subscription",
    line_items: [{ price: priceFor(env, plan), quantity: 1 }],
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${kept}${kept === "/" ? "" : kept.endsWith("/") ? "" : "/"}checkout=canceled&plan=${plan}`,
    metadata: {
      shipsite_project_id: env.SHIPSITE_PROJECT_ID || "",
      shipsite_tier_id: plan,
      plan,
    },
    client_reference_id: `order-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    allow_promotion_codes: true,
    subscription_data: {
      metadata: {
        shipsite_project_id: env.SHIPSITE_PROJECT_ID || "",
        shipsite_tier_id: plan,
      },
    },
  });

  if (!created.ok || !created.data?.url) {
    return json({ error: "checkout_failed", detail: created.data?.error?.message || "stripe_error" }, 502);
  }

  await storeOrder(env, {
    id: created.data.id,
    plan,
    priceId: priceFor(env, plan),
    priceUsd: PLANS[plan].priceUsd,
    status: "pending",
    createdAt: new Date().toISOString(),
  });

  // The page hands this URL to the browser, which navigates to Stripe's
  // hosted page. A direct GET still follows the redirect.
  if (request.method === "POST") {
    return json({ ok: true, url: created.data.url });
  }
  return new Response(null, {
    status: 302,
    headers: { location: created.data.url },
  });
}

function stripeEventSignatureOk(request, env, payload) {
  const secret = webhookSecret(env);
  if (!secret) return false;
  const header = request.headers.get("stripe-signature") || "";
  const parts = Object.fromEntries(
    header
      .split(",")
      .map((part) => part.trim().split("="))
      .filter((pair) => pair.length === 2),
  );
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  const provided = Buffer.from(v1, "utf8");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

async function handleWebhook(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const payload = await request.text();
  if (!stripeEventSignatureOk(request, env, payload)) {
    return json({ error: "invalid_signature" }, 400);
  }
  let event = null;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "invalid_payload" }, 400);
  }

  const object = event.data?.object || {};
  const tierId = object.metadata?.shipsite_tier_id || object.metadata?.plan || null;
  const projectId = env?.SHIPSITE_PROJECT_ID || object.metadata?.shipsite_project_id || null;

  await storeOrder(env, {
    id: object.id || event.id,
    type: event.type,
    plan: tierId,
    projectId,
    status: event.type === "checkout.session.completed" ? "paid" : event.type === "checkout.session.expired" ? "expired" : "event",
    createdAt: new Date().toISOString(),
    customer: object.customer || null,
    subscription: object.subscription || null,
  });

  if (event.type === "checkout.session.completed") {
    // The purchase is granted: the plan named by the session's metadata.
    await storeOrder(env, {
      id: object.id,
      plan: tierId,
      priceUsd: PLANS[tierId]?.priceUsd ?? null,
      status: "granted",
      grantedAt: new Date().toISOString(),
      customer: object.customer || null,
      subscription: object.subscription || null,
    });
  } else if (event.type === "checkout.session.expired") {
    await storeOrder(env, { id: object.id, plan: tierId, status: "expired", createdAt: new Date().toISOString() });
  } else if (event.type === "customer.subscription.deleted") {
    // The buyer cancelled: the plan ends with the subscription.
    await storeOrder(env, { id: object.id, plan: tierId, status: "canceled", canceledAt: new Date().toISOString() });
  } else if (event.type === "charge.refunded") {
    // A refund ends the plan it paid for.
    await storeOrder(env, { id: object.id, plan: tierId, status: "refunded", refundedAt: new Date().toISOString() });
  }

  return json({ received: true });
}

async function handlePayPlan(request, env) {
  const sessionId = new URL(request.url).searchParams.get("session_id");
  if (!sessionId) return json({ error: "missing_session_id" }, 400);
  const bucket = env?.ORDERS_BUCKET;
  if (!bucket) return json({ status: "pending", plan: null, paid: false });
  let record = null;
  try {
    const res = await bucket.get(`orders/${sessionId}.json`);
    if (res) record = JSON.parse(await res.text());
  } catch {
    record = null;
  }
  if (!record) return json({ status: "pending", plan: null, paid: false });
  return json({
    status: record.status === "granted" ? "active" : record.status === "refunded" ? "refunded" : record.status === "canceled" ? "canceled" : record.status === "paid" ? "active" : "pending",
    plan: record.plan || null,
    paid: ["granted", "paid", "active"].includes(record.status),
  });
}

async function handlePayReturn(request, env) {
  const sessionId = new URL(request.url).searchParams.get("session_id");
  const origin = new URL(request.url).origin;
  if (!sessionId) return Response.redirect(`${origin}/?checkout=canceled`, 302);
  const bucket = env?.ORDERS_BUCKET;
  let paid = false;
  if (bucket) {
    try {
      const res = await bucket.get(`orders/${sessionId}.json`);
      if (res) {
        const record = JSON.parse(await res.text());
        paid = ["granted", "paid"].includes(record.status);
      }
    } catch {
      paid = false;
    }
  }
  const target = paid ? "/?checkout=success" : "/?checkout=canceled";
  return Response.redirect(`${origin}${target}`, 302);
}

async function handleApi(path, request, env) {
  if (path === "/api/contact" && request.method === "POST") {
    return handleContact(request, env);
  }

  if (path === "/api/pay/status") {
    return handlePayStatus(env);
  }
  if (path === "/api/pay/checkout") {
    return handleCheckout(request, env);
  }
  if (path === "/api/pay/webhook") {
    return handleWebhook(request, env);
  }
  if (path === "/api/pay/plan") {
    return handlePayPlan(request, env);
  }
  if (path === "/api/pay/return") {
    return handlePayReturn(request, env);
  }

  return json({ error: "not_found" }, 404);
}

// Contact form: store the message as one JSON object per message in the
// contact bucket. There is no D1 on this account, so R2 is the store.
async function handleContact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const name = String(body.name ?? "").trim();
  const email = String(body.email ?? "").trim();
  const message = String(body.message ?? "").trim();
  if (!name || !email || !message) return json({ error: "missing_fields" }, 400);

  const record = {
    id: crypto.randomUUID(),
    name,
    email,
    message,
    subject: String(body.subject ?? "").trim(),
    page: String(body.page ?? "").trim(),
    createdAt: new Date().toISOString(),
  };

  const bucket = env?.CONTACT_BUCKET;
  if (!bucket) return json({ error: "storage_not_configured" }, 503);
  try {
    await bucket.put(`contact/${record.id}.json`, JSON.stringify(record), {
      httpMetadata: { contentType: "application/json" },
    });
  } catch (error) {
    return json({ error: "storage_failed", detail: String(error?.message ?? error) }, 502);
  }
  return json({ ok: true, id: record.id });
}

export { handleApi };
