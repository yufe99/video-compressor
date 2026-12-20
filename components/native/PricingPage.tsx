"use client";

import { useEffect, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import { track } from "../../lib/shipsite-events";
import pricingCatalog from "../../content/pricing.json";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plans add, in the contract's own numbers. Checkout is live: each
// on-sale tier links straight to /api/pay/checkout?plan=<tier>, which signs
// the visitor in (if needed) and starts payment. The click reports cta_click
// and checkout_start first, then the browser follows the href: a real
// navigation, never a front-end jump back to this page. There is no
// payments_not_connected state to read or show.

// The prices below are read from content/pricing.json — the same file its
// schema.org offers repeat and the Worker prices /api/pay/checkout from
// (monthly 4.99, annual 39.00). Edit the catalog, not this file; the
// literals here are only fallbacks for a plan the catalog does not carry.
const TIER_FREE = "free";
const TIER_PRO = "pro";
const FREE_PLAN_ID = "free";
const MONTHLY_PLAN_ID = "pro-monthly";
const YEARLY_PLAN_ID = "pro-yearly";
const CHECKOUT_MONTHLY_HREF = "/api/pay/checkout?plan=monthly";
const CHECKOUT_YEARLY_HREF = "/api/pay/checkout?plan=annual";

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

/** "$4.99", "$39", "$0": the catalog's own number, never a second price. */
function planPrice(plan: CatalogPlan | undefined, fallback: string): string {
  if (!plan || typeof plan.amount !== "number" || !Number.isFinite(plan.amount)) return fallback;
  return Number.isInteger(plan.amount) ? `${plan.amount}` : `${plan.amount.toFixed(2)}`;
}

/** "month", "year": the catalog's billing interval, or the page's own word. */
function planInterval(plan: CatalogPlan | undefined, fallback: string): string {
  const interval = typeof plan?.billingInterval === "string" ? plan.billingInterval.trim() : "";
  return interval || fallback;
}

/** The props both checkout events carry: the plan and the amount the server computes. */
function checkoutEventProps(plan: CatalogPlan | undefined, tier: string) {
  return {
    plan: plan?.checkoutPlan ?? tier,
    product: plan?.id ?? tier,
    amount_minor: plan?.amountMinor ?? 0,
    currency: plan?.currency ?? "USD",
    location: "pricing_page",
  };
}

/** A buy button's click: report cta_click and checkout_start, then let the
 * browser follow the href — a real navigation to /api/pay/checkout. A
 * modified click (new tab, download, middle button) is the browser's own
 * gesture and is not counted. */
function onCheckoutClick(event: React.MouseEvent<HTMLAnchorElement>, plan: CatalogPlan | undefined, tier: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  track("cta_click", { ...checkoutEventProps(plan, tier), cta: `pricing_${tier}` });
  track("checkout_start", checkoutEventProps(plan, tier));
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
  const monthlyPlan = planById(MONTHLY_PLAN_ID);
  const yearlyPlan = planById(YEARLY_PLAN_ID);
  const monthlyPrice = planPrice(monthlyPlan, "$4.99");
  const monthlyInterval = planInterval(monthlyPlan, "month");
  const yearlyPrice = planPrice(yearlyPlan, "$39");
  const yearlyInterval = planInterval(yearlyPlan, "year");
  const monthlyHref = monthlyPlan?.checkoutPath || CHECKOUT_MONTHLY_HREF;
  const yearlyHref = yearlyPlan?.checkoutPath || CHECKOUT_YEARLY_HREF;
  const yearlyPerMonth = yearlyPlan && Number.isFinite(yearlyPlan.amount) ? `${(yearlyPlan.amount / 12).toFixed(2)}` : "$3.25";
  const [currentPlan, setCurrentPlan] = useState("");
  const [currentTier, setCurrentTier] = useState("");
  const [proUntil, setProUntil] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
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
              {currentPlan === "pro" ? <p role="status"><strong>Current plan: {currentTier === "yearly" ? "Pro Yearly — unlimited compressions" : "Pro Monthly — 200 compressions a month"}</strong>{proUntil ? ` — active until ${new Date(proUntil).toLocaleDateString()}` : ""}.</p> : null}
              {notice ? <p role="status">{notice}</p> : null}
              {plans?.body ? <p>{renderCopy(plans.body)}</p> : null}

              <div className="pricing-grid">
                <PlanCard tierId={TIER_FREE} recommended={false}>
                  <h3>Free</h3>
                  <p className="price">
                    {planPrice(freePlan, "$0")}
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

                <PlanCard tierId="pro-monthly" recommended={false}>
                  <h3>{monthlyPlan?.name ?? "Pro Monthly"}</h3>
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
                    data-product="monthly"
                    onClick={(event) => onCheckoutClick(event, monthlyPlan, "pro-monthly")}
                  >
                    Upgrade to Pro — {monthlyPrice}/{monthlyInterval}
                  </a>
                </PlanCard>

                <PlanCard tierId="pro-yearly" recommended>
                  <span className="tier-flag">Best value</span>
                  <h3>{yearlyPlan?.name ?? "Pro Yearly"}</h3>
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
                    data-product="annual"
                    onClick={(event) => onCheckoutClick(event, yearlyPlan, "pro-yearly")}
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
