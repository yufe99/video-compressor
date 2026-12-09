import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

// The 25MB variant page's job: answer the size-target search — a visitor who
// needs a clip under a 25MB cap (an email attachment or a platform upload)
// lands here, reads why 25MB is the bar, and is pointed at the related pages.
export default function CompressVideoTo25MbPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, ctas, sections } = content;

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
            {ctas?.length ? (
              <div className="cta-row">
                {ctas.map((cta) => (
                  <a
                    key={cta.label}
                    href={cta.href}
                    className={cta.primary ? "btn btn--primary" : "btn"}
                  >
                    {cta.label}
                  </a>
                ))}
              </div>
            ) : null}
          </header>

          <PageSections sections={sections ?? []} />

          <section className="closing-band">
            <div className="wrap closing-band__inner">
              <p>
                {s.backToTool} —{" "}
                <a className="btn btn--primary" href="/">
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
