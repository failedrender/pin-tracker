import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// One .env at the top of the project serves every app. Hosts set real variables instead.
const env = path.resolve(process.cwd(), "../../.env");
if (!process.env.DATABASE_URL && existsSync(env)) process.loadEnvFile(env);

export default {
  transpilePackages: ["@pin-tracker/db"],
  serverExternalPackages: ["pg"],
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  turbopack: { root: path.resolve(process.cwd(), "../..") },
  poweredByHeader: false,
  images: {
    remotePatterns: [{ protocol: "https", hostname: "assets.disneypinnacle.com", pathname: "/render/**" }],
    // The originals are 2,880 px PNGs of about 3 MB. Resize them once and keep the result for a month.
    minimumCacheTTL: 60 * 60 * 24 * 30,
    formats: ["image/webp"],
    deviceSizes: [640, 1080],
    imageSizes: [96, 160, 320],
    qualities: [75],
  },
  async headers() {
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" }, { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] }];
  },
} satisfies NextConfig;
