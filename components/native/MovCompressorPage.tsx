import ToolBench from "../tool/ToolBench";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import { siteOrigin } from "../../lib/site-config";
import type { NativeRouteProps } from "./registry";

// The MOV compressor page is a tool page, not an article: the bench that
// re-encodes on the visitor's device is the first thing under the headline.
// Competitors write about the MOV format; this page takes the MOV itself.
//
// The tool is the same browser-local compressor the home page runs, seeded
// with a 16 MB / 720p starting point so a phone or camera clip lands in a
// size a chat app will send. MOV/QuickTime is accepted by the file picker
// and the drop zone (components/tool/CompressTool.tsx); the export is MP4.
const MOV_START = { targetMb: 16, resolution: "720" as const };

const SIBLINGS = [
  { label: "MP4 compressor", href: "/mp4-compressor/" },
  { label: "Compress video for Discord", href: "/compress-video-for-discord/" },
  { label: "Compress video for WhatsApp", href: "/compress-video-for-whatsapp/" },
  { label: "Compress video for email", href: "/compress-video-for-email/" },
  { label: "Video size limits", href: "/video-size-limits/" },
];

export default function MovCompressorPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, ctas, sections, faq } = content;
  // The FAQ band carries only its heading in the content file; it is
  // rendered once, below, from the `faq` items themselves.
  const bands = (sections ?? []).filter((section) => section.id !== "faq");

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

          <div id="tool">
            <ToolBench
              language={config.language}
              siteUrl={siteOrigin()}
              initialTargetMb={MOV_START.targetMb}
              initialResolution={MOV_START.resolution}
            />
          </div>

          <PageSections sections={bands} />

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
              <p>More ways to shrink a video:</p>
              <ul>
                {SIBLINGS.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
                <li>
                  <a href="/">Video Compressor home</a> · <a href="/pricing/">Pricing</a>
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
