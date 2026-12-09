import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

// The MP4 compressor page's job: take the visitor who wants the MP4 format
// explained — container, codecs, exact-size workflow — and hand them back to
// the tool on the home page.
export default function Mp4CompressorPage({ content, config, route }: NativeRouteProps) {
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
