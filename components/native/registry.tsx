import type { ComponentType } from "react";
import type { Route, SiteConfig } from "../../lib/site-config";
import type { PageContent, PageSection } from "../../lib/content";

// The native authoring agent's route mount point — the one platform file that
// ships empty on purpose.
//
// PageRenderer (pinned platform code) statically imports this registry and,
// while rendering a primary-language route, looks up nativeRoutes by the
// route's engine-normalized path (trailing slash: "/", "/pricing/"). On a hit
// it renders the registered component as the whole page body inside the
// document shell (head metadata and SEO/schema). Everything visible and every
// script on the page (skip link, navigation, footer, sign-in, checkout,
// analytics, ads, the preview notice) is the registered component's own.
//
// Authoring contract:
// - Author route components as sibling files under components/native/ and
//   register them here; an unregistered component is dead code.
// - Read every word from the `content` prop (frozen copy) and style through
//   the design tokens; interactive tool surfaces must call the
//   capabilityRunners exported by ../../lib/capabilities and satisfy the
//   data-capability/data-operation attribute contract.
// - This module must always compile with `nativeRoutes` exported: the default
//   is an empty map, and an empty map renders the deterministic composition
//   for every route.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

import HomePage from "./HomePage";
import PricingPage from "./PricingPage";
import ContactPage from "./ContactPage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import RefundsPage from "./RefundsPage";
import CookiesPage from "./CookiesPage";
import Mp4CompressorPage from "./Mp4CompressorPage";
import MovCompressorPage from "./MovCompressorPage";
import VoiceRecorderPage from "./VoiceRecorderPage";
import VideoSizeLimitsPage from "./VideoSizeLimitsPage";
import CompressLandingPage from "./CompressLandingPage";
import {
  AdjustmentLadderSection,
  DefaultSection,
  FaqSection,
  MeasuredExportSection,
  ToolReturnSection,
  UnitComparisonSection,
  sectionKindFor,
  type SectionKind,
  type SectionProps,
} from "./PageSections";

// The authored section shapes the tool landing pages use, each mapped to the
// component that renders it: the unit comparison, the measured-vs-calculated
// export table (its 实测/推算 badge column), the ordered adjustment ladder, the
// FAQ block and the closing tool-return block. PageSections dispatches through
// the same table, so a section id listed here renders as a typed section;
// every other section keeps the default markup on every page.
export const nativeSectionRenderers: Record<SectionKind, ComponentType<SectionProps>> = {
  "unit-comparison": UnitComparisonSection,
  "measured-export": MeasuredExportSection,
  "adjustment-ladder": AdjustmentLadderSection,
  faq: FaqSection,
  "tool-return": ToolReturnSection,
  default: DefaultSection,
};

// Which shape a content section renders as. Ids are explicit (PageSection has
// no `type` field); the measured table is also recognised by its 标注 column,
// so the shape survives an id change.
export function sectionKindOf(section: PageSection): SectionKind {
  return sectionKindFor(section);
}

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/pricing/": PricingPage,
  "/contact/": ContactPage,
  "/privacy/": PrivacyPage,
  "/terms/": TermsPage,
  "/refunds/": RefundsPage,
  "/cookies/": CookiesPage,
  "/mp4-compressor/": Mp4CompressorPage,
  "/mov-compressor/": MovCompressorPage,
  "/voice-recorder/": VoiceRecorderPage,
  "/video-size-limits/": VideoSizeLimitsPage,
  "/compress-video-for-discord/": CompressLandingPage,
  "/compress-video-for-instagram/": CompressLandingPage,
  "/compress-video-for-whatsapp/": CompressLandingPage,
  "/compress-video-for-email/": CompressLandingPage,
  "/compress-video-to-5mb/": CompressLandingPage,
  "/compress-video-to-8mb/": CompressLandingPage,
  "/compress-video-to-10mb/": CompressLandingPage,
  "/compress-video-to-16mb/": CompressLandingPage,
  "/compress-video-to-20mb/": CompressLandingPage,
  "/compress-video-to-25mb/": CompressLandingPage,
  "/compress-video-to-30mb/": CompressLandingPage,
  "/compress-video-to-50mb/": CompressLandingPage,
  "/online-video-compression-tool/": CompressLandingPage,
  "/video-compressor-cc-relevant/": Mp4CompressorPage,
};
