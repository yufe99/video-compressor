import type { ReactNode } from "react";

const INLINE_COPY = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g;

/** Render approved copy's inline markup: [label](href) becomes an <a>,
 *  **bold** becomes <strong>. Copy is authored in this small subset, so a
 *  page never prints square brackets or asterisks to the visitor. Every
 *  page that prints frozen copy goes through this one helper. */
export function renderCopy(text: string): ReactNode {
  if (!text) return null;
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  INLINE_COPY.lastIndex = 0;
  while ((match = INLINE_COPY.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      nodes.push(link ? <a key={key++} href={link[2]}>{link[1]}</a> : token);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <>{nodes}</>;
}
