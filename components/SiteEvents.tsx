"use client";
// The measurement kit's watcher (platform-owned: rewritten on every build, like lib/shipsite-events.ts). Header,
// Footer and ToolFrame mount it, so every page built on the kit reports without a line of the site's own; it renders
// nothing, and however many are mounted, one watches.
//   - page_view on every page and every client-side navigation;
//   - the tool's steps from ToolFrame's data-state (lib/shipsite-steps.ts TOOL_FRAME, the kit's frame only, never a
//     site's own [data-operation] element): task_start when it starts working, task_complete or task_error (its
//     data-error code) when that run ends; never on page load;
//   - export on a press of a[download] or anything marked data-shipsite-export;
//   - paywall_shown and cta_click from the selling funnel's marks (lib/shipsite-funnel.js), unless the site installed it;
//   - checkout_start on the press of a plan control (data-shipsite-checkout, or a link to /api/pay/checkout), so the
//     funnel's six steps the page owns — visit (page_view), tool_start (task_start), result (task_complete),
//     paywall_shown, cta_click, checkout_start (FUNNEL_STEPS) — all land with no database bound.
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { EVENT_NAMES, pageView, track, trackSeen } from "../lib/shipsite-events";
import { installShipsiteFunnel } from "../lib/shipsite-funnel";
import { CHECKOUT_ROUTE, MARKERS, TOOL_FRAME, funnelTags, toolState, toolStep, type ToolRun, type ToolState } from "../lib/shipsite-steps";

const EVENTS_ROUTE = "/api/_site/events";
let eventFailureLogged = false;

type PageEventName = (typeof EVENT_NAMES)[number];
const CANONICAL_PAGE_EVENTS: ReadonlySet<string> = new Set<string>(EVENT_NAMES);

/**
 * Only a canonical page event name from lib/shipsite-events.ts is ever reported: a name outside the set is
 * dropped, never posted as an unknown event (the route answers such a name with 422).
 */
function canonicalEvent(name: PageEventName): PageEventName;
function canonicalEvent(name: string): PageEventName | null;
function canonicalEvent(name: string): PageEventName | null {
  return CANONICAL_PAGE_EVENTS.has(name) ? (name as PageEventName) : null;
}

const EXPORT_EVENT = canonicalEvent("export");
const CHECKOUT_START_EVENT = canonicalEvent("checkout_start");

/** Whether a fetch or beacon target is this site's event route. */
function isEventRoute(url: unknown): boolean {
  try {
    const href = typeof url === "string" || url instanceof URL ? String(url) : (url as { url?: string } | null)?.url;
    if (!href) return false;
    return new URL(href, window.location.href).pathname === EVENTS_ROUTE;
  } catch {
    return false;
  }
}

/** A visible marker on <html> and a console line: an event the route refused is never a silent drop. */
function markEventReport(ok: boolean, detail = ""): void {
  const root = document.documentElement;
  root.setAttribute("data-shipsite-events-status", ok ? "ok" : "failed");
  if (ok) {
    if (!root.hasAttribute("data-shipsite-events-failed")) root.removeAttribute("data-shipsite-events-error");
    return;
  }
  root.setAttribute("data-shipsite-events-failed", "1");
  root.setAttribute("data-shipsite-events-error", detail || "unknown");
  if (!eventFailureLogged) {
    eventFailureLogged = true;
    console.error(`[shipsite] event reporting failed: ${detail || "unknown"}`);
  }
}

/**
 * The kit posts with fetch (a beacon cannot report its HTTP answer), and a refused or failed post is marked on
 * <html> (data-shipsite-events-failed / data-shipsite-events-error) beside the console line, never swallowed.
 */
function watchEventReports(): void {
  const w = window as any;
  if (w.__shipsiteEventReportsWatched) return;
  w.__shipsiteEventReportsWatched = true;
  const originalFetch = w.fetch;
  if (typeof originalFetch === "function") {
    try {
      w.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
        const request = originalFetch.apply(this, arguments);
        if (!isEventRoute(input)) return request;
        return Promise.resolve(request).then(
          (response: Response) => {
            if (response.ok) {
              markEventReport(true);
              return response;
            }
            const status = `http_${response.status}`;
            markEventReport(false, status);
            // The route answers { ok: false, code }: its own code (events_storage_unbound, rate_limited …) is named
            // on <html> beside the status, so a refused event is diagnosable from the page alone.
            try {
              response.clone().json().then((body: unknown) => {
                const code = typeof (body as { code?: unknown } | null)?.code === "string" ? (body as { code: string }).code : "";
                if (code) document.documentElement.setAttribute("data-shipsite-events-error", `${status}:${code}`);
              }).catch(() => undefined);
            } catch { /* the status alone stands */ }
            return response;
          },
          (error: unknown) => {
            markEventReport(false, "network");
            throw error;
          },
        );
      };
    } catch {
      // the page keeps its own fetch
    }
  }
  const nav = w.navigator;
  const originalBeacon = nav?.sendBeacon;
  if (typeof originalBeacon === "function") {
    try {
      nav.sendBeacon = function (url: string | URL, data?: BodyInit | null) {
        // Keep the event on the keepalive fetch whose status can be read; every other beacon is untouched.
        if (isEventRoute(url)) return false;
        return originalBeacon.call(nav, url, data);
      };
    } catch {
      // the page keeps its own beacon
    }
  }
}

/** Whether a value names this site's checkout route (the server's own entry for a paid plan). */
function checkoutHref(value: string | null | undefined): boolean {
  const href = String(value ?? "").trim();
  if (!href) return false;
  try {
    return new URL(href, window.location.href).pathname === CHECKOUT_ROUTE;
  } catch {
    return false;
  }
}

function watch(): void {
  const w = window as any;
  if (w.__shipsiteKit) return;
  w.__shipsiteKit = true;
  watchEventReports();
  const runs = new WeakMap<Element, ToolRun>();
  const states = new WeakMap<Element, ToolState>();
  const read = (frame: Element) => {
    const after = toolState(frame.getAttribute("data-state"));
    const before = states.get(frame) ?? "idle";
    states.set(frame, after);
    const run = runs.get(frame) ?? { started: 0, open: false };
    runs.set(frame, run);
    const step = toolStep(run, before, after, frame.getAttribute("data-error"));
    const name = step ? canonicalEvent(step.name as string) : null;
    if (step && name) trackSeen(name, step.props);
  };
  // A frame already showing a result on load (restored, server-rendered) is its starting state, not a step.
  document.querySelectorAll(TOOL_FRAME).forEach((frame) => states.set(frame, toolState(frame.getAttribute("data-state"))));
  new MutationObserver((changes) => {
    for (const change of changes) {
      const target = change.target as Element;
      if (change.type === "attributes" && target.matches?.(TOOL_FRAME)) read(target);
      if (change.type === "childList") change.addedNodes.forEach((node) => {
        if (node instanceof Element) node.querySelectorAll?.(TOOL_FRAME).forEach((frame) => { if (!states.has(frame)) states.set(frame, toolState(frame.getAttribute("data-state"))); });
      });
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state"] });
  document.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const control = target?.closest?.("[data-shipsite-export], a[download]");
    if (!control) return;
    const format = control.getAttribute("data-shipsite-export") || "";
    trackSeen(EXPORT_EVENT, /^[a-z0-9][a-z0-9_.-]{0,19}$/i.test(format) ? { format } : {});
  }, true);
  // checkout_start: the press that opens a paid checkout, from the plan control's own marks (data-shipsite-checkout,
  // or a link to /api/pay/checkout). cta_click on the same press is the delegate's; this is the step after it. It is
  // sent at once (not through trackSeen's wait) so the beacon survives the navigation the press starts.
  document.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const cta = target?.closest?.(`[${MARKERS.cta}], [${MARKERS.checkout}]`);
    if (!cta) return;
    const anchor = cta.closest("a[href]");
    const opensCheckout = Boolean(cta.closest(`[${MARKERS.checkout}]`)) || checkoutHref(anchor?.getAttribute("href"));
    if (!opensCheckout) return;
    track(CHECKOUT_START_EVENT, funnelTags(cta), { kit: true });
  }, true);
  try {
    installShipsiteFunnel((name, props) => {
      const canonical = canonicalEvent(name as string);
      if (canonical) track(canonical, props, { kit: true });
    });
  } catch { /* the page keeps working */ }
}

export function SiteEvents() {
  const path = usePathname();
  useEffect(() => { watch(); }, []);
  useEffect(() => {
    // One page_view per navigation (pathname + search): pageView marks the navigation before it sends, so a second
    // mounted watcher, React's strict-mode double invoke, a re-render or a re-hydration reports nothing, and the
    // route never receives a second event (or a retry) for one navigation.
    if (!path) return;
    pageView();
  }, [path]);
  return null;
}
