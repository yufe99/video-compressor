import ToolBench from "../tool/ToolBench";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { PRO_PRICE_MONTHLY, PRO_PRICE_YEARLY, proPriceLine, renderCopy } from "../../lib/copy";
import { CHECKOUT_OFFER, checkoutHref } from "../../lib/checkout";
import { siteOrigin } from "../../lib/site-config";
import type { NativeRouteProps } from "./registry";
import type { PageSection } from "../../lib/content";

const FIGURES: Record<string, { src: string; alt: string }> = {
  "how-it-works": {
    src: "/images/home-how-it-works.png",
    alt: "A laptop open on a desk, playing a video clip.",
  },
  limitations: {
    src: "/images/home-free-plan-limits.png",
    alt: "A smartphone lying on a desk beside a closed laptop.",
  },
  "platform-presets": {
    src: "/images/home-platform-presets.png",
    alt: "A phone held in one hand, a short clip on its screen.",
  },
};

/** The two Pro purchase links: one offer (Pro) on either billing period, built by lib/checkout.ts. */
const PRO_PERIODS = [
  { period: "monthly" as const, label: `Upgrade to Pro — ${PRO_PRICE_MONTHLY}/month` },
  { period: "yearly" as const, label: `Upgrade to Pro — ${PRO_PRICE_YEARLY}/year` },
];

/** The funnel variant the purchase links carry (data-shipsite-variant), when the page content names one. */
function homeVariant(content: unknown): string | undefined {
  const purchase = (content as { purchase?: { variant?: unknown } } | null | undefined)?.purchase;
  const variant = typeof purchase?.variant === "string" ? purchase.variant.trim() : "";
  return variant || undefined;
}

function ProCheckout({ variant }: { variant?: string }) {
  return (
    <p className="pro-checkout">
      {PRO_PERIODS.map(({ period, label }, index) => (
        <span key={period}>
          {index ? " · " : null}
          <a
            href={checkoutHref(period)}
            data-shipsite-cta="checkout"
            data-shipsite-offer={CHECKOUT_OFFER}
            data-shipsite-period={period}
            {...(variant ? { "data-shipsite-variant": variant } : {})}
          >
            {label}
          </a>
        </span>
      ))}
    </p>
  );
}

function PresetTable({ section }: { section: PageSection }) {
  const rows = section.table?.rows ?? [];
  if (!rows.length) return null;
  const columns = section.table?.columns ?? ["App", "Suggested target", "Where the figure was checked"];
  return (
    <div className="preset-table-wrap">
      <table className="preset-table">
        <caption>{section.table?.caption ?? section.title}</caption>
        <thead>
          <tr>
            {columns.map((col, i) => (
              <th key={i} scope="col">{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.cells.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function HomePage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const variant = homeVariant(content);
  const { h1, heroText, sections, faq } = content;

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />
      <main id="main">
        {/* First screen is the tool: title, one-line promise, then the bench.
            No hero photo and no duplicate CTA pushing the tool below the fold. */}
        <section className="opening" id="opening">
          <div className="wrap">
            <h1>{h1}</h1>
            <p className="lede">{renderCopy(heroText)}</p>
          </div>
        </section>

        <section id="tool" aria-label="Video compressor">
          <div className="wrap">
            <ToolBench language={config.language} siteUrl={siteOrigin()} />
          </div>
        </section>

        <div className="wrap">
          {sections.map((section) => {
            if (section.id === "tool") {
              return (
                <section className="band" key={section.id}>
                  <h2>{section.title}</h2>
                  <p className="lead">{renderCopy(section.body)}</p>
                  {section.items?.length ? (
                    <ul className="blocks">
                      {section.items.map((item) => (
                        <li key={item.title}>
                          <h3>{item.url ? <a href={item.url}>{item.title}</a> : item.title}</h3>
                          <p>{renderCopy(item.body)}</p>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              );
            }
            if (section.id === "faq") {
              return (
                <section className="band" key={section.id} data-copy="faq">
                  <h2>{section.title}</h2>
                  <dl className="faq">
                    {(faq ?? []).map((item) => (
                      <div key={item.question}>
                        <dt>{item.question}</dt>
                        <dd>{renderCopy(item.answer)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              );
            }
            if (section.id === "video-to-audio") {
              return (
                <section className="band" key={section.id} id="video-to-audio">
                  <h2>{section.title}</h2>
                  <p className="lead">{renderCopy(section.body)}</p>
                  <p>
                    <a href="#tool">Compress or trim a video here</a>
                    {" · "}
                    <a href="https://videotoaudio.site" target="_blank" rel="noopener noreferrer">
                      videotoaudio.site — 视频转音频 / extract the audio track from a video
                    </a>
                  </p>
                </section>
              );
            }
            const figure = FIGURES[section.id];
            return (
              <section className="band" key={section.id}>
                {section.id === "start-now" ? (
                  <div className="closing">
                    <h2>{section.title}</h2>
                    <p>{renderCopy(section.body)}</p>
                    <a href="#tool">Compress my video now</a>
                    <ProCheckout variant={variant} />
                  </div>
                ) : (
                  <>
                    {section.id === "how-it-works" ? (
                      <>
                        <h2>{section.title}</h2>
                        <p className="lead">{renderCopy(section.body)}</p>
                        {section.steps?.length ? (
                          <ol className="steps">
                            {section.steps.map((step) => (
                              <li key={step.title}>
                                <h3>{step.title}</h3>
                                <p>{renderCopy(step.body)}</p>
                              </li>
                            ))}
                          </ol>
                        ) : null}
                        {figure ? (
                          <figure className="fig">
                            <img src={figure.src} alt={figure.alt} />
                          </figure>
                        ) : null}
                      </>
                    ) : section.id === "limitations" ? (
                      <div className="split">
                        <div>
                          <h2>{section.title}</h2>
                          <p className="lead">{renderCopy(section.body)}</p>
                          {section.items?.length ? (
                            <ul className="blocks four">
                              {section.items.map((item) => (
                                <li key={item.title}>
                                  <h3>{item.title}</h3>
                                  <p>{renderCopy(item.body)}</p>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          <p>{proPriceLine()}</p>
                          <ProCheckout variant={variant} />
                        </div>
                        {figure ? (
                          <figure className="fig">
                            <img src={figure.src} alt={figure.alt} />
                          </figure>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        <h2>{section.title}</h2>
                        <p className="lead">{renderCopy(section.body)}</p>
                        {section.items?.length ? (
                          <ul className="blocks">
                            {section.items.map((item) => (
                              <li key={item.title}>
                                <h3>{item.url ? <a href={item.url}>{item.title}</a> : item.title}</h3>
                                <p>{renderCopy(item.body)}</p>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <div className="split">
                          <PresetTable section={section} />
                          {figure ? (
                            <figure className="fig">
                              <img src={figure.src} alt={figure.alt} />
                            </figure>
                          ) : null}
                        </div>
                      </>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
