import type { ComponentType } from "react";
import type { PageContent, PageSection } from "../../lib/content";
import { renderCopy } from "../../lib/copy";

/**
 * Section renderer for authored content pages: one band per content section.
 *
 * Tool landing pages also author shapes a generic list or table flattens: the
 * unit comparison, the measured-vs-calculated export table (its last column is
 * a 实测/推算 badge), the ordered adjustment ladder, the FAQ block and the
 * closing tool-return block. Those render through the typed components below.
 * Every other section, on this page and on every other native page, keeps the
 * default markup unchanged.
 */

export type SectionKind =
  | "unit-comparison"
  | "measured-export"
  | "adjustment-ladder"
  | "faq"
  | "tool-return"
  | "default";

export type SectionProps = { section: PageSection };

// A content file's section ids are the only stable handle the renderer gets
// (PageSection carries no `type` field), so the new shapes are opt-in per id:
// no other page's sections change how they render.
const SECTION_KINDS: Record<string, SectionKind> = {
  "units-mb-vs-mib": "unit-comparison",
  "measured-export-25mb": "measured-export",
  "over-25mb-ladder": "adjustment-ladder",
  "faq-25mb": "faq",
  "back-to-tool-25mb": "tool-return",
};

export function sectionKindFor(section: PageSection): SectionKind {
  const direct = SECTION_KINDS[section.id];
  if (direct) return direct;
  // Shape fallback for the measured-vs-calculated table: its 标注 column labels
  // each row 实测 or 推算, which no other page's table carries.
  if ((section.table?.columns ?? []).includes("标注")) return "measured-export";
  return "default";
}

const BADGE_KIND: Record<string, "measured" | "estimated"> = {
  "实测": "measured",
  "推算": "estimated",
  measured: "measured",
  calculated: "estimated",
  estimated: "estimated",
};

function badgeKind(cell: string): "measured" | "estimated" | null {
  const value = cell.trim();
  return BADGE_KIND[value.toLowerCase()] ?? BADGE_KIND[value] ?? null;
}

/** Paragraph block plus the two unit readings, one card per figure. */
export function UnitComparisonSection({ section }: SectionProps) {
  return (
    <section className="band" id={section.id}>
      <h2>{section.title}</h2>
      <p className="lead">{renderCopy(section.body)}</p>
      {section.items?.length ? (
        <dl className="unit-compare">
          {section.items.map((item) => (
            <div key={item.title}>
              <dt>{item.title}</dt>
              <dd>{renderCopy(item.body)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** Comparison table whose 实测/推算 column renders as a visible badge. */
export function MeasuredExportSection({ section }: SectionProps) {
  const table = section.table;
  const columns = table?.columns ?? [];
  return (
    <section className="band" id={section.id}>
      <h2>{section.title}</h2>
      <p className="lead">{renderCopy(section.body)}</p>
      {table?.rows?.length ? (
        <div className="preset-table-wrap">
          <table className="preset-table compare-table">
            <caption>{table.caption ?? section.title}</caption>
            <thead>
              <tr>
                {columns.map((col, i) => (
                  <th key={i} scope="col">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, i) => {
                const badges = row.cells.map(badgeKind);
                const rowBadge = badges.find((badge) => badge) ?? null;
                return (
                  <tr key={i} data-badge={rowBadge ?? undefined}>
                    {row.cells.map((cell, j) => (
                      <td key={j} data-label={columns[j] ?? ""}>
                        {badges[j] ? <span className={`badge badge--${badges[j]}`}>{cell}</span> : cell}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {section.items?.length ? (
        <ul className="blocks">
          {section.items.map((item) => (
            <li key={item.title}>
              <h3>{item.title}</h3>
              <p>{renderCopy(item.body)}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The three-step ladder: an ordered list, numbered by the .steps counters. */
export function AdjustmentLadderSection({ section }: SectionProps) {
  return (
    <section className="band" id={section.id}>
      <h2>{section.title}</h2>
      <p className="lead">{renderCopy(section.body)}</p>
      {section.steps?.length ? (
        <ol className="steps ladder">
          {section.steps.map((step) => (
            <li key={step.title}>
              <h3>{step.title}</h3>
              <p>{renderCopy(step.body)}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** Question/answer block, rendered as the page's definition list. */
export function FaqSection({ section }: SectionProps) {
  return (
    <section className="band" id={section.id}>
      <h2>{section.title}</h2>
      {section.body ? <p className="lead">{renderCopy(section.body)}</p> : null}
      {section.items?.length ? (
        <dl className="faq">
          {section.items.map((item) => (
            <div key={item.title}>
              <dt>{item.title}</dt>
              <dd>{renderCopy(item.body)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** Closing block that sends the reader back to the tool at the top of the page. */
export function ToolReturnSection({ section }: SectionProps) {
  const items = section.items ?? [];
  const primary = items.find((item) => item.url?.startsWith("#")) ?? null;
  const links = primary ? items.filter((item) => item !== primary) : items;
  return (
    <section className="band tool-return" id={section.id}>
      <h2>{section.title}</h2>
      <p className="lead">{renderCopy(section.body)}</p>
      {primary ? (
        <p className="tool-return-action">
          <a className="btn btn--primary" href={primary.url}>
            {primary.title}
          </a>
        </p>
      ) : null}
      {links.length ? (
        <ul className="blocks">
          {links.map((item) => (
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

/** The original markup, unchanged: items, steps, table, figure. */
export function DefaultSection({ section }: SectionProps) {
  return (
    <section className="band" id={section.id}>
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
  );
}

export const sectionRenderers: Record<SectionKind, ComponentType<SectionProps>> = {
  "unit-comparison": UnitComparisonSection,
  "measured-export": MeasuredExportSection,
  "adjustment-ladder": AdjustmentLadderSection,
  faq: FaqSection,
  "tool-return": ToolReturnSection,
  default: DefaultSection,
};

export default function PageSections({ sections }: { sections: PageContent["sections"] }) {
  return (
    <div className="wrap">
      {sections.map((section) => {
        const Renderer = sectionRenderers[sectionKindFor(section)] ?? DefaultSection;
        return <Renderer key={section.id} section={section} />;
      })}
    </div>
  );
}
