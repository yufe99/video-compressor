import type { MetadataRoute } from "next";
import { isPreviewDeployment, siteOrigin } from "../lib/site-config";

export const dynamic = "force-static";

// robots.txt states the same policy every page carries, derived from the
// deployment's own environment flag (SHIPSITE_ENVIRONMENT, set per environment
// in wrangler.toml, with the build-time NEXT_PUBLIC_BUILD_ENV as fallback):
// a production build invites every crawler and names the sitemap, a preview
// build refuses all of them so a leaked preview URL is never crawled further.
// Nothing here is a hard-coded value.
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  if (isPreviewDeployment()) {
    return { rules: { userAgent: "*", disallow: "/" }, host: origin };
  }
  return { rules: { userAgent: "*", allow: "/" }, sitemap: `${origin}/sitemap.xml`, host: origin };
}
