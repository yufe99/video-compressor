import type { ReactNode } from "react";
import type { Route, SiteConfig } from "@/lib/site-config";
import type { PageContent } from "@/lib/content";
import HomePage from "./HomePage";
import VideoSizeLimitsPage from "./VideoSizeLimitsPage";
import PricingPage from "./PricingPage";
import ContactPage from "./ContactPage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import RefundsPage from "./RefundsPage";
import Mp4CompressorPage from "./Mp4CompressorPage";
import VoiceRecorderPage from "./VoiceRecorderPage";
import CookiesPage from "./CookiesPage";
import RefundPage from "./RefundPage";

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, (props: NativeRouteProps) => ReactNode> = {
  "/": (props) => <HomePage {...props} />,
  "/video-size-limits/": (props) => <VideoSizeLimitsPage {...props} />,
  "/pricing/": (props) => <PricingPage {...props} />,
  "/contact/": (props) => <ContactPage {...props} />,
  "/privacy/": (props) => <PrivacyPage {...props} />,
  "/terms/": (props) => <TermsPage {...props} />,
  "/refunds/": (props) => <RefundsPage {...props} />,
  "/mp4-compressor/": (props) => <Mp4CompressorPage {...props} />,
  "/voice-recorder/": (props) => <VoiceRecorderPage {...props} />,
  "/cookies/": (props) => <CookiesPage {...props} />,
  "/refund/": (props) => <RefundPage {...props} />,
};
