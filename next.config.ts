import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is deliberately OFF, unlike the sibling projects here.
  // ARCHITECTURE.md §7: nothing on the vote page may be cached across voters,
  // because which options are yours and whether the tally is visible to you are
  // both private to the request. The vote page reads per request through Prisma
  // so the mistake is unavailable today, and leaving caching off keeps it that
  // way. If it is ever turned on, the only correct boundary is the public
  // tallies, recombined per request with the viewer's selection.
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
