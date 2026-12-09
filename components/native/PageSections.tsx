import type { PageContent } from "../../lib/content";
import { renderCopy } from "../../lib/copy";

/**
 * Generic section renderer for authored content pages: one band per
 * content section, with linked items, steps, tables and figures handled
 * the same way the home page handles them.
 */
export default function PageSections({ sections }: { sections: PageContent["sections"] }) {
  return (
    <div className="wrap">
      {sections.map((section) => (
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
          {section.table?.rows?.length ? (
            <div className="preset-table-wrap">
              <table className="preset-table">
                <caption>{section.table.caption ?? section.title}</caption>
                <thead>
                  <tr>
                    {(section.table.columns ?? ["App", "Suggested target", "Where the figure was checked"]).map((col, i) => (
                      <th key={i} scope="col">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {section.table.rows.map((row, i) => (
                    <tr key={i}>
                      {row.cells.map((cell, j) => (
                        <td key={j}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {section.image ? (
            <figure className="fig">
              <img src={section.image.src} alt={section.image.alt} />
            </figure>
          ) : null}
        </section>
      ))}
    </div>
  );
}
