"use client";

import { useEffect, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import { track } from "../../lib/shipsite-events";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plans add, in the contract's own numbers. Checkout is live: each
// on-sale tier links straight to /api/pay/checkout?plan=<tier>, which signs
// the visitor in (if needed) and starts payment.

// The prices below are the ones content/pricing.json publishes, its
// schema.org offers repeat, and the Waffo products charge: Free at $0, and
// Pro at $9 a month or $90 a year — one Pro plan with two billing options.
// Change them in all places together.
const TIER_FREE = "free";
const TIER_PRO = "pro";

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
              {currentPlan === "pro" ? <p role="status"><strong>Current plan: Pro{currentTier === "yearly" ? " — unlimited compressions, billed yearly" : " — 200 compressions a month, billed monthly"}</strong>{proUntil ? ` — active until ${new Date(proUntil).toLocaleDateString()}` : ""}.</p> : null}
              {notice ? <p role="status">{notice}</p> : null}
              {plans?.body ? <p>{renderCopy(plans.body)}</p> : null}

              <div className="pricing-grid">
                <PlanCard tierId={TIER_FREE} recommended={false}>
                  <h3>Free</h3>
                  <p className="price">
                    $0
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

                <PlanCard tierId="pro" recommended>
                  <h3>Pro</h3>
                  <p className="tier-note">One Pro plan, two ways to pay — the same Pro features, billed monthly or once a year</p>
                  <ul>
                    <li>200 compressions a month billed monthly; unlimited billed yearly</li>
                    <li>Up to 5 videos in one run, 10 billed yearly</li>
                    <li>Sources up to 4K; clips up to 15 minutes, 30 billed yearly</li>
                    <li>Exact custom target size</li>
                    <li>No watermark</li>
                    <li>Priority email support</li>
                  </ul>
                  <div className="price-options">
                    <div className="price-option">
                      <p className="price">
                        $9
                        <span className="per">/month</span>
                      </p>
                      <p className="tier-note">Billed monthly, cancel anytime</p>
                      <a className="btn btn-primary" href="/api/pay/checkout?plan=monthly" data-shipsite-checkout data-product="monthly">
                        Upgrade to Pro — $9/month
                      </a>
                    </div>
                    <div className="price-option">
                      <p className="price">
                        $90
                        <span className="per">/year</span>
                      </p>
                      <p className="tier-note">Billed once a year, cancel anytime</p>
                      <a className="btn btn-primary" href="/api/pay/checkout?plan=annual" data-shipsite-checkout data-product="annual">
                        Upgrade to Pro — $90/year
                      </a>
                    </div>
                  </div>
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
