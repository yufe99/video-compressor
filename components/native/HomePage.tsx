import type { NativeRouteProps } from "./registry";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { CompressVideoTool } from "./tools/CompressVideoTool";
import { renderSections, faqOf, pageText } from "./sections";
import { uiStringsFor } from "@/lib/ui-strings";
import type { UiStrings } from "@/lib/ui-strings";

// The home: the tool is the first screen's subject. A tape-yellow band
// carries the two-line headline and one sentence, the slate bench card
// holds the compressor, and a quiet strip below offers the second tool of
// the matrix (the Voice Recorder) before the reading sections start.

export default function HomePage({ route, content, config }: NativeRouteProps) {
  const strings: UiStrings = uiStringsFor(config.language ?? "en");
  const faq = faqOf(content);
  return (
    <>
      <SiteHeader config={config} path={route.path} strings={strings} />
      <main id="main">
        <section className="ss-hero">
          <h1 className="ss-hero-title">{pageText(content, "h1")}</h1>
          <p className="ss-hero-sentence">{pageText(content, "heroText")}</p>
        </section>

        <div className="ss-tool-wrap">
          <CompressVideoTool strings={strings} locale={config.language ?? "en"} />
        </div>

        <section className="ss-second-tool" aria-labelledby="second-tool-heading">
          <h2 id="second-tool-heading" className="ss-second-tool-title">
            {strings.homeSecondToolTitle}
          </h2>
          <p className="ss-second-tool-body">
            {strings.homeSecondToolBody}{" "}
            <a className="ss-link" href="/voice-recorder/">
              {strings.homeSecondToolLink}
            </a>
          </p>
        </section>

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
