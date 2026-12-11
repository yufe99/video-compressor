"use client";

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

// The owner's analytics tags (lib/site-config.json, key analyticsTags), loaded
// only on the production build: a preview never reports to them. The component
// renders nothing; the effect appends each vendor's tag to document.head, with
// the vendor's own bootstrap written as ordinary code (never script text).
type AnalyticsTagsConfig = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

type WindowWithAnalytics = typeof window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: { q?: unknown[] } & ((...args: unknown[]) => void);
};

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
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = (siteConfig as { analyticsTags?: AnalyticsTagsConfig }).analyticsTags;

    if (tags?.ga4) {
      const w = window as WindowWithAnalytics;
      w.dataLayer = w.dataLayer ?? [];
      w.gtag = function () {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    if (tags?.clarity) {
      const w = window as WindowWithAnalytics;
      w.clarity = w.clarity ?? function () {
        (w.clarity!.q = w.clarity!.q ?? []).push(arguments);
      };
      appendScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    if (tags?.gtm) {
      const w = window as WindowWithAnalytics;
      w.dataLayer = w.dataLayer ?? [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    if (tags?.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (tags?.plausible?.src) {
      appendScript(tags.plausible.src, { "data-domain": tags.plausible.domain ?? "" });
    }
  }, []);

  return null;
}
