"use client";

import { useEffect, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import { track } from "../../lib/shipsite-events";
import pricingCatalog from "../../content/pricing.json";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plan adds, in the contract's own numbers. Checkout is live: each
// on-sale price links straight to /api/pay/checkout?plan=<tier>, which signs
// the visitor in (if needed) and starts payment. The click reports cta_click
// and checkout_start first, then the browser follows the href: a real
// navigation, never a front-end jump back to this page. There is no
// payments_not_connected state to read or show.
//
// Two plans, one paid: Free ($0, forever) and Pro — one plan at $9 a month or
// $90 a year, the same features on either billing interval. Both prices are
// buttons because both are buyable; there is no separate "Pro Monthly" or
// "Pro Yearly" plan, no first-month discount and no competitor price.

// The prices below are read from content/pricing.json — the same file its
// schema.org offers repeat and the Worker prices /api/pay/checkout from
// (monthly 9.00, annual 90.00). Edit the catalog, not this file; the
// literals here are only fallbacks for a plan the catalog does not carry.
const TIER_FREE = "free";
const TIER_PRO = "pro";
const FREE_PLAN_ID = "free";
const PRO_PLAN_ID = "pro";
const MONTHLY_PLAN_KEY = "monthly";
const YEARLY_PLAN_KEY = "annual";
const MONTHLY_CHECKOUT_PATH = "/api/pay/checkout?plan=monthly";
const YEARLY_CHECKOUT_PATH = "/api/pay/checkout?plan=annual";

/** One plan, or one of its prices, as this page reads content/pricing.json. */
type CatalogPrice = {
  billingInterval?: string | null;
  amount?: number;
  amountMinor?: number;
  currency?: string;
  checkoutPlan?: string | null;
  checkoutPath?: string | null;
};

type CatalogPlan = CatalogPrice & {
  id: string;
  name: string;
  /** Pro's two billing intervals, in the catalog's order: month, then year. */
  prices?: CatalogPrice[];
};

/** One Pro offer the page quotes and links to: the monthly or the yearly price. */
type ProOffer = {
  key: "monthly" | "yearly";
  interval: "month" | "year";
  price: string;
  amountMinor: number;
  currency: string;
  plan: string;
  href: string;
};

const CATALOG_PLANS = pricingCatalog.plans as unknown as CatalogPlan[];

/** Free's bullets: the free plan, in the contract's own numbers. */
const FREE_FEATURES = [
  "5 compressions a month",
  "One file at a time",
  "Output up to 720p, clips up to 5 minutes",
  "Preset target sizes (Discord, WhatsApp, Email)",
  "Small watermark on free output",
  "No ads, nothing uploaded",
];

/** Pro's bullets: one plan, the same features on either billing interval. */
const PRO_FEATURES = [
  "200 compressions a month",
  "Up to 5 videos in one run",
  "Sources up to 4K and 15 minutes",
  "Exact custom target size",
  "No watermark",
  "Priority email support",
];

function planById(id: string): CatalogPlan | undefined {
  return CATALOG_PLANS.find((plan) => plan.id === id);
}

/** "$9", "$90", "$0": the catalog's own number, never a second price. */
function money(amount: number | undefined, fallback: string): string {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return fallback;
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

/** The catalog entry for one billing interval, or the plan itself when it carries no price list. */
function priceEntry(plan: CatalogPlan | undefined, interval: "month" | "year", index: number): CatalogPrice {
  const entries: CatalogPrice[] = plan?.prices?.length ? plan.prices : plan ? [plan] : [];
  return entries.find((entry) => String(entry.billingInterval ?? "").trim().toLowerCase() === interval) ?? entries[index] ?? {};
}

/** Pro's quote for one interval: the catalog's number and checkout path, or the page's own. */
function proOffer(plan: CatalogPlan | undefined, key: "monthly" | "yearly"): ProOffer {
  const monthly = key === "monthly";
  const entry = priceEntry(plan, monthly ? "month" : "year", monthly ? 0 : 1);
  const amount = typeof entry.amount === "number" && Number.isFinite(entry.amount) ? entry.amount : monthly ? 9 : 90;
  return {
    key,
    interval: monthly ? "month" : "year",
    price: money(amount, monthly ? "$9" : "$90"),
    amountMinor: typeof entry.amountMinor === "number" && Number.isFinite(entry.amountMinor) ? entry.amountMinor : Math.round(amount * 100),
    currency: entry.currency || "USD",
    plan: entry.checkoutPlan || (monthly ? MONTHLY_PLAN_KEY : YEARLY_PLAN_KEY),
    href: entry.checkoutPath || (monthly ? MONTHLY_CHECKOUT_PATH : YEARLY_CHECKOUT_PATH),
  };
}

/** The props both checkout events carry: the plan and the amount the server computes. */
function checkoutEventProps(offer: ProOffer) {
  return {
    plan: offer.plan,
    product: TIER_PRO,
    amount_minor: offer.amountMinor,
    currency: offer.currency,
    location: "pricing_page",
  };
}

/** A buy button's click: report cta_click and checkout_start, then let the
 * browser follow the href — a real navigation to /api/pay/checkout. A
 * modified click (new tab, download, middle button) is the browser's own
 * gesture and is not counted. */
function onCheckoutClick(event: React.MouseEvent<HTMLAnchorElement>, offer: ProOffer) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  track("cta_click", { ...checkoutEventProps(offer), cta: `pricing_${offer.key}` });
  track("checkout_start", checkoutEventProps(offer));
}

function PlanCard({
  tierId,
  recommended,
  children,
}: {
  tierId: string;
  recommended: boolean;
  children: React.ReactNode;
}) {
  return (
    <article className={`tier${recommended ? " recommended" : ""}`} id={tierId} data-shipsite-plan={tierId}>
      {children}
    </article>
  );
}

export default function PricingPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, sections } = content;
  const plans = sections.find((sec) => sec.id === "plans");
  const comparison = sections.find((sec) => sec.id === "comparison");
  const faq = content.faq ?? [];
  // Prices and checkout targets come from content/pricing.json, the catalog
  // the Worker prices /api/pay/checkout from, so the page and the amount
  // charged are one number.
  const freePlan = planById(FREE_PLAN_ID);
  const proPlan = planById(PRO_PLAN_ID);
  const monthlyOffer = proOffer(proPlan, "monthly");
  const yearlyOffer = proOffer(proPlan, "yearly");
  const freePrice = money(freePlan?.amount, "$0");
  const [currentPlan, setCurrentPlan] = useState("");
  const [proUntil, setProUntil] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    (async () => {
      if (new URLSearchParams(window.location.search).has("waffo_success")) {
        setNotice("Payment received — activating your Pro plan…");
        await fetch("/api/pay/reconcile", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
      }
      const me = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }).then((r) => r.ok ? r.json() : null).catch(() => null);
      if (me?.plan) { setCurrentPlan(me.plan); setProUntil(me.pro_until ?? null); if (me.plan === "pro") setNotice(""); }
      else if (new URLSearchParams(window.location.search).has("waffo_success")) setNotice("Payment received. If Pro does not appear in a minute, refresh this page.");
    })();
  }, []);
  // price_view at the moment the visitor actually sees the plans: when the
  // pricing section enters view, never on page load.
  const plansSectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const section = plansSectionRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        track("price_view", { tiers: `${TIER_FREE},${TIER_PRO}` });
      },
      { threshold: 0.25 }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />

      <main id="main" className="page">
        <div className="wrap">
          <header className="page-head">
            <h1>{h1}</h1>
            <p className="lede">{renderCopy(heroText)}</p>
          </header>

          <section className="section" ref={plansSectionRef} aria-labelledby="plans-heading">
            <div className="wrap">
              <h2 id="plans-heading">{s.pricingComparable}</h2>
              {currentPlan === "pro" ? <p role="status"><strong>Current plan: Pro</strong>{proUntil ? ` — active until ${new Date(proUntil).toLocaleDateString()}` : ""}.</p> : null}
              {notice ? <p role="status">{notice}</p> : null}
              {plans?.body ? <p>{renderCopy(plans.body)}</p> : null}

              <div className="pricing-grid">
                <PlanCard tierId={TIER_FREE} recommended={false}>
                  <h3>{freePlan?.name ?? "Free"}</h3>
                  <p className="price">
                    {freePrice}
                    <span className="per"> / forever</span>
                  </p>
                  <p className="tier-note">For the occasional clip</p>
                  <ul>
                    {FREE_FEATURES.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <a className="btn btn-primary" href="/">
                    {s.pricingFreeCta}
                  </a>
                </PlanCard>

                <PlanCard tierId={TIER_PRO} recommended>
                  <span className="tier-flag">Best value</span>
                  <h3>{proPlan?.name ?? "Pro"}</h3>
                  <p className="price">
                    {monthlyOffer.price}
                    <span className="per"> / {monthlyOffer.interval}</span>
                    <span className="per"> or </span>
                    {yearlyOffer.price}
                    <span className="per"> / {yearlyOffer.interval}</span>
                  </p>
                  <p className="tier-note">One plan, the same features either way — billed monthly, or once a year</p>
                  <ul>
                    {PRO_FEATURES.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <a
                    className="btn btn-primary"
                    href={monthlyOffer.href}
                    data-shipsite-checkout
                    data-product={monthlyOffer.plan}
                    onClick={(event) => onCheckoutClick(event, monthlyOffer)}
                  >
                    Upgrade to Pro — {monthlyOffer.price}/{monthlyOffer.interval}
                  </a>
                  <a
                    className="btn btn-primary"
                    href={yearlyOffer.href}
                    data-shipsite-checkout
                    data-product={yearlyOffer.plan}
                    onClick={(event) => onCheckoutClick(event, yearlyOffer)}
                  >
                    Upgrade to Pro — {yearlyOffer.price}/{yearlyOffer.interval}
                  </a>
                </PlanCard>

              </div>
            </div>
          </section>

          {comparison?.table ? (
            <section className="section section-plain" aria-labelledby="comparison-heading">
              <div className="wrap">
                <h2 id="comparison-heading">{comparison.title}</h2>
                {comparison.body ? <p>{renderCopy(comparison.body)}</p> : null}
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        {comparison.table.columns.map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.table.rows.map((row) => (
                        <tr key={row.recordKey ?? row.cells.join()}>
                          {row.cells.map((cell, i) => (
                            <td key={i}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {comparison.table.lastCheckedAt ? (
                  <p className="evidence-table__checked">
                    Read{" "}
                    <time dateTime={comparison.table.lastCheckedAt}>
                      {comparison.table.lastCheckedAt}
                    </time>
                    {comparison.table.rows[0]?.sourceUrl ? (
                      <>
                        {" — "}
                        <a href={comparison.table.rows[0].sourceUrl}>Sources</a>
                      </>
                    ) : null}
                    .
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          {faq.length > 0 ? (
            <section className="section" aria-labelledby="faq-heading">
              <div className="wrap">
                <h2 id="faq-heading">Questions before paying</h2>
                <dl className="faq">
                  {faq.map((item) => (
                    <div key={item.question} className="faq__item">
                      <dt>{item.question}</dt>
                      <dd>{renderCopy(item.answer)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          ) : null}

          <section className="closing-band">
            <div className="wrap closing-band__inner">
              <p>
                {s.backToTool} —{" "}
                <a className="btn btn-primary" href="/">
                  {s.pricingFreeCta}
                </a>
              </p>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter config={config} />
    </>
  );
}
