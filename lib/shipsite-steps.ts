// The tool's steps from its state (platform-owned, part of the measurement kit: the builder rewrites this file on
// every build, so an edit here never ships). ToolFrame carries the tool's state as data-state; components/SiteEvents.tsx
// watches it and reports what this says, so task_start is sent when the visitor starts the tool, never on page load.

/** The states a tool is in, as the site passes them to ToolFrame's `state` (other words map onto them). */
export type ToolState = "idle" | "working" | "success" | "error";

const WORKING = new Set(["working", "running", "processing", "loading", "busy", "uploading"]);
const SUCCESS = new Set(["success", "result", "done", "complete", "completed", "ready"]);
const ERROR = new Set(["error", "failed", "failure"]);

/** A data-state value as one of the four. */
export function toolState(value: string | null | undefined): ToolState {
  const word = String(value ?? "").trim().toLowerCase();
  if (WORKING.has(word)) return "working";
  if (SUCCESS.has(word)) return "success";
  if (ERROR.has(word)) return "error";
  return "idle";
}

/**
 * The one element whose state the kit reports: ToolFrame's own frame (class ss-tool) once the site passes it a state.
 * Never any [data-operation]: a site's older tool element carries data-operation and data-state of its own, and its own
 * helper may already report that tool, so watching it would count every run twice.
 */
export const TOOL_FRAME = ".ss-tool[data-state]";

/** What one tool frame has reported in this page load. */
export type ToolRun = { started: number; open: boolean };

/** A short code of the site's own for a failure (too_large, timeout …), else "unknown"; never the error's text. */
export function errorReason(value: string | null | undefined): string {
  const code = String(value ?? "").trim().toLowerCase();
  return /^[a-z][a-z0-9_]{1,39}$/.test(code) ? code : "unknown";
}

/**
 * The event a change of state reports, if any: task_start on the move into working (retry: true after the first),
 * task_complete or task_error once when that run ends. A state that does not change, or an end with no start
 * (a result restored on load), reports nothing.
 */
export function toolStep(run: ToolRun, before: ToolState, after: ToolState, reason?: string | null): { name: "task_start" | "task_complete" | "task_error"; props: Record<string, string | boolean> } | null {
  if (before === after) return null;
  if (after === "working") {
    run.started += 1;
    run.open = true;
    return { name: "task_start", props: run.started > 1 ? { retry: true } : {} };
  }
  if (!run.open || (after !== "success" && after !== "error")) return null;
  run.open = false;
  return after === "success" ? { name: "task_complete", props: {} } : { name: "task_error", props: { reason: errorReason(reason) } };
}

// --- The selling funnel's steps and the kit's marks (owner-accounts.md "The selling funnel") ---------------

/** The funnel's six step ids the owner's data view reads, in order. */
export const FUNNEL_STEPS = ["visit", "tool_start", "result", "paywall_shown", "cta_click", "checkout_start"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/**
 * Each step's event name: the page sends the contract's own names (lib/shipsite-events.ts EVENT_NAMES), so a step id is
 * never stored as an alias the event route would refuse (tool_start, result).
 */
export const FUNNEL_STEP_EVENTS: Record<FunnelStep, string> = {
  visit: "page_view",
  tool_start: "task_start",
  result: "task_complete",
  paywall_shown: "paywall_shown",
  cta_click: "cta_click",
  checkout_start: "checkout_start",
};

/** The event a step is stored as. */
export function stepEventName(step: FunnelStep): string {
  return FUNNEL_STEP_EVENTS[step];
}

/** The step an event name reports, or null for a name outside the funnel. */
export function eventStepName(name: string): FunnelStep | null {
  for (const step of FUNNEL_STEPS) if (FUNNEL_STEP_EVENTS[step] === name) return step;
  return null;
}

/** The moments a paywall's mark may name: the place the visitor met it, never the reason. */
export const FUNNEL_MOMENTS = ["wait", "limit", "result", "export", "return", "page"] as const;
export type FunnelMoment = (typeof FUNNEL_MOMENTS)[number];

/** The server's own entry to a paid checkout: a plan control links here, or POSTs here. */
export const CHECKOUT_ROUTE = "/api/pay/checkout";

/** The marks the kit reads, as attribute names. */
export const MARKER_ATTRIBUTES = [
  "data-shipsite-cta",
  "data-shipsite-paywall",
  "data-shipsite-moment",
  "data-shipsite-offer",
  "data-shipsite-variant",
] as const;
export type MarkerAttribute = (typeof MARKER_ATTRIBUTES)[number];

/** Every mark the kit and the funnel's delegate read, by purpose. */
export const MARKERS = {
  cta: "data-shipsite-cta",
  paywall: "data-shipsite-paywall",
  moment: "data-shipsite-moment",
  offer: "data-shipsite-offer",
  variant: "data-shipsite-variant",
  checkout: "data-shipsite-checkout",
  export: "data-shipsite-export",
  sample: "data-shipsite-sample",
  proof: "data-shipsite-proof",
  review: "data-shipsite-review-prompt",
  feedback: "data-shipsite-feedback",
  reason: "data-shipsite-reason",
} as const;

const MARK_TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
const MARK_VARIANT = /^(?:[a-z0-9][a-z0-9_.-]{0,39}|[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7}(?:,[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7})*)$/;

/**
 * The marks of one control, read as the funnel's delegate reads them for cta_click: its own moment, offer and variant,
 * then the nearest marked paywall's where the control has none. Only a moment from the list, a short plain offer id and
 * a valid variant are kept, so the props stay a few short scalars.
 */
export function funnelTags(el: Element | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const collect = (node: Element | null | undefined) => {
    if (!node?.getAttribute) return;
    const moment = node.getAttribute(MARKERS.moment) ?? "";
    if (moment && !out.moment && (FUNNEL_MOMENTS as readonly string[]).includes(moment)) out.moment = moment;
    const offer = node.getAttribute(MARKERS.offer) ?? "";
    if (offer && !out.offer_id && MARK_TAG.test(offer)) out.offer_id = offer;
    const variant = node.getAttribute(MARKERS.variant) ?? "";
    if (variant && !out.variant && variant.length <= 80 && MARK_VARIANT.test(variant)) out.variant = variant;
  };
  if (!el) return out;
  collect(el);
  const wall = el.closest?.(`[${MARKERS.paywall}]`);
  if (wall && wall !== el) collect(wall);
  return out;
}
