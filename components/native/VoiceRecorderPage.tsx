import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { proPriceLine, renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import VoiceRecorderTool from "../tool/VoiceRecorderTool";
import type { NativeRouteProps } from "./registry";

// The Voice Recorder page's job: the second tool of the matrix, on its own
// route with its own title and meta, recording audio locally in the browser.
export default function VoiceRecorderPage({ content, config, route }: NativeRouteProps) {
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

          <section className="recorder-panel" aria-label="Voice recorder">
            <VoiceRecorderTool />
          </section>

          <p className="recorder-capabilities">
            Your take plays back in the page, with its duration and waveform shown as you record, and downloads
            as MP3, WAV or WebM — all three are converted on your device, so nothing is uploaded. The latest take
            is saved locally and comes back after a refresh. If the microphone is blocked, allow it for this site
            in your browser settings and press record again; if the browser cannot record audio at all, the page
            says so. No signup, no limit on how many takes you record or how long they run — the Voice Recorder
            is part of the Free tier. {proPriceLine()} Pro only raises the video compressor's allowance; recording
            stays free.
          </p>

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
