"use client";

import { useEffect, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import { track } from "../../lib/shipsite-events";
import { CHECKOUT_CURRENCY, CHECKOUT_OFFER, checkoutHref, type CheckoutPeriod } from "../../lib/checkout";
import { experimentAssignments, experimentSeed, experimentVariantTag } from "../../lib/experiments";
import pricingCatalog from "../../content/pricing.json";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plans add, in the contract's own numbers. Three cards stand side
// by side — Free at $0, Pro Monthly at $4.99 a month and Pro Yearly at $39 a
// year (about $3.25 a month, best value) — so no price hides in small print
// or behind a billing toggle. Checkout is live: each purchase
// button takes its href from lib/checkout.ts, the one builder every surface
// shares, so it carries offer=pro&period=monthly or offer=pro&period=yearly —
// the pair backend/api.mjs resolves to its Waffo product key. That URL signs
// the visitor in (if needed) and starts payment. The click reports cta_click
// and checkout_start first, then the browser follows the href: a real
// navigation, never a front-end jump back to this page. There is no
// payments_not_connected state to read or show.

// The amounts below are read from content/pricing.json — the same catalog its
// schema.org offers repeat and the Worker prices /api/pay/checkout from
// ($4.99 a month, $39.00 a year). Edit the catalog, not this file; the literals
// here are only fallbacks for a plan the catalog does not carry.
const TIER_FREE = "free";
const TIER_PRO = "pro";
const FREE_PLAN_ID = "free";
const PRO_MONTHLY_PLAN_IDS = ["pro", "pro-monthly"];
const PRO_YEARLY_PLAN_IDS = ["pro-yearly", "pro-annual"];
// The two billing periods of the one paid plan. The href is never written
// here: checkoutHref() from lib/checkout.ts builds
// /api/pay/checkout?offer=pro&period=monthly and ...&period=yearly, the same
// pair the home page and the paywall use and backend/api.mjs resolves.
const CHECKOUT_MONTHLY_PERIOD: CheckoutPeriod = "monthly";
const CHECKOUT_YEARLY_PERIOD: CheckoutPeriod = "yearly";
const PRO_MONTHLY_FALLBACK = 4.99;
const PRO_YEARLY_FALLBACK = 39;

/** One plan of content/pricing.json, as this page reads it. */
type CatalogPlan = {
  id: string;
  name: string;
  amount: number;
  amountMinor: number;
  currency: string;
  billingInterval?: string | null;
  checkoutPlan: string | null;
  checkoutPath: string | null;
};

const CATALOG_PLANS = pricingCatalog.plans as unknown as CatalogPlan[];

function planById(id: string): CatalogPlan | undefined {
  return CATALOG_PLANS.find((plan) => plan.id === id);
}

/** Pro's entry for one billing period: the catalog's own plan, by id, by its checkout plan or by its interval. */
function planFor(ids: readonly string[], checkout: string, interval: string): CatalogPlan | undefined {
  for (const id of ids) {
    const plan = planById(id);
    if (plan) return plan;
  }
  return (
    CATALOG_PLANS.find((plan) => plan.checkoutPlan === checkout) ??
    CATALOG_PLANS.find((plan) => (plan.billingInterval ?? "").trim() === interval)
  );
}

/** The catalog's amount, or the page's own number for a plan the catalog does not carry. */
function planAmount(plan: CatalogPlan | undefined, fallback: number): number {
  return plan && typeof plan.amount === "number" && Number.isFinite(plan.amount) && plan.amount >= 0 ? plan.amount : fallback;
}

/** "$0", "$4.99", "$3.25": one price, written the way the catalog carries it. */
function money(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

/** "month", "year": the catalog's billing interval, or the page's own word. */
function planInterval(plan: CatalogPlan | undefined, fallback: string): string {
  const interval = typeof plan?.billingInterval === "string" ? plan.billingInterval.trim() : "";
  return interval || fallback;
}

/** The props both checkout events carry: the one offer, the period and the amount the server charges. */
function checkoutEventProps(period: CheckoutPeriod, plan: CatalogPlan | undefined, amount: number) {
  return {
    plan: plan?.checkoutPlan ?? period,
    product: CHECKOUT_OFFER,
    period,
    amount_minor: Math.round(amount * 100),
    currency: plan?.currency ?? CHECKOUT_CURRENCY,
    location: "pricing_page",
  };
}

/** A buy button's click: report cta_click and checkout_start, then let the
 * browser follow the href — a real navigation to /api/pay/checkout. A
 * modified click (new tab, download, middle button) is the browser's own
 * gesture and is not counted. */
function onCheckoutClick(
  event: React.MouseEvent<HTMLAnchorElement>,
  period: CheckoutPeriod,
  plan: CatalogPlan | undefined,
  amount: number
) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  track("cta_click", { ...checkoutEventProps(period, plan, amount), cta: `pricing_pro_${period}` });
  track("checkout_start", checkoutEventProps(period, plan, amount));
}

function PlanCard({
  tierId,
  recommended,
  paywall = false,
  moment,
  offer,
  variant,
  children,
}: {
  tierId: string;
  recommended: boolean;
  /** The paid card: it carries the paywall markers the funnel reads. */
  paywall?: boolean;
  /** Where the paywall was shown, in the funnel's own word ("pricing"). */
  moment?: string;
  /** The one paid offer the card sells. */
  offer?: string;
  /** The split test's arm this visitor sees; omitted when no test is live. */
  variant?: string;
  children: React.ReactNode;
}) {
  return (
    <article
      className={`tier${recommended ? " recommended" : ""}`}
      id={tierId}
      data-shipsite-plan={tierId}
      data-shipsite-paywall={paywall ? CHECKOUT_OFFER : undefined}
      data-shipsite-moment={paywall ? moment ?? "pricing" : undefined}
      data-shipsite-offer={paywall ? offer ?? CHECKOUT_OFFER : undefined}
      data-shipsite-variant={variant || undefined}
    >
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
  const monthlyPlan = planFor(PRO_MONTHLY_PLAN_IDS, "monthly", "month");
  const yearlyPlan = planFor(PRO_YEARLY_PLAN_IDS, "yearly", "year");
  const freeAmount = planAmount(freePlan, 0);
  const monthlyAmount = planAmount(monthlyPlan, PRO_MONTHLY_FALLBACK);
  const yearlyAmount = planAmount(yearlyPlan, PRO_YEARLY_FALLBACK);
  const monthlyInterval = planInterval(monthlyPlan, "month");
  const yearlyInterval = planInterval(yearlyPlan, "year");
  // Both purchase buttons share lib/checkout.ts's builder, so the URL always
  // names the one offer the server sells (offer=pro) and one billing period.
  const monthlyHref = checkoutHref(CHECKOUT_MONTHLY_PERIOD);
  const yearlyHref = checkoutHref(CHECKOUT_YEARLY_PERIOD);
  const freePrice = money(freeAmount);
  const monthlyPrice = money(monthlyAmount);
  const yearlyPrice = money(yearlyAmount);
  const yearlyPerMonth = money(Number((yearlyAmount / 12).toFixed(2)));
  const [currentPlan, setCurrentPlan] = useState("");
  const [currentTier, setCurrentTier] = useState("");
  const [proUntil, setProUntil] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  // The paid card names the split-test arm this visitor was assigned, so the
  // variants stay distinguishable in the markup and in the events a click
  // carries. No live test: no attribute at all.
  const [variantTag, setVariantTag] = useState("");
  useEffect(() => {
    const cfg = (config ?? {}) as unknown as { measurement?: unknown; conversion?: unknown };
    const measurement = cfg.measurement;
    const mode =
      typeof measurement === "string"
        ? measurement
        : measurement && typeof measurement === "object"
          ? (measurement as { mode?: string }).mode ?? null
          : null;
    const seed = experimentSeed(mode);
    if (!seed) return;
    const tag = experimentVariantTag(experimentAssignments(cfg.conversion, seed));
    if (tag) setVariantTag(tag);
  }, [config]);
  useEffect(() => {
    (async () => {
      if (new URLSearchParams(window.location.search).has("waffo_success")) {
        setNotice("Payment received — activating your Pro plan…");
        await fetch("/api/pay/reconcile", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
      }
      const me = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }).then((r) => r.ok ? r.json() : null).catch(() => null);
      if (me?.plan) { setCurrentPlan(me.plan); setCurrentTier(me.tier ?? ""); setProUntil(me.pro_until ?? null); if (me.plan === "pro") setNotice(""); }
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
              {currentPlan === "pro" ? <p role="status"><strong>Current plan: Pro — {currentTier === "yearly" ? `billed yearly at ${yearlyPrice}/${yearlyInterval}` : `billed monthly at ${monthlyPrice}/${monthlyInterval}`}</strong>{proUntil ? ` — active until ${new Date(proUntil).toLocaleDateString()}` : ""}.</p> : null}
              {notice ? <p role="status">{notice}</p> : null}
              {plans?.body ? <p>{renderCopy(plans.body)}</p> : null}

              <div className="pricing-grid">
                <PlanCard tierId={TIER_FREE} recommended={false}>
                  <h3>Free</h3>
                  <p className="price">
                    {freePrice}
                    <span className="per"> / forever</span>
                  </p>
                  <p className="tier-note">For the occasional clip</p>
                  <ul>
                    <li>5 compressions a month</li>
                    <li>One file at a time</li>
                    <li>Output up to 720p, clips up to 5 minutes</li>
                    <li>Preset target sizes (Discord, WhatsApp, Email)</li>
                    <li>Small watermark on free output</li>
                    <li>No ads, nothing uploaded</li>
                  </ul>
                  <a className="btn btn-primary" href="/">
                    {s.pricingFreeCta}
                  </a>
                </PlanCard>

                <PlanCard
                  tierId="pro-monthly"
                  recommended={false}
                  paywall
                  moment="pricing"
                  offer={CHECKOUT_OFFER}
                  variant={variantTag}
                >
                  <h3>Pro Monthly</h3>
                  <p className="price">
                    {monthlyPrice}
                    <span className="per"> / {monthlyInterval}</span>
                  </p>
                  <p className="tier-note">Billed monthly, cancel anytime</p>
                  <ul>
                    <li>200 compressions a month</li>
                    <li>Up to 5 videos in one run</li>
                    <li>Sources up to 4K and 15 minutes</li>
                    <li>Exact custom target size</li>
                    <li>No watermark</li>
                    <li>Priority email support</li>
                  </ul>
                  <a
                    className="btn btn-primary"
                    href={monthlyHref}
                    data-shipsite-checkout
                    data-shipsite-cta="checkout"
                    data-shipsite-offer={CHECKOUT_OFFER}
                    data-shipsite-moment="pricing"
                    data-product="monthly"
                    onClick={(event) => onCheckoutClick(event, CHECKOUT_MONTHLY_PERIOD, monthlyPlan, monthlyAmount)}
                  >
                    Upgrade to Pro — {monthlyPrice}/{monthlyInterval}
                  </a>
                </PlanCard>

                <PlanCard
                  tierId="pro-yearly"
                  recommended
                  paywall
                  moment="pricing"
                  offer={CHECKOUT_OFFER}
                  variant={variantTag}
                >
                  <span className="tier-flag">Best value</span>
                  <h3>Pro Yearly</h3>
                  <p className="price">
                    {yearlyPrice}
                    <span className="per"> / {yearlyInterval}</span>
                  </p>
                  <p className="tier-note">Billed once a year — about {yearlyPerMonth}/month</p>
                  <ul>
                    <li>Unlimited compressions</li>
                    <li>Up to 10 videos in one run</li>
                    <li>Sources up to 4K and 30 minutes</li>
                    <li>Exact custom target size</li>
                    <li>No watermark</li>
                    <li>Priority email support</li>
                  </ul>
                  <a
                    className="btn btn-primary"
                    href={yearlyHref}
                    data-shipsite-checkout
                    data-shipsite-cta="checkout"
                    data-shipsite-offer={CHECKOUT_OFFER}
                    data-shipsite-moment="pricing"
                    data-product="annual"
                    onClick={(event) => onCheckoutClick(event, CHECKOUT_YEARLY_PERIOD, yearlyPlan, yearlyAmount)}
                  >
                    Upgrade to Pro — {yearlyPrice}/{yearlyInterval}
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
