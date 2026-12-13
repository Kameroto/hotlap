import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  ...(process.env.HOTLAP_WEB_STANDALONE === "1" && {
    output: "standalone",
    outputFileTracingRoot: path.resolve(__dirname, "../.."),
    experimental: { cpus: 2 },
  }),
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      ],
    }];
  },
  reactCompiler: true,
};

export default nextConfig;
