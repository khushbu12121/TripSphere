import type { NextConfig } from "next";

const backend = process.env.BACKEND_URL || "http://localhost:4110";

const nextConfig: NextConfig = {
  output: "standalone",
  // Browser talks to the same origin; Next proxies /api/* to the Express API (keeps the refresh cookie first-party).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
