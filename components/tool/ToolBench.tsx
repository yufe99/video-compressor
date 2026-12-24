"use client";

// The tool's bench on the home page: builds the paywall offer from the
// site's own pricing endpoint, so no paid control renders while payments
// are not connected (no keys on the Worker yet). With keys, the offer
// comes from the contract's numbers, never typed here.

import { useEffect, useState } from "react";
import CompressTool from "./CompressTool";
import type { PaywallOffer } from "@/components/Paywall";
import { uiStringsFor } from "../../lib/ui-strings";
import { checkoutHref } from "@/lib/checkout";

type PlanEntry = {
  id: string;
  name: string;
  priceMonthly: number;
  priceYearly: number;
};

type PlanResponse = {
  plans: PlanEntry[];
  entryOffer: PaywallOffer;
};

function buildOffer(plan: PlanResponse): PaywallOffer | null {
  const offer = plan.entryOffer;
  if (!offer || !offer.href.startsWith("/api/pay/checkout")) return null;
  // The one checkout contract: the offer's href is rebuilt from lib/checkout.ts
  // so every paid control on the tool links to the same Pro offer.
  return { ...offer, href: checkoutHref("monthly") };
}

export default function ToolBench({
  language,
  siteUrl,
  initialTargetMb,
  initialResolution,
}: {
  language: string;
  siteUrl: string;
  initialTargetMb?: number;
  initialResolution?: "720" | "original";
}) {
  const strings = uiStringsFor(language);
  const [offer, setOffer] = useState<PaywallOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const status = await fetch("/api/pay/status", { headers: { accept: "application/json" } });
        if (!status.ok) return;
        const statusBody = (await status.json()) as { keysBound?: boolean };
        if (!statusBody.keysBound) return;
        const plan = await fetch("/api/pay/plan", { headers: { accept: "application/json" } });
        if (!plan.ok) return;
        const body = (await plan.json()) as PlanResponse;
        if (!cancelled) setOffer(buildOffer(body));
      } catch {
        // Payments off: the tool runs free, no paid controls.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <CompressTool
      strings={strings}
      language={language}
      siteUrl={siteUrl}
      plan="free"
      offer={offer}
      initialTargetMb={initialTargetMb}
      initialResolution={initialResolution}
    />
  );
}
