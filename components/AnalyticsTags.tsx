"use client";

import { useEffect } from "react";
import { PRODUCTION_SITE_ORIGIN, siteConfig, type AnalyticsTags } from "@/lib/site-config";

// The owner's analytics tags (lib/site-config.json, key analyticsTags), loaded
// only on the production build: a preview never reports to them. The component
// renders nothing; the effect appends each vendor's tag to document.head, with
// the vendor's own bootstrap written as ordinary code (never script text).
// The gate is a build-time constant (below), so a preview build loads no
// analytics script at all.
type WindowWithAnalytics = typeof window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: { q?: unknown[] } & ((...args: unknown[]) => void);
};

/**
 * Whether this is the production site's own build. NEXT_PUBLIC_BUILD_ENV is the platform's build flag ("production"
 * for the site itself; "preview", "test" or "development" for anything else); a build that carries no flag falls back
 * to the address it was built for, and only the production origin loads the tags. Both signals are NEXT_PUBLIC_*, so
 * Next inlines them at build time and the exported HTML and the bundle answer the same everywhere.
 */
const PRODUCTION_BUILD = (() => {
  const buildEnv = String(process.env.NEXT_PUBLIC_BUILD_ENV ?? "").trim().toLowerCase();
  if (buildEnv) return buildEnv === "production";
  const siteUrl = String(process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "");
  return siteUrl === PRODUCTION_SITE_ORIGIN;
})();

/**
 * Public tag ids are bundled into the production site itself. They are not read
 * from an API, database, or runtime request, so a public loader remains
 * available even when those services are unavailable.
 */
const PRODUCTION_ANALYTICS_TAGS: AnalyticsTags = {
  ga4: "G-3H23J5K34Y",
  clarity: "zsthgfkzvx",
  cloudflare: "aff60b8d154c49178bac423d6eaaef44",
  gtm: "GTM-N25SNKFB",
  plausible: {
    src: "https://plausible.shipsolo.io/js/script.js",
    domain: "videocompressor.cc",
  },
};

/**
 * The ids for the production build: any vendor the deployed build's config
 * does not name (or names as blank) falls back to the production ids bundled
 * above, so a working tag is never dropped by a missing value. Plausible's src
 * and domain fall back per field.
 */
function resolveAnalyticsTags(configured: AnalyticsTags | undefined): AnalyticsTags {
  const text = (value: string | undefined): string => (typeof value === "string" ? value.trim() : "");
  const plausible = {
    src: text(configured?.plausible?.src) || PRODUCTION_ANALYTICS_TAGS.plausible?.src,
    domain: text(configured?.plausible?.domain) || PRODUCTION_ANALYTICS_TAGS.plausible?.domain,
  };
  return {
    ga4: text(configured?.ga4) || PRODUCTION_ANALYTICS_TAGS.ga4,
    clarity: text(configured?.clarity) || PRODUCTION_ANALYTICS_TAGS.clarity,
    gtm: text(configured?.gtm) || PRODUCTION_ANALYTICS_TAGS.gtm,
    cloudflare: text(configured?.cloudflare) || PRODUCTION_ANALYTICS_TAGS.cloudflare,
    plausible: plausible.src || plausible.domain ? plausible : undefined,
  };
}

function appendScript(src: string, attributes: Record<string, string> = {}) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attributes)) {
    script.setAttribute(name, value);
  }
  document.head.appendChild(script);
}

export function AnalyticsTags() {
  useEffect(() => {
    if (!PRODUCTION_BUILD) return;
    const tags = resolveAnalyticsTags(siteConfig.analyticsTags);
    if (!tags) return;

    if (tags.ga4) {
      const w = window as WindowWithAnalytics;
      w.dataLayer = w.dataLayer ?? [];
      w.gtag = function () {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    if (tags.clarity) {
      const w = window as WindowWithAnalytics;
      w.clarity = w.clarity ?? function () {
        (w.clarity!.q = w.clarity!.q ?? []).push(arguments);
      };
      appendScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    if (tags.gtm) {
      const w = window as WindowWithAnalytics;
      w.dataLayer = w.dataLayer ?? [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    if (tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (tags.plausible?.src) {
      appendScript(tags.plausible.src, { "data-domain": tags.plausible.domain ?? "" });
    }
  }, []);

  return null;
}
