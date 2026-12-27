// Design recipe tokens for Video Compressor.
// These mirror the CSS variables in app/globals.css so components can
// reference them in TypeScript (e.g. for SVG generation, dynamic styles).

export const recipe = {
  background: "#E8ECF1",
  surface: "#FFFFFF",
  surfaceAlt: "#F1F4F8",
  text: "#14181D",
  textMuted: "#4A545F",
  line: "#C6CDD6",
  accent: "#9A6700",
  accentDeep: "#7F5300",
  accentInk: "#FFFFFF",
  onAccent: "#FFFFFF",
  accentSoft: "#F5EDD8",
  accentLine: "#D4B96A",
  secondary: "#1E2730",
  secondaryInk: "#F2F4F6",
  secondarySoft: "#2C3742",
  secondaryLine: "#3C4754",
  panelBg: "#232C36",
  panelInk: "#F2F4F6",
  panelLine: "#3C4754",
  ok: "#2D6A4F",
  warn: "#9A6700",
  bad: "#9B2226",
  radius: "6px",
  radiusControl: "6px",
  controlH: "48px",
  space1: "8px",
  space2: "16px",
  space3: "24px",
  space4: "40px",
  space5: "64px",
  measure: "72ch",
  fontDisplay: "'Instrument Sans', 'Segoe UI', system-ui, sans-serif",
  fontBody: "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  fontMono: "'JetBrains Mono', 'SF Mono', 'Cascadia Code', monospace",
} as const;

export type Recipe = typeof recipe;

// The platform's PageRenderer and not-found page read the design's CSS text
// from this export (inlined as a <style> when no hashed asset carries it),
// so it carries the same tokens app/globals.css declares on :root.
export const recipeStyles = `:root{--bg:${recipe.background};--surface:${recipe.surface};--surface-alt:${recipe.surfaceAlt};--text:${recipe.text};--text-muted:${recipe.textMuted};--line:${recipe.line};--accent:${recipe.accent};--accent-deep:${recipe.accentDeep};--accent-ink:${recipe.accentInk};--accent-soft:${recipe.accentSoft};--accent-line:${recipe.accentLine};--secondary:${recipe.secondary};--secondary-ink:${recipe.secondaryInk};--secondary-soft:${recipe.secondarySoft};--secondary-line:${recipe.secondaryLine};--panel-bg:${recipe.panelBg};--panel-ink:${recipe.panelInk};--panel-line:${recipe.panelLine};--ok:${recipe.ok};--warn:${recipe.warn};--bad:${recipe.bad};--radius:${recipe.radius};--control-h:${recipe.controlH};--space1:${recipe.space1};--space2:${recipe.space2};--space3:${recipe.space3};--space4:${recipe.space4};--space5:${recipe.space5};--measure:${recipe.measure}}
/* Authored section shapes (unit comparison, measured-vs-calculated table with its 实测/推算 badge, ordered ladder, FAQ, tool return) and the phone layout that keeps the tool's file input in the first viewport at 320x568: the comparison table stacks instead of scrolling sideways and nothing above the drop zone has a fixed height. */
.unit-compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px;margin:0}
.unit-compare>div{min-width:0;background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:var(--radius);padding:18px 20px}
.unit-compare dt{font-weight:650;margin:0 0 6px}
.unit-compare dd{margin:0;overflow-wrap:anywhere}
.badge{display:inline-flex;align-items:center;min-height:24px;padding:2px 10px;border-radius:4px;font-size:13px;font-weight:650;white-space:nowrap}
.badge--measured{background:var(--accent);color:var(--accent-ink)}
.badge--estimated{background:var(--surface-alt);color:var(--text);border:1px solid var(--line)}
.preset-table-wrap{max-inline-size:100%;overflow-x:auto}
.steps.ladder{grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
.tool-return{min-inline-size:0}
@media (max-width:720px){.preset-table-wrap{overflow-x:visible}.preset-table td,.unit-compare dd{overflow-wrap:anywhere}}
@media (max-height:620px){.page-head--tool{padding-block:8px 6px}}`;
