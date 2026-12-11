import type { NativeRouteProps } from "./registry";
import type { SiteConfig } from "@/lib/site-config";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { VoiceRecorderTool } from "./tools/VoiceRecorderTool";
import { renderSections, faqOf, pageText } from "./sections";
import { uiStringsFor } from "@/lib/ui-strings";
import type { UiStrings } from "@/lib/ui-strings";

// The Voice Recorder page: the recorder tool is the first screen's subject,
// the reading sections below carry what stays on the device and the export
// formats.

export default function VoiceRecorderPage({ route, content, config }: NativeRouteProps) {
  const site = config as unknown as SiteConfig;
  const strings: UiStrings = uiStringsFor(site.language ?? "en");
  const faq = faqOf(content);
  return (
    <>
      <SiteHeader config={site} path={route.path} strings={strings} />
      <main id="main">
        <h1 className="ss-page-h1">{pageText(content, "h1")}</h1>
        <p className="ss-page-lede">{pageText(content, "heroText")}</p>
        <div className="ss-tool-wrap">
          <VoiceRecorderTool strings={strings} locale={site.language ?? "en"} />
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
      <SiteFooter config={site} strings={strings} />
    </>
  );
}
