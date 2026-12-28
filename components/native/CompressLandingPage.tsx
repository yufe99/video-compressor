import ToolBench from "../tool/ToolBench";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import PageSections from "./PageSections";
import { renderCopy } from "../../lib/copy";
import { uiStringsFor } from "../../lib/ui-strings";
import { siteOrigin } from "../../lib/site-config";
import type { NativeRouteProps } from "./registry";

// Batch A SEO landing pages: same real compressor as the home page, preset
// to the target size the visitor searched for, plus scenario copy from
// content/*.json. Presets keep a safety margin under each platform limit.
const PRESETS: Record<string, { targetMb: number; resolution: "720" | "original" }> = {
  "/compress-video-to-5mb/": { targetMb: 4.5, resolution: "720" },
  "/compress-video-for-discord/": { targetMb: 19, resolution: "720" },
  "/compress-video-for-whatsapp/": { targetMb: 15, resolution: "720" },
  "/compress-video-for-email/": { targetMb: 22, resolution: "720" },
  "/compress-video-to-8mb/": { targetMb: 7.5, resolution: "original" },
  "/compress-video-to-10mb/": { targetMb: 9.5, resolution: "original" },
  "/compress-video-to-16mb/": { targetMb: 15.5, resolution: "original" },
  "/compress-video-to-20mb/": { targetMb: 19.5, resolution: "original" },
  "/compress-video-to-25mb/": { targetMb: 24, resolution: "original" },
  "/compress-video-to-30mb/": { targetMb: 29, resolution: "original" },
  "/online-video-compression-tool/": { targetMb: 10, resolution: "original" },
};

const SIBLINGS = [
  { label: "Online video compression tool", href: "/online-video-compression-tool/" },
  { label: "Compress video for Discord", href: "/compress-video-for-discord/" },
  { label: "Compress video for WhatsApp", href: "/compress-video-for-whatsapp/" },
  { label: "Compress video for email", href: "/compress-video-for-email/" },
  { label: "Compress video to 5MB", href: "/compress-video-to-5mb/" },
  { label: "Compress video to 8MB", href: "/compress-video-to-8mb/" },
  { label: "Compress video to 10MB", href: "/compress-video-to-10mb/" },
  { label: "Compress video to 16MB", href: "/compress-video-to-16mb/" },
  { label: "Compress video to 20MB", href: "/compress-video-to-20mb/" },
  { label: "Compress video to 25MB", href: "/compress-video-to-25mb/" },
  { label: "Compress video to 30MB", href: "/compress-video-to-30mb/" },
  { label: "MP4 Compressor", href: "/mp4-compressor/" },
  { label: "Video Size Limits", href: "/video-size-limits/" },
];

export default function CompressLandingPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, sections, faq } = content;
  const preset = PRESETS[route.path] ?? { targetMb: 10, resolution: "original" as const };
  // One short hint under the H1 keeps the upload area in the first screen
  // (320×568 and desktop); the authored hero paragraph is not stacked here.
  const hint = `Pick a video — it re-encodes to ${preset.targetMb}MB in your browser, nothing uploaded.`;

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />

      <main id="main" className="page">
        <div className="wrap">
          <header className="page-head page-head--tool">
            <h1>{h1}</h1>
            <p className="page-hint">{hint}</p>
          </header>

          <div id="tool">
            <ToolBench
              language={config.language}
              siteUrl={siteOrigin()}
              initialTargetMb={preset.targetMb}
              initialResolution={preset.resolution}
            />
          </div>

          {heroText ? <p className="tool-lead">{renderCopy(heroText)}</p> : null}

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
              <p>More ways to shrink a video:</p>
              <ul>
                {SIBLINGS.filter((link) => link.href !== route.path).map((link) => (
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
