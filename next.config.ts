import type { NextConfig } from "next";

// First-party build markers, never guessed: a validated site_version_id from the
// deployed build, otherwise its immutable 40-hex lowercase commit. They come
// from the build environment (wrangler.toml / the deploy pipeline) and are
// omitted from the bundle when unavailable, so nothing is inferred from the
// time, a branch or a request.
const SITE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const BUILD_COMMIT_RE = /^[0-9a-f]{40}$/;

function buildMarkerEnv(): Record<string, string> {
  const version = (process.env.SHIPSITE_EVENT_VERSION ?? "").trim();
  if (version && SITE_VERSION_RE.test(version)) return { NEXT_PUBLIC_SITE_VERSION_ID: version };
  const commit = (process.env.SHIPSITE_DEPLOY_COMMIT ?? process.env.SHIPSITE_COMMIT_SHA ?? process.env.SHIPSITE_BUILD_COMMIT ?? "").trim();
  if (commit && BUILD_COMMIT_RE.test(commit)) return { NEXT_PUBLIC_SITE_COMMIT_SHA: commit };
  return {};
}

const nextConfig: NextConfig = {
  env: buildMarkerEnv(),
  output: "export",
  distDir: "dist",
  // Route contracts and canonical URLs are normalized to a trailing slash by
  // the engine, so the exported file layout has to match them exactly.
  trailingSlash: true,
  turbopack: {
    root: process.cwd(),
  },
  experimental: {
    cpus: 2,
  },
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
