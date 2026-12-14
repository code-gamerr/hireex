import path from "node:path";
import type { NextConfig } from "next";

const output = process.env.NEXT_OUTPUT;

const nextConfig: NextConfig = {
  output: output === "export" || output === "standalone" ? output : undefined,
  turbopack: {
    // Keep standalone/server.js at the root copied into the web image.
    root: output === "standalone" ? __dirname : path.resolve(__dirname, "../../.."),
  },
  experimental: {
    globalNotFound: true,
  },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    const origin = process.env.HIREEX_API_ORIGIN ?? "http://127.0.0.1:8081";
    return [
      {
        source: "/api/:path*",
        destination: `${origin}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
