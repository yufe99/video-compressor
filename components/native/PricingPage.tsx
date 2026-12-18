"use client";

import { useEffect, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import { track } from "../../lib/shipsite-events";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plans add, in the contract's own numbers. Checkout is live
// (Waffo production since 2026-12-14): the paid buttons always carry the real
// purchase price, stay disabled until /api/pay/status confirms readiness,
// then POST /api/waffo/checkout (sign-in required) and go to Waffo.

// The prices below are the ones content/pricing.json publishes, its
// schema.org offers repeat, and the Waffo products charge: Pro Monthly
// $4.99 a month, Pro Yearly $39 a year (about $3.25 a month).
// Change them in all places together.
const TIER_FREE = "free";
const TIER_PRO = "pro";
const TIER_PRO_ANNUAL = "pro-annual";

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
    <article className={`tier${recommended ? " recommended" : ""}`} data-shipsite-plan={tierId}>
      {recommended ? <p className="tier-flag">Best value — save 35%</p> : null}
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
  const [payReady, setPayReady] = useState(false);
  const [payTest, setPayTest] = useState(false);
  const [busy, setBusy] = useState("");
  const [currentPlan, setCurrentPlan] = useState("");
  const [currentTier, setCurrentTier] = useState("");
  const [proUntil, setProUntil] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    fetch("/api/pay/status").then((r) => r.json()).then((d) => { setPayReady(Boolean(d.ready)); setPayTest(Boolean(d.test_mode)); }).catch(() => {});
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
  async function upgrade(plan: string) {
    setBusy(plan);
    try {
      const r = await fetch("/api/waffo/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan }) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { window.location.href = "/api/auth/google/start?returnTo=/pricing/"; return; }
      if (d.checkout_url) { window.location.href = d.checkout_url; return; }
      setNotice("Payments are being activated — please try again soon.");
    } catch { setNotice("Payments are being activated — please try again soon."); }
    setBusy("");
  }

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
        track("price_view", { tiers: `${TIER_FREE},${TIER_PRO},${TIER_PRO_ANNUAL}` });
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

                <PlanCard tierId={TIER_PRO} recommended={false}>
                  <h3>Pro Monthly</h3>
                  <p className="price">
                    $4.99
                    <span className="per"> / month</span>
                  </p>
                  <p className="tier-note">For people sending clips every week</p>
                  <ul>
                    <li>200 compressions a month</li>
                    <li>Up to 5 videos in one run</li>
                    <li>Sources up to 4K and 15 minutes</li>
                    <li>Exact custom target size</li>
                    <li>No watermark</li>
                    <li>Priority email support</li>
                  </ul>
                  <button type="button" className="btn btn-primary" disabled={!payReady || busy !== "" || currentPlan === "pro"} onClick={() => upgrade("monthly")}>
                    {currentTier === "monthly" ? "Current plan: Pro Monthly" : currentTier === "yearly" ? "Current plan: Pro Yearly" : payTest ? "Test checkout — $4.99/mo" : "Upgrade to Pro — $4.99/mo"}
                  </button>
                </PlanCard>

                <PlanCard tierId={TIER_PRO_ANNUAL} recommended>
                  <h3>Pro Yearly</h3>
                  <p className="price">
                    $39
                    <span className="per"> / year</span>
                  </p>
                  <p className="tier-note">
                    {s.pricingBilledYearly} — works out at $3.25 a month (
                    {s.pricingSave})
                  </p>
                  <p className="tier-note">For people who will use it all year</p>
                  <ul>
                    <li>Unlimited compressions</li>
                    <li>Up to 10 videos in one run</li>
                    <li>Sources up to 4K and 30 minutes</li>
                    <li>Exact custom target size</li>
                    <li>No watermark</li>
                    <li>Priority email support</li>
                  </ul>
                  <button type="button" className="btn btn-primary" disabled={!payReady || busy !== "" || currentTier === "yearly"} onClick={() => upgrade("yearly")}>
                    {currentTier === "yearly" ? "Current plan: Pro Yearly" : payTest ? "Test checkout — $39/yr" : "Upgrade to Pro — $39/yr"}
                  </button>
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
