import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

// The GitHub repos page's job: a content reference of open-source AI lyric
// video generator repos — what each does, languages and lyric formats, how to
// pick and run one — then hand the visitor's large MP4 exports to the site's
// own compressors. Same header, footer, type and section components as the
// /video-size-limits/ family; no tool, no sign-in, no price.
export default function AiLyricVideoGeneratorGithubPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, ctas, sections, faq } = content;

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

          {faq?.length ? (
            <section className="band" data-copy="faq">
              <h2>Frequently asked questions</h2>
              <dl className="faq">
                {faq.map((item) => (
                  <div key={item.question}>
                    <dt>{item.question}</dt>
                    <dd>{renderCopy(item.answer)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <section className="closing-band">
            <div className="wrap closing-band__inner">
              <p>{s.backToTool} —{" "}
                <a className="btn btn--primary" href="/">
                  {s.pricingFreeCta}
                </a>
              </p>
              <p>Where these exports go next:</p>
              <ul>
                <li>
                  <a href="/compress-video-for-email/">Compress video for email</a>
                </li>
                <li>
                  <a href="/compress-video-for-whatsapp/">Compress video for WhatsApp</a>
                </li>
              </ul>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter config={config} />
    </>
  );
}
