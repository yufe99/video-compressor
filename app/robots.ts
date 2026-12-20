import type { MetadataRoute } from "next";
import { siteOrigin } from "../lib/site-config";

export const dynamic = "force-static";

// Production is crawlable: the sitemap and the host both resolve through
// siteOrigin(), which never returns a preview hostname. A preview build is
// kept out of search by the Worker's runtime X-Robots-Tag (worker.mjs), not by
// disallowing everything here, so a mis-set build flag can never take the
// production site out of the index.
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  return { rules: { userAgent: "*", allow: "/" }, sitemap: `${origin}/sitemap.xml`, host: origin };
}
