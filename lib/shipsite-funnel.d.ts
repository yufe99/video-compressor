// The selling funnel's one delegate (lib/shipsite-funnel.js, platform-owned: the build writes it from
// shared/selling-funnel.ts FUNNEL_RUNTIME_SOURCE every time). It reports paywall_shown and cta_click from the
// data-shipsite-paywall / data-shipsite-cta marks; the first install on a page wins.
/** The selling funnel's six moments: the values data-shipsite-moment may take. */
export declare const FUNNEL_MOMENTS: readonly string[];
export declare function installShipsiteFunnel(track: (name: string, props: Record<string, string | number | boolean>) => void): unknown;
