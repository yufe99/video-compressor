import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { renderCopy } from "../../lib/copy";
import type { NativeRouteProps } from "./registry";

// Legal reading pages (privacy, terms, refunds) share one anatomy: a page
// head, the sections in the copy's order, and a way back to the tool. Each
// page renders its own copy; nothing here is shared between different kinds
// of page.
export default function LegalPage({ content, config, route }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const { h1, heroText, sections } = content;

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
          </header>

          {sections.map((section) => (
            <section key={section.id} className="section">
              <div className="wrap">
                <h2>{section.title}</h2>
                {section.body ? <p>{renderCopy(section.body)}</p> : null}
                {section.items?.map((item) => (
                  <div key={item.title} className="prose-item">
                    <h3>{item.title}</h3>
                    <p>{renderCopy(item.body)}</p>
                  </div>
                ))}
                {section.steps?.map((step, i) => (
                  <div key={step.title} className="prose-item">
                    <h3>
                      {i + 1}. {step.title}
                    </h3>
                    <p>{renderCopy(step.body)}</p>
                  </div>
                ))}
                {section.table ? (
                  <figure className="evidence-table">
                    <figcaption>{section.table.caption}</figcaption>
                    <table>
                      <thead>
                        <tr>
                          {section.table.columns.map((col) => (
                            <th key={col}>{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {section.table.rows.map((row) => (
                          <tr key={row.recordKey ?? row.cells.join()}>
                            {row.cells.map((cell, i) => (
                              <td key={i}>{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {section.table.lastCheckedAt ? (
                      <p className="evidence-table__checked">
                        Read{" "}
                        <time dateTime={section.table.lastCheckedAt}>
                          {section.table.lastCheckedAt}
                        </time>
                        .
                      </p>
                    ) : null}
                  </figure>
                ) : null}
              </div>
            </section>
          ))}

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
