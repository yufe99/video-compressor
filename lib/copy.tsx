import type { ReactNode } from "react";

// Frozen copy in content/*.json is written as inline prose: [label](href)
// for a link inside a sentence and **bold** for emphasis. One renderer turns
// that prose into real nodes, so no page prints it as a bare string (which
// would show the brackets) and no page hand-rolls its own escaping.
const LINK_PATTERN = /\[([^\]]+)\]\(([^()\s]+)\)/g;
const BOLD_PATTERN = /\*\*([^*]+?)\*\*/g;

function renderBold(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  BOLD_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BOLD_PATTERN.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    nodes.push(<strong key={`${keyPrefix}-b${key++}`}>{match[1]}</strong>);
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Render one piece of frozen copy as React nodes: [label](href) to <a>, **bold** to <strong>. */
export function renderCopy(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  LINK_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_PATTERN.exec(text)) !== null) {
    if (match.index > last) nodes.push(...renderBold(text.slice(last, match.index), `c${key++}`));
    nodes.push(
      <a key={`c${key++}-l`} href={match[2]}>
        {renderBold(match[1], `c${key++}`)}
      </a>
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(...renderBold(text.slice(last), `c${key++}`));
  return nodes;
}

// The Pro price, stated once for the surfaces that are not the pricing page.
// The pricing page and the checkout read content/pricing.json; the marketing
// copy names the same two amounts from here, so no page can print a price the
// catalog no longer charges.
export const PRO_PRICE_MONTHLY = "$4.99";
export const PRO_PRICE_YEARLY = "$39";
export const PRO_PRICE_MONTHLY_EQUIVALENT = "$3.25";

/** "Pro is $4.99/month or $39/year (about $3.25/month, billed yearly)." */
export function proPriceLine(): string {
  return `Pro is ${PRO_PRICE_MONTHLY}/month or ${PRO_PRICE_YEARLY}/year (about ${PRO_PRICE_MONTHLY_EQUIVALENT}/month, billed yearly).`;
}
