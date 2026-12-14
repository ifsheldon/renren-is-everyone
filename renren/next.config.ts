import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
