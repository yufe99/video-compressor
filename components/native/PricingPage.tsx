"use client";

import { useState } from "react";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import type { NativeRouteProps } from "./registry";

// The pricing page's job: a visitor who has hit the free allowance reads what
// the paid plans add, in the contract's own numbers. Paid plans are on sale
// now: each Pro card carries a buy control that opens checkout on the owner's
// payment platform, and only says so when that platform is connected.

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
      {recommended ? <p className="tier-flag">Recommended</p> : null}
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

  // Checkout state per plan: idle, connecting, or unavailable (the payment
  // platform is not connected on this Worker yet).
  const [checkout, setCheckout] = useState<
    Record<string, "idle" | "connecting" | "unavailable">
  >({});

  async function startCheckout(plan: string) {
    setCheckout((prev) => ({ ...prev, [plan]: "connecting" }));
    try {
      const status = await fetch("/api/pay/status");
      const data = status.ok ? await status.json() : null;
      if (!data || !data.keysBound) {
        setCheckout((prev) => ({ ...prev, [plan]: "unavailable" }));
        return;
      }
      const res = await fetch(`/api/pay/checkout?plan=${encodeURIComponent(plan)}`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      const body = res.ok ? await res.json() : null;
      if (body?.url) {
        window.location.href = body.url;
        return;
      }
      setCheckout((prev) => ({ ...prev, [plan]: "unavailable" }));
    } catch {
      setCheckout((prev) => ({ ...prev, [plan]: "unavailable" }));
    }
  }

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

          <section className="section" aria-labelledby="plans-heading">
            <div className="wrap">
              <h2 id="plans-heading">{s.pricingComparable}</h2>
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
                    <li>20 compressions a month</li>
                    <li>One file at a time</li>
                    <li>Sources up to 1080p and 5 minutes</li>
                    <li>Software encoder, in your browser</li>
                    <li>No watermark, no ads, nothing uploaded</li>
                  </ul>
                  <a className="btn btn-primary" href="/">
                    {s.pricingFreeCta}
                  </a>
                </PlanCard>

                <PlanCard tierId={TIER_PRO} recommended>
                  <h3>Pro</h3>
                  <p className="price">
                    $9
                    <span className="per"> / month</span>
                  </p>
                  <p className="tier-note">For people sending clips every week</p>
                  <ul>
                    <li>100 compressions a month</li>
                    <li>Up to 5 videos in one run</li>
                    <li>Sources up to 4K and 60 minutes</li>
                    <li>Hardware-accelerated encoder</li>
                    <li>Exact custom target size</li>
                  </ul>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-shipsite-checkout="true"
                    data-plan={TIER_PRO}
                    disabled={checkout[TIER_PRO] === "connecting"}
                    onClick={() => startCheckout(TIER_PRO)}
                  >
                    {checkout[TIER_PRO] === "unavailable"
                      ? s.paymentsNotConnected
                      : s.pricingPayMonthly}
                  </button>
                </PlanCard>

                <PlanCard tierId={TIER_PRO_ANNUAL} recommended={false}>
                  <h3>Pro</h3>
                  <p className="price">
                    $90
                    <span className="per"> / year</span>
                  </p>
                  <p className="tier-note">
                    {s.pricingBilledYearly} — works out at $7.50 a month (
                    {s.pricingSave})
                  </p>
                  <p className="tier-note">For people who will use it all year</p>
                  <ul>
                    <li>100 compressions a month</li>
                    <li>Up to 5 videos in one run</li>
                    <li>Sources up to 4K and 60 minutes</li>
                    <li>Hardware-accelerated encoder</li>
                    <li>Exact custom target size</li>
                  </ul>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-shipsite-checkout="true"
                    data-plan={TIER_PRO_ANNUAL}
                    disabled={checkout[TIER_PRO_ANNUAL] === "connecting"}
                    onClick={() => startCheckout(TIER_PRO_ANNUAL)}
                  >
                    {checkout[TIER_PRO_ANNUAL] === "unavailable"
                      ? s.paymentsNotConnected
                      : s.pricingPayYearly}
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
