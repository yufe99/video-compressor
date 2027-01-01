import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

// The video size limits page's job: the reference table of platform upload
// caps — Discord, WhatsApp, email, WeChat — with the home tool one
// click away.
//
// The copy document ends with the "back to the tool" section. That section is
// the page's closing call to action, so it is rendered in the closing band
// rather than a second time at the end of the article; every other section
// keeps the order it has in content/video-size-limits.json, and the shared
// renderer supplies the platform comparison table and the numbered steps.
const CLOSING_SECTION_ID = "back-home";

export default function VideoSizeLimitsPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, ctas, sections } = content;

  const authored = sections ?? [];
  const closing = authored.find((section) => section.id === CLOSING_SECTION_ID) ?? null;
  const articleSections = closing
    ? authored.filter((section) => section.id !== CLOSING_SECTION_ID)
    : authored;
  // The first item with a link is the primary call to action; the rest stay
  // as supporting links to the preset and format pages.
  const closingItems = closing?.items ?? [];
  const closingCta = closingItems.find((item) => Boolean(item.url)) ?? null;
  const closingLinks = closingCta ? closingItems.filter((item) => item !== closingCta) : closingItems;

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

          <PageSections sections={articleSections} />

          <section className="closing-band" aria-labelledby="back-to-tool">
            <div className="wrap closing-band__inner">
              {closing ? (
                <>
                  <h2 id="back-to-tool">{closing.title}</h2>
                  <p>{renderCopy(closing.body)}</p>
                  <p>
                    需要更小的文件？打开 <a href="/compress-video-to-10mb/">compress video to 10mb</a> 预设页，目标大小已经填好。
                  </p>
                  {closingCta ? (
                    <p>
                      <a className="btn btn--primary" href={closingCta.url}>
                        {closingCta.title}
                      </a>
                    </p>
                  ) : null}
                  {closingLinks.length ? (
                    <ul className="blocks">
                      {closingLinks.map((item) => (
                        <li key={item.title}>
                          <h3>{item.url ? <a href={item.url}>{item.title}</a> : item.title}</h3>
                          <p>{renderCopy(item.body)}</p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : (
                <p>
                  {s.backToTool} —{" "}
                  <a className="btn btn--primary" href="/">
                    {s.pricingFreeCta}
                  </a>
                </p>
              )}
            </div>
          </section>
        </div>
      </main>

      <SiteFooter config={config} />
    </>
  );
}
