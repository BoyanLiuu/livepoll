import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is deliberately OFF, unlike the sibling projects here.
  // ARCHITECTURE.md §7: nothing on the vote page may be cached across voters,
  // because which options are yours and whether the tally is visible to you are
  // both private to the request. The vote page reads per request through Prisma
  // so the mistake is unavailable today, and leaving caching off keeps it that
  // way. If it is ever turned on, the only correct boundary is the public
  // tallies, recombined per request with the viewer's selection.
  /*
   * FRAMING IS DECIDED PER ROUTE, and the manage view is what decides it.
   *
   * One policy for the whole app would have to choose between "embeddable" and
   * "safe to click in". A framed Delete under a transparent overlay is textbook
   * clickjacking and delete has no undo, so `/p/[slug]/manage` is the route
   * that must never be framed — while being framed by anyone is the entire
   * point of `/embed`.
   *
   * The catch-all EXCLUDES `/embed` rather than coming after it. Next applies
   * every matching rule, and two `Content-Security-Policy` headers are
   * intersected by the browser, so an overlapping catch-all would silently
   * reimpose `'none'` on the embed and break the feature with both policies
   * present and neither obviously wrong.
   */
  headers: async () => [
    {
      source: "/embed/:path+",
      headers: [
        /*
         * `*`: any site may frame this. That is the feature — a poll's natural
         * home is often someone else's page. What keeps it safe is what is NOT
         * here: the embed is read-and-vote only, it carries no manage controls,
         * and `creator_token` never reaches it.
         */
        { key: "Content-Security-Policy", value: "frame-ancestors *" },
        /*
         * SET EXPLICITLY, because the voter cookie depends on it. `voter.ts`
         * decides an embedded reader's `SameSite` from the referer's path, and
         * a same-origin request only carries that path under a policy like
         * this one. Inheriting the catch-all's `no-referrer` would take
         * identity away from every embed with nothing failing visibly.
         */
        {
          key: "Referrer-Policy",
          value: "strict-origin-when-cross-origin",
        },
      ],
    },
    {
      /*
       * The two rules must not overlap, and the seam is `/embed` itself.
       *
       * `:path+` above is one-or-more segments, so the permissive rule covers
       * `/embed/<slug>` and NOT the bare `/embed` — which this catch-all then
       * picks up, since `embed` is not `embed/`. Exactly one rule matches every
       * pathname.
       *
       * With `:path*` (zero-or-more) both rules matched `/embed`, and Next
       * emits both headers: browsers intersect two `Content-Security-Policy`
       * values, so the embed policy was silently reimposed as `'none'` with
       * both present and neither obviously wrong. A lookahead anchored with
       * `$` would also express this, and Next rejects it outright —
       * `Error parsing ... invalid-route-source`, which is the build telling
       * you the matcher is not a regex engine.
       */
      source: "/((?!embed/).*)",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        /*
         * The manage URL carries the creator token in its query string, and a
         * `Referer` would hand that token to every third party the page talks
         * to. It talks to none today, which is exactly why this is cheap to set
         * now rather than after something is added that does.
         */
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],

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
