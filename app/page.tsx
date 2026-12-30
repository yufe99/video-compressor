import type { Metadata } from "next";
import { siteConfig, findRoute, isPreviewDeployment } from "@/lib/site-config";
import { loadPageContent } from "@/lib/content-loader";
import { PageRenderer } from "@/components/PageRenderer";

const homeRoute = findRoute("/") ?? siteConfig.routes[0];

export async function generateMetadata(): Promise<Metadata> {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return {
    // The same chain PageRenderer uses for pageTitle/pageDescription.
    title: "Video Compressor — Reduce Video File Size in Your Browser",
    description:
      "Use this video compressor to reduce a video file size in your browser. Set a target size, compress locally, and download an MP4 without uploading your footage.",
    robots: isPreviewDeployment()
      ? { index: false, follow: false }
      : { index: homeRoute.index, follow: true },
  };
}

export default async function HomePage() {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return <PageRenderer route={homeRoute} content={content} config={siteConfig} />;
}
