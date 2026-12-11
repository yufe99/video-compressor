import type { NativeRouteProps } from "./registry";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { renderSections, sectionsOf, faqOf, pageText } from "./sections";
import { uiStringsFor } from "@/lib/ui-strings";
import type { UiStrings } from "@/lib/ui-strings";

// The pricing page: the free row beside the paid rows (Pro and Studio, each
// in monthly and yearly billing). Nothing is buyable yet, so the paid rows
// show "Coming soon"; the comparison table and the billing FAQ follow.

export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const strings: UiStrings = uiStringsFor(config.language ?? "en");
  const sections = sectionsOf(content);
  const plans = sections.find((s) => s.id === "plans");
  const others = sections.filter((s) => s.id !== "plans");
  const faq = faqOf(content);
  return (
    <>
      <SiteHeader config={config} path={route.path} strings={strings} />
      <main id="main">
        <h1 className="ss-page-h1">{pageText(content, "h1")}</h1>
        <p className="ss-page-lede">{pageText(content, "heroText")}</p>

        {plans && (
          <section className="ss-section ss-pricing-plans" aria-labelledby="plans-heading">
            <h2 id="plans-heading">{plans.title}</h2>
            <p className="ss-section-body">{plans.body}</p>
            <div className="ss-tier-grid">
              {plans.items?.map((item) => {
                const isPaid = /pro|studio/i.test(item.title);
                return (
                  <article className="ss-tier" key={item.title}>
                    <h3 className="ss-tier-name">{item.title}</h3>
                    <p className="ss-tier-body">{item.body}</p>
                    {isPaid ? (
                      <button type="button" className="btn btn-primary ss-tier-buy" disabled>
                        {strings.pricingComingSoon}
                      </button>
                    ) : (
                      <a className="btn btn-secondary ss-tier-buy" href="/">
                        {strings.pricingTryFree}
                      </a>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {others.map((section) => renderSections({ ...content, sections: [section] }))}
        {faq.length > 0 && (
          <section className="ss-section ss-faq-section">
            <h2>{strings.faqHeading}</h2>
            <div className="ss-faq-list">
              {faq.map((item) => (
                <div className="ss-faq-item" key={item.question}>
                  <h3 className="ss-faq-question">{item.question}</h3>
                  <p className="ss-faq-answer">{item.answer}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
