import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Root-level sitemap URLs can describe every page in the archive.
  rewrites: () => [
    {
      source: "/sitemap-core.xml",
      destination: "/sitemaps/sitemap-core.xml",
    },
    {
      source: "/sitemap-files-:index([1-9][0-9]*).xml",
      destination: "/sitemaps/sitemap-files-:index.xml",
    },
  ],
  // Allow crawlers to see the noindex directive on JSON and raw downloads.
  headers: () => [
    {
      source: "/api/:path*",
      headers: [{ key: "X-Robots-Tag", value: "noindex" }],
    },
  ],
  // Keep Bun's built-in SQLite module external so Next.js does not attempt to bundle it
  serverExternalPackages: ["bun:sqlite"],
  // Allow TMDB CDN URLs in Next.js Image metadata while keeping unoptimized direct delivery
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "image.tmdb.org",
        pathname: "/t/p/**",
      },
    ],
  },
};

export default nextConfig;
