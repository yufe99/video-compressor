// The one checkout contract every purchase button shares: a single paid plan
// (Pro) sold on two billing periods. backend/api.mjs resolves exactly these
// values; a legacy plan=monthly / plan=annual link is normalized there too.
export const CHECKOUT_OFFER = "pro" as const;
export type CheckoutOffer = typeof CHECKOUT_OFFER;
export const CHECKOUT_PERIODS = ["monthly", "yearly"] as const;
export type CheckoutPeriod = (typeof CHECKOUT_PERIODS)[number];
export const CHECKOUT_DEFAULT_PERIOD: CheckoutPeriod = "monthly";
export const CHECKOUT_AMOUNTS: Record<CheckoutPeriod, number> = { monthly: 4.99, yearly: 39 };
export const CHECKOUT_AMOUNT_MINOR: Record<CheckoutPeriod, number> = { monthly: 499, yearly: 3900 };
export const CHECKOUT_CURRENCY = "USD";
export const CHECKOUT_PATH = "/api/pay/checkout";
export const CHECKOUT_PLAN_ID = CHECKOUT_OFFER;

const PERIOD_ALIASES: Record<string, CheckoutPeriod> = {
  monthly: "monthly",
  month: "monthly",
  mo: "monthly",
  m: "monthly",
  "pro-monthly": "monthly",
  "plan-monthly": "monthly",
  yearly: "yearly",
  year: "yearly",
  annual: "yearly",
  annually: "yearly",
  y: "yearly",
  yr: "yearly",
  "pro-yearly": "yearly",
  "pro-annual": "yearly",
};

const OFFER_ALIASES: Record<string, CheckoutOffer> = {
  pro: "pro",
  "pro-plan": "pro",
  "pro-monthly": "pro",
  "pro-yearly": "pro",
  "pro-annual": "pro",
  paid: "pro",
  premium: "pro",
};

/** A billing period, including the legacy spellings, or null when the value is not one. */
export function checkoutPeriod(value: unknown): CheckoutPeriod | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  return PERIOD_ALIASES[key] ?? null;
}

/** The one paid offer, including legacy product ids, or null when the value is not one. */
export function checkoutOffer(value: unknown): CheckoutOffer | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  return OFFER_ALIASES[key] ?? null;
}

/** The URL every purchase button links to: one offer and one period. */
export function checkoutHref(period: CheckoutPeriod = CHECKOUT_DEFAULT_PERIOD): string {
  const resolved = checkoutPeriod(period) ?? CHECKOUT_DEFAULT_PERIOD;
  return `${CHECKOUT_PATH}?offer=${CHECKOUT_OFFER}&period=${resolved}`;
}

/** The price the server charges for a period. */
export function checkoutAmount(period: CheckoutPeriod): number {
  return CHECKOUT_AMOUNTS[period];
}

export type CheckoutEntry = { offer: CheckoutOffer; period: CheckoutPeriod };

export function checkoutEntry(period: CheckoutPeriod = CHECKOUT_DEFAULT_PERIOD): CheckoutEntry {
  return { offer: CHECKOUT_OFFER, period: checkoutPeriod(period) ?? CHECKOUT_DEFAULT_PERIOD };
}

export type CheckoutParseErrorCode = "unknown_offer" | "unknown_period" | "conflicting_period";
export type CheckoutParse =
  | { ok: true; offer: CheckoutOffer; period: CheckoutPeriod; legacy: boolean }
  | { ok: false; code: CheckoutParseErrorCode; error: CheckoutParseErrorCode; detail: string };

type CheckoutInput = string | URL | URLSearchParams | Record<string, unknown> | null | undefined;

function checkoutParams(input: CheckoutInput): URLSearchParams {
  if (input instanceof URLSearchParams) return input;
  if (input instanceof URL) return input.searchParams;
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) return new URLSearchParams();
    const query = text.includes("?") ? text.slice(text.indexOf("?") + 1) : text;
    return new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
  }
  const params = new URLSearchParams();
  if (input && typeof input === "object") {
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined || value === null) continue;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        params.set(key, String(value));
      }
    }
  }
  return params;
}

function readFirst(params: URLSearchParams, keys: readonly string[]): string {
  for (const key of keys) {
    const value = params.get(key);
    if (value !== null && value.trim() !== "") return value.trim().toLowerCase();
  }
  return "";
}

function parseFailure(code: CheckoutParseErrorCode, detail: string): CheckoutParse {
  return { ok: false, code, error: code, detail };
}

/** Normalize an entry URL, query string or form body onto the canonical offer/period pair. */
export function parseCheckoutEntry(input: CheckoutInput = ""): CheckoutParse {
  const params = checkoutParams(input);
  const offerField = readFirst(params, ["offer", "product", "tier"]);
  const planField = readFirst(params, ["plan"]);
  const periodField = readFirst(params, ["period", "billing", "interval", "cycle"]);
  let offerText = offerField || planField;
  let periodText = periodField;
  if (!periodText && planField && checkoutPeriod(planField) && offerText === CHECKOUT_OFFER) {
    periodText = planField;
  }
  let offer = checkoutOffer(offerText);
  let period = checkoutPeriod(periodText);
  if (periodText && period === null) return parseFailure("unknown_period", periodText);
  const offerAsPeriod = checkoutPeriod(offerText);
  if (offerText && offerAsPeriod) {
    if (period && period !== offerAsPeriod) {
      return parseFailure("conflicting_period", `${offerText}/${periodText}`);
    }
    period = offerAsPeriod;
    offer = CHECKOUT_OFFER;
  } else if (offerText && offer === null) {
    return parseFailure("unknown_offer", offerText);
  } else if (!offerText) {
    offer = CHECKOUT_OFFER;
  }
  if (!period) period = CHECKOUT_DEFAULT_PERIOD;
  if (offer !== CHECKOUT_OFFER) return parseFailure("unknown_offer", offerText || String(offer));
  return { ok: true, offer: CHECKOUT_OFFER, period, legacy: offerText !== CHECKOUT_OFFER || periodText !== period };
}

/** Alias for checkoutHref: the URL a purchase button uses. */
export const checkoutUrl = checkoutHref;
