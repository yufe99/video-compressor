import type { NativeRouteProps } from "./registry";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CompressVideoTool } from "./tools/CompressVideoTool";
import { renderSections, faqOf, pageText } from "./sections";
import { uiStringsFor } from "@/lib/ui-strings";
import type { UiStrings } from "@/lib/ui-strings";

// The MP4 compressor page: the same tool, opened in target-size mode with a
// 25 MB default, because this page's visitor arrives with a number in mind
// ("under 25 MB for Discord"). The reading sections below carry the MP4
// container story and the platform presets.

export default function Mp4CompressorPage({ route, content, config }: NativeRouteProps) {
  const strings: UiStrings = uiStringsFor(config.language ?? "en");
  const faq = faqOf(content);
  return (
    <>
      <SiteHeader config={config} path={route.path} strings={strings} />
      <main id="main">
        <h1 className="ss-page-h1">{pageText(content, "h1")}</h1>
        <p className="ss-page-lede">{pageText(content, "heroText")}</p>
        <div className="ss-tool-wrap">
          <CompressVideoTool
            strings={strings}
            locale={config.language ?? "en"}
            defaultMode="target"
          />
        </div>
        {renderSections(content)}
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
