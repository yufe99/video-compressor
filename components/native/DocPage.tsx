import type { NativeRouteProps } from "./registry";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { renderSections, sectionsOf, faqOf, pageText } from "./sections";
import { renderCopy } from "@/lib/copy";
import { uiStringsFor } from "@/lib/ui-strings";
import type { ReactNode } from "react";

// The shared shell for the site's reading pages: header, the page's own
// h1 and lede, the approved sections in their array order, the FAQ, the
// footer. Each page composes its own tool or table inside `before` /
// `after`; the shell never reorders the content's sections.

export function DocPage({
  route,
  content,
  config,
  before,
  after,
  faqHeading,
}: {
  route: NativeRouteProps["route"];
  content: NativeRouteProps["content"];
  config: NativeRouteProps["config"];
  before?: ReactNode;
  after?: ReactNode;
  faqHeading?: string;
}) {
  const strings = uiStringsFor(config.language ?? "en");
  const faq = faqOf(content);
  return (
    <>
      <SiteHeader config={config} path={route.path} strings={strings} />
      <main id="main">
        {before}
        <h1 className="ss-page-h1">{pageText(content, "h1")}</h1>
        <p className="ss-page-lede">{pageText(content, "heroText")}</p>
        {renderSections(content)}
        {faq.length > 0 && (
          <section className="ss-section ss-faq-section">
            <h2>{faqHeading ?? strings.faqHeading}</h2>
            <div className="ss-faq-list">
              {faq.map((item) => (
                <div className="ss-faq-item" key={item.question}>
                  <h3 className="ss-faq-question">{item.question}</h3>
                  <p className="ss-faq-answer">{renderCopy(item.answer)}</p>
                </div>
              ))}
            </div>
          </section>
        )}
        {after}
      </main>
      <SiteFooter config={config} strings={strings} />
    </>
  );
}
