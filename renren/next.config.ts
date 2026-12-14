import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
