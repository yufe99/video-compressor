import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import type { NativeRouteProps } from "./registry";

// The video size limits guide: a visitor lands here to check the cap a
// platform applies before they send. The chart of limits comes first, then
// how to get under it, how to measure a file's size, and where each number
// comes from — same family as the pricing and contact pages.
export default function VideoSizeLimitsPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const ctas = content.ctas ?? [];

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />

      <main id="main" className="page">
        <div className="wrap">
          <header className="page-head">
            <h1>{content.h1}</h1>
            <p className="lede">{renderCopy(content.heroText)}</p>
          </header>

          <section className="section section-tight" aria-label="Start here">
            <div className="wrap">
              {ctas.map((cta) => (
                <a
                  key={cta.label}
                  className={cta.primary ? "btn btn--primary" : "btn"}
                  href={cta.href === "/mp4-compressor/" ? "/" : cta.href}
                >
                  {cta.label}
                </a>
              ))}
            </div>
          </section>

          {content.sections.map((section) => (
            <section key={section.id} className="section" id={section.id}>
              <div className="wrap">
                <h2>{section.title}</h2>
                {section.body ? <p>{renderCopy(section.body)}</p> : null}
                {section.items?.map((item) => (
                  <div key={item.title} className="prose-item">
                    <h3>{item.title}</h3>
                    <p>{renderCopy(item.body)}</p>
                  </div>
                ))}
                {section.steps?.map((step, i) => (
                  <div key={step.title} className="prose-item">
                    <h3>
                      {i + 1}. {step.title}
                    </h3>
                    <p>{renderCopy(step.body)}</p>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {content.faq?.length ? (
            <section className="section" id="faq">
              <div className="wrap">
                <h2>FAQ</h2>
                <div className="faq">
                  {content.faq.map((item) => (
                    <details key={item.question} open>
                      <summary>{item.question}</summary>
                      <p>{renderCopy(item.answer)}</p>
                    </details>
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          <section className="closing-band">
            <div className="wrap closing-band__inner">
              <p>
                {s.backToTool} —{" "}
                <a className="btn btn--primary" href="/">
                  {s.pricingFreeCta}
                </a>
              </p>
              <p>
                Over the free tier's ceiling?{" "}
                <a href="/pricing/">Compare the plans</a> for a higher source
                limit and an exact custom target size.
              </p>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter config={config} />
    </>
  );
}
