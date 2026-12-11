import type { CSSProperties } from "react";
import { Points, pointColumns } from "../Layout";
import { renderCopy } from "@/lib/copy";

export type SectionContent = {
  id: string;
  title: string;
  body?: string;
  items?: { title: string; body: string }[];
  steps?: { title: string; body: string }[];
  table?: {
    caption?: string;
    columns: string[];
    rows: { cells: string[] }[];
    lastCheckedAt?: string;
  };
  image?: { src: string; alt: string; credit?: string; sourceUrl?: string };
};

export type FaqItem = { question: string; answer: string };

/** Read a page's content (a Record from the content layer) safely. */
export function sectionsOf(content: Record<string, unknown>): SectionContent[] {
  return ((content.sections as SectionContent[]) ?? []) as SectionContent[];
}

export function faqOf(content: Record<string, unknown>): FaqItem[] {
  return ((content.faq as FaqItem[]) ?? []) as FaqItem[];
}

export function pageText(content: Record<string, unknown>, key: string): React.ReactNode {
  const value = content[key];
  return typeof value === "string" ? renderCopy(value) : null;
}

/** One content section from a page's approved copy, rendered in the copy's
 * order. Items become points, steps become a plainly numbered list, a table
 * becomes a real table with its check date said once beside it, an image
 * becomes a figure set to the column's width. */
export function renderSections(
  content: Record<string, unknown>,
  opts?: { headingLevel?: 2 | 3 },
): React.ReactNode {
  const sections = sectionsOf(content);
  return sections.map((section) => {
    let inner: React.ReactNode = null;

    if (section.items?.length) {
      const items = section.items;
      inner = (
        <div className="ss-set">
          <ul className="ss-points" data-columns={String(pointColumns(items.length))}>
            {items.map((item, index) => (
              <li key={item.title ?? index}>
                <div className="ss-point">
                  {item.title ? <strong className="ss-point-title">{item.title}</strong> : null}
                  <span>{renderCopy(item.body)}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      );
    } else if (section.steps?.length) {
      inner = (
        <ol className="site-steps">
          {section.steps.map((step) => (
            <li key={step.title}>
              <h4>{step.title}</h4>
              <p>{renderCopy(step.body)}</p>
            </li>
          ))}
        </ol>
      );
    } else if (section.table) {
      const table = section.table;
      inner = (
        <div className="site-table-wrap">
          {table.caption ? <p className="site-table-caption">{table.caption}</p> : null}
          <table className="site-table">
            <thead>
              <tr>
                {table.columns.map((column) => (
                  <th key={column} scope="col">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.cells.map((cell, cellIndex) => (
                    <td key={cellIndex}>{renderCopy(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {table.lastCheckedAt ? (
            <p className="site-table-date">
              Checked <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time>.
            </p>
          ) : null}
        </div>
      );
    } else if (section.image) {
      inner = (
        <figure className="site-figure">
          <img src={section.image.src} alt={section.image.alt} loading="lazy" />
          {section.image.credit ? (
            <figcaption>
              {section.image.credit}
              {section.image.sourceUrl ? (
                <>
                  {" ﾷ "}
                  <a href={section.image.sourceUrl}>source</a>
                </>
              ) : null}
            </figcaption>
          ) : null}
        </figure>
      );
    }

    return (
      <section key={section.id} id={section.id}>
        <h2 className="site-section-title">{section.title}</h2>
        {section.body ? <p className="site-section-body">{renderCopy(section.body)}</p> : null}
        {inner}
      </section>
    );
  });
}

/** A plain linked paragraph, for copy that carries links in square brackets
 * like "the [MP4 compressor](/mp4-compressor/) page". */
export function linkedParagraph(text: string): React.ReactNode {
  const parts = text.split(/\[([^\]]+)\]\(([^)]+)\)/g);
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < parts.length; i += 3) {
    nodes.push(parts[i]);
    if (parts[i + 1] !== undefined) {
      nodes.push(
        <a key={i + 1} href={parts[i + 2]}>{parts[i + 1]}</a>,
      );
    }
  }
  return <>{nodes}</>;
}

export const sectionStyle: CSSProperties = {};
