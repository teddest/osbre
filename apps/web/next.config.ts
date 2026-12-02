import type { NextConfig } from "next";

const serverActionAllowedOrigins = (process.env.WEB_ACTION_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
if (serverActionAllowedOrigins.some((origin) => !/^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/.test(origin))) {
  throw new Error("WEB_ACTION_ALLOWED_ORIGINS must contain hostnames with optional ports, without schemes or paths");
}

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: "1mb",
      allowedOrigins: serverActionAllowedOrigins,
    },
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
