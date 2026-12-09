import ToolBench from "../tool/ToolBench";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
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
  const { h1, heroText, ctas, sections, faq } = content;

  return (
    <>
      <a className="skip-link" href="#main">
        {s.skipLink}
      </a>
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="opening" id="opening">
          <div className="wrap opening-row">
            <div>
              <h1>{h1}</h1>
              <p className="lede">{renderCopy(heroText)}</p>
              <p className="opening-links">
                {ctas.map((cta, i) => (
                  <span key={i}>
                    {i > 0 ? " " : null}
                    <a
                      href={cta.href}
                      className={cta.primary ? "opening-link-primary" : undefined}
                    >
                      {cta.label}
                    </a>
                  </span>
                ))}
              </p>
            </div>
            <img
              className="hero-photo"
              src="/images/home-bench-hero.png"
              alt="A person holding a smartphone upright, filming a short clip in a bright room."
            />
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
            if (section.id === "tool-matrix") {
              return (
                <section className="band" key={section.id}>
                  <h2>{section.title}</h2>
                  <p className="lead">{renderCopy(section.body)}</p>
                  <div className="tool-matrix">
                    {section.items?.map((item) => (
                      <figure key={item.title}>
                        <h3>{item.url ? <a href={item.url}>{item.title}</a> : item.title}</h3>
                        <p>{renderCopy(item.body)}</p>
                      </figure>
                    ))}
                  </div>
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
