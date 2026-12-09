// The page's layout primitives (Shipsite's starter; the site's engineer owns the file once it is in the tree).
// Owner, 2026-12-04, on BPM Finder and Mashup Maker at 1440 ("这布局怎么又乱七八糟的…从根上优化一下"; "跟狗啃的一样"):
// pages hand-rolled their own containers and spacing, so one page carried two container widths and two left edges,
// a heading column beside three items, a lone card in a three-column grid, blocks glued to the next section, list
// dots above their titles and a second closing button. Owner, 2026-12-07, on mashup-maker.com at 1440 ("排版依旧存在
// 只排半边的问题…可以全局排查"): prose held to 72ch on the left of a 1200px container left the right half of 22 of 27
// pages empty; and the header nav filled its row until the account fell to a second line. Composed from these, a
// page cannot come out that way:
//
//   - Container: the one page container (--container, about 1200px). The header, the hero and the tool sit in it too.
//   - Section: one section of the page in that container, its heading on top and its parts stacked with the system's
//     spacing (--space-section between sections, --space-group between parts, --space-related inside one), so nothing
//     glues and every gap is the same. Its prose reads at 80ch (about 85-90 characters a line, 760-800px on an 18px
//     body; the owner, 2026-12-07: "pc上尽可能横向排满") and never leaves an empty half on a desktop:
//       - with an `aside` (a figure, a table, key numbers, a worked example), the prose and the aside share the
//         container's width;
//       - on a long read (three or more titled reading sections, no aside, no tool: INDEXED_PAGE), the prose keeps the
//         container's left and the page's "On this page" index (PageIndex.tsx, built from its section headings) sits
//         sticky beside it;
//       - otherwise a reading section (prose, lists, questions and nothing wide) is an 80ch column centred in the
//         container; Points, Cards, tables and the tool span the container.
//     Below 1024px every section is one column. `band` paints the section's own ground.
//   - Points: a list whose markers sit on the first line of their item, set in two or three columns across the
//     container (two or four items in two, three or more in three; one column on a phone).
//   - Cards: a grid that fills its rows: one card is a full row, four are two by two, never one alone in a row of three.
//   - Closing: the page's one closing section, one line and one action (the only echo of the tool's button).
//   - Header: the brand, at most four links and one second-level menu (Guides) in one row, the account and any plan
//     badge at its right; a phone gets one menu drawer. Footer: every inner page, in columns.
//
// The look is the site's: every value is one of its CSS variables (the fallbacks only keep a tree without them
// readable), and the rules sit in the components layer, so the site's own classes and utilities win.

import { Children, isValidElement } from "react";
import type { ReactNode } from "react";
import { PageIndex } from "./PageIndex";

/**
 * A page that reads long: three or more titled reading sections side by side in one parent, no aside and no tool.
 * Its sections keep the container's left at desktop width and PageIndex sits beside them; the same test in CSS and
 * in PageIndex, so the rail is reserved before any script runs.
 */
export const INDEXED_PAGE = ":has(> .ss-section[data-reading][aria-labelledby] ~ .ss-section[data-reading][aria-labelledby] ~ .ss-section[data-reading][aria-labelledby]):not(:has(.ss-body[data-aside], [data-operation]))";
const INDEXED_SECTIONS = `${INDEXED_PAGE} > :is(.ss-section[data-reading], .ss-section[data-reading] ~ .ss-section)`;

const RAIL = "grid-template-columns:minmax(0,80ch) minmax(20rem,1fr);column-gap:max(var(--space-group,32px),48px)";
const LAYOUT_CSS = `@layer theme, base, components, utilities;
@layer components {
.ss-container{box-sizing:border-box;width:100%;max-width:var(--container,1200px);margin-inline:auto;padding-inline:var(--gutter,clamp(16px,4vw,32px))}
.ss-section{padding-block:var(--space-section,clamp(56px,8vw,96px))}
.ss-section:not(.ss-band)+.ss-section:not(.ss-band){padding-block-start:0}
.ss-band{background:var(--surface-alt,var(--surface,transparent))}
.ss-section>.ss-container{display:flex;flex-direction:column;gap:var(--space-group,clamp(20px,3vw,32px))}
.ss-section[data-reading]>.ss-container{max-width:calc(80ch + 2 * var(--gutter,clamp(16px,4vw,32px)))}
.ss-head,.ss-flow,.ss-point{display:flex;flex-direction:column;gap:var(--space-related,12px);min-width:0}
.ss-head{max-width:880px}
.ss-head>*,.ss-flow>*,.ss-point>*{margin-block:0}
.ss-flow>p{max-width:80ch}
.ss-body{display:grid;gap:var(--space-group,clamp(20px,3vw,32px))}
.ss-points{list-style:none;margin:0;padding:0;display:grid;gap:var(--space-group,24px)}
.ss-points>li{display:grid;grid-template-columns:1.25em minmax(0,1fr);align-items:baseline}
.ss-points>li::before{content:"\\2022";color:var(--accent,currentColor);font-weight:700}
ol.ss-points{counter-reset:ss-point}
ol.ss-points>li{counter-increment:ss-point;grid-template-columns:1.75em minmax(0,1fr)}
ol.ss-points>li::before{content:counter(ss-point) "."}
.ss-point-title{font-weight:600}
.ss-cards{display:grid;gap:var(--space-group,24px);grid-template-columns:repeat(var(--ss-columns,1),minmax(0,1fr))}
.ss-cards[data-lone]>:last-child{grid-column:1/-1}
.ss-closing-action{display:flex;flex-wrap:wrap;gap:var(--space-related,12px)}
.ss-index{display:none}
.ss-index-label{margin:0 0 var(--space-related,12px);padding-inline-start:16px;font-size:.75rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted,inherit)}
.ss-index-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--space-related,12px);border-inline-start:1px solid var(--line,color-mix(in srgb,currentColor 18%,transparent))}
.ss-index-list a{display:block;margin-inline-start:-1px;padding:2px 0 2px 15px;border-inline-start:2px solid transparent;font-size:.9375rem;line-height:1.45;color:var(--text-muted,inherit);text-decoration:none;text-wrap:pretty}
.ss-index-list a:hover{color:var(--text,inherit);text-decoration:underline}
.ss-index-list a[aria-current]{border-inline-start-color:var(--accent,currentColor);color:var(--text,inherit);font-weight:600}
.ss-header{position:relative;z-index:20}
.ss-header-row{display:flex;flex-wrap:nowrap;align-items:center;gap:var(--space-group,24px);min-height:64px}
.ss-header-row>*{flex:none}
.ss-header-nav{display:flex;align-items:center;gap:clamp(16px,2vw,28px);margin-inline-start:auto;min-width:0;white-space:nowrap}
.ss-header-actions{display:flex;align-items:center;gap:var(--space-related,12px);white-space:nowrap}
.ss-header-group,.ss-header-menu{position:relative}
.ss-header-group>summary,.ss-header-menu>summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;min-height:40px}
.ss-header-group>summary::-webkit-details-marker,.ss-header-menu>summary::-webkit-details-marker{display:none}
.ss-header-group>summary::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.ss-header-group[open]>summary::after{transform:translateY(1px) rotate(225deg)}
.ss-header-group:has([aria-current="page"])>summary{color:var(--accent,inherit)}
.ss-header-drop{position:absolute;top:calc(100% + 8px);inset-inline-start:0;min-width:12rem;display:flex;flex-direction:column;gap:var(--space-related,12px);padding:16px;background:var(--surface,Canvas);border:1px solid var(--line,color-mix(in srgb,currentColor 15%,transparent));border-radius:var(--radius,8px);box-shadow:0 12px 32px rgb(0 0 0/.12)}
.ss-header-menu{display:none}
.ss-header-drawer{position:absolute;top:calc(100% + 8px);inset-inline-end:0;width:min(20rem,calc(100vw - 32px));display:flex;flex-direction:column;gap:var(--space-related,12px);padding:16px;background:var(--surface,Canvas);border:1px solid var(--line,color-mix(in srgb,currentColor 15%,transparent));border-radius:var(--radius,8px);box-shadow:0 12px 32px rgb(0 0 0/.12)}
.ss-header-drawer>*{min-height:32px;display:flex;align-items:center}
.ss-footer{padding-block:var(--space-section,clamp(56px,8vw,96px)) var(--space-group,32px)}
.ss-footer>.ss-container{display:flex;flex-direction:column;gap:var(--space-group,32px)}
.ss-footer-columns{display:grid;gap:var(--space-group,32px);grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))}
.ss-footer-columns>*{display:flex;flex-direction:column;align-items:flex-start;gap:var(--space-related,12px);min-width:0}
.ss-footer-columns>*>*{margin:0}
.ss-footer-small{display:flex;flex-wrap:wrap;gap:var(--space-related,12px) var(--space-group,24px);font-size:.875rem;color:var(--text-muted,inherit)}
@media (min-width:720px){.ss-points:is([data-columns="2"],[data-columns="3"]){grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (min-width:1024px){
.ss-points[data-columns="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}
.ss-body[data-aside]{${RAIL};align-items:start}
${INDEXED_SECTIONS}>.ss-container{max-width:var(--container,1200px);display:grid;${RAIL};row-gap:var(--space-group,clamp(20px,3vw,32px));align-content:start}
${INDEXED_SECTIONS}>.ss-container>*{grid-column:1}
${INDEXED_SECTIONS} .ss-points[data-columns="3"]{grid-template-columns:repeat(2,minmax(0,1fr))}
.ss-index{display:block;position:fixed;inset-inline:0;top:var(--ss-sticky-top,96px);height:0;z-index:5;pointer-events:none}
.ss-index>.ss-container{display:grid;${RAIL}}
.ss-index-nav{grid-column:2;max-width:18rem;max-height:calc(100vh - var(--ss-sticky-top,96px) - 32px);overflow-y:auto;pointer-events:auto}
}
@media (max-width:1023px){.ss-header-nav{display:none}.ss-header-actions{margin-inline-start:auto}.ss-header-menu{display:block}}
@media (max-width:719px){.ss-cards{grid-template-columns:minmax(0,1fr)}}
}`;

/** The primitives' stylesheet: React hoists it into the head once, however many primitives the page renders. */
function LayoutStyles() {
  return <style href="shipsite-layout" precedence="default">{LAYOUT_CSS}</style>;
}

const join = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");

/** The one page container: the header, the hero, the tool and every section share its width and left edge. */
export function Container({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <>
      <LayoutStyles />
      <div className={join("ss-container", className)}>{children}</div>
    </>
  );
}

export type SectionProps = {
  /** The section's anchor; its heading gets `${id}-title` (and, on a long read, its line in the page's index). */
  id?: string;
  title?: ReactNode;
  /** One or two sentences under the heading. */
  lead?: ReactNode;
  /**
   * What the section already has that belongs beside its prose: a figure, a table, key numbers, a worked example.
   * At desktop width the prose reads at 80ch and the aside takes the rest of the container.
   */
  aside?: ReactNode;
  /** Paint the section's own ground (the system's --surface-alt). */
  band?: boolean;
  /** 2 by default; 1 only for a page whose h1 is the section's heading. */
  level?: 1 | 2 | 3;
  className?: string;
  children?: ReactNode;
};

const READING_TAGS = new Set(["p", "ul", "ol", "dl", "h3", "h4", "blockquote", "details"]);

/** A part that reads in an 80ch column: prose, a list, a question. Points, Cards, tables and anything else span. */
function readsInColumn(child: ReactNode): boolean {
  if (typeof child === "string" || typeof child === "number") return true;
  return isValidElement(child) && typeof child.type === "string" && READING_TAGS.has(child.type);
}

/** One section of the page: the heading on top, the parts below it, the system's spacing between and around them. */
export function Section({ id, title, lead, aside, band, level = 2, className, children }: SectionProps) {
  const Heading = `h${level}` as "h1" | "h2" | "h3";
  const titleId = id && title ? `${id}-title` : undefined;
  const body = Children.toArray(children);
  // A reading section: its body is a column of prose with nothing beside it (see the file's head for where it sits).
  const reading = !aside && body.length > 0 && body.every(readsInColumn);
  return (
    <section id={id} aria-labelledby={titleId} className={join("ss-section", band && "ss-band", className)} data-reading={reading ? "" : undefined}>
      <Container>
        {title || lead ? (
          <div className="ss-head">
            {title ? <Heading id={titleId}>{title}</Heading> : null}
            {lead ? <p className="ss-lead lead">{lead}</p> : null}
          </div>
        ) : null}
        {body.length || aside ? (
          <div className="ss-body" data-aside={aside ? "" : undefined}>
            <div className="ss-flow">{body}</div>
            {aside ? <aside className="ss-flow">{aside}</aside> : null}
          </div>
        ) : null}
      </Container>
      {reading && titleId ? <PageIndex indexedPage={INDEXED_PAGE} /> : null}
    </section>
  );
}

export type Point = { title?: ReactNode; text?: ReactNode; key?: string };

/** Columns `count` points take at desktop width: two or four in two, three or more in three. */
export function pointColumns(count: number): number {
  if (count <= 1) return 1;
  return count === 2 || count === 4 ? 2 : 3;
}

/** A list whose markers sit on their item's first line, in two or three columns across the container. */
export function Points({ items, ordered, className }: { items: readonly Point[]; ordered?: boolean; className?: string }) {
  if (!items.length) return null;
  const List = ordered ? "ol" : "ul";
  return (
    <>
      <LayoutStyles />
      <List className={join("ss-points", className)} data-columns={String(pointColumns(items.length))}>
        {items.map((item, index) => (
          <li key={item.key ?? index}>
            <div className="ss-point">
              {item.title ? <strong className="ss-point-title">{item.title}</strong> : null}
              {item.text ? <span>{item.text}</span> : null}
            </div>
          </li>
        ))}
      </List>
    </>
  );
}

/** How many columns `count` cards take so a row seldom holds one card alone (one card is a full row; see Cards). */
export function cardColumns(count: number): number {
  if (count <= 3) return Math.max(1, count);
  if (count === 4) return 2;
  for (const columns of [3, 4]) if (count % columns !== 1) return columns;
  return 3;
}

/** A set of cards that fills its rows (one per child; the cards' own look is the site's). */
export function Cards({ children, className }: { children: ReactNode; className?: string }) {
  const cards = Children.toArray(children);
  if (!cards.length) return null;
  const columns = cardColumns(cards.length);
  // A count no column count divides well (13, 25) gives its last card the whole row.
  const lone = cards.length > 1 && cards.length % columns === 1;
  return (
    <>
      <LayoutStyles />
      <div className={join("ss-cards", className)} data-lone={lone ? "" : undefined} style={{ ["--ss-columns" as string]: columns }}>{cards}</div>
    </>
  );
}

/** The page's one closing section: its heading, one line, one action (the site's own button, back to the tool). */
export function Closing({ id, title, line, action, className }: { id?: string; title: ReactNode; line?: ReactNode; action: ReactNode; className?: string }) {
  return (
    <Section id={id} title={title} lead={line} band className={join("ss-closing", className)}>
      <div className="ss-closing-action">{action}</div>
    </Section>
  );
}

export type HeaderGroup = { label: ReactNode; links: ReactNode };

/** Links the header row shows; the rest go into its one second-level menu, and every page is in the footer. */
export const HEADER_LINKS_MAX = 4;

/**
 * The site's header row: the brand, at most four links and one second-level menu (Guides) grouped together, and the
 * account and any plan badge at the right end of the same row. Below 1024px the links and the menu fold into one
 * drawer and the actions stay on the row. Each link is the site's own <a> (with its aria-current); every inner page
 * is listed in the Footer, so a link left out of the row is still one click away.
 */
export function Header({ brand, links, group, actions, menuLabel = "Menu", className }: {
  brand: ReactNode;
  links?: ReactNode;
  group?: HeaderGroup;
  actions?: ReactNode;
  /** The drawer button's accessible name, in the page's language. */
  menuLabel?: string;
  className?: string;
}) {
  const all = Children.toArray(links);
  const row = all.slice(0, HEADER_LINKS_MAX);
  const more = [...all.slice(HEADER_LINKS_MAX), ...Children.toArray(group?.links)];
  return (
    <>
      <LayoutStyles />
      <header className={join("ss-header", className)} data-chrome="site">
        <div className="ss-container ss-header-row">
          {brand}
          {row.length || (group && more.length) ? (
            <nav className="ss-header-nav">
              {row}
              {group && more.length ? (
                <details className="ss-header-group">
                  <summary>{group.label}</summary>
                  <div className="ss-header-drop">{more}</div>
                </details>
              ) : null}
            </nav>
          ) : null}
          <div className="ss-header-actions">
            {actions}
            {all.length || more.length ? (
              <details className="ss-header-menu">
                <summary aria-label={menuLabel}>
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 6h14M3 10h14M3 14h14" /></svg>
                </summary>
                <nav className="ss-header-drawer" aria-label={menuLabel}>{all}{Children.toArray(group?.links)}</nav>
              </details>
            ) : null}
          </div>
        </div>
      </header>
    </>
  );
}

/** The site's footer: one column per group of links (every inner page is in one), then the small print. */
export function Footer({ children, smallprint, className }: { children: ReactNode; smallprint?: ReactNode; className?: string }) {
  return (
    <>
      <LayoutStyles />
      <footer className={join("ss-footer", className)} data-chrome="site">
        <div className="ss-container">
          <div className="ss-footer-columns">{children}</div>
          {smallprint ? <div className="ss-footer-small">{smallprint}</div> : null}
        </div>
      </footer>
    </>
  );
}
