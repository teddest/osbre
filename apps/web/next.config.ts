import type { NextConfig } from "next";

const apiOrigin = process.env.OSBRE_API_URL ?? "http://localhost:5000";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      {
        source: "/graphql",
        destination: new URL("/graphql", apiOrigin).toString(),
      },
    ];
  },
};

export default nextConfig;
