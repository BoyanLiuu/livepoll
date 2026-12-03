/*
 * The browser's one connection to Supabase, and the only file that constructs
 * it.
 *
 * `ARCHITECTURE.md` §2: every byte of application data travels Server Action ->
 * service -> Prisma, with exactly one exception, because a push cannot arrive
 * through Prisma at all. This is that exception, and keeping it in one file is
 * what makes the review comment writable: **a `.from()` or `.rpc()` call
 * anywhere under `lib/supabase/` has turned one subscription into a second data
 * path.** After B4 such a call would also simply fail — `anon` holds no grant
 * on the `livepoll` schema any more — but failing late is not the same as not
 * being written.
 *
 * ONE CLIENT PER TAB, cached on the module. Every `createClient` call opens its
 * own WebSocket, and two cards on one page would mean two sockets against a
 * project-wide connection budget shared with three sibling apps.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

/*
 * Read inside the function, not at module scope. `NEXT_PUBLIC_*` is inlined at
 * build time so this is not the hot-reload hazard `db/client.ts` guards
 * against — but a module-scope throw would break any import of this file,
 * including from a test that never intends to connect.
 */
export const supabaseBrowser = (): SupabaseClient => {
  if (cached !== null) return cached;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be " +
        "set. Both are public by design — the browser holds the subscription " +
        "— so they belong in `.env`, and the key is the PUBLISHABLE one " +
        "(`sb_publishable_…`), never the secret key, which bypasses RLS.",
    );
  }

  cached = createClient(url, key, {
    auth: {
      /*
       * NOBODY SIGNS IN. Deviation 1 in §2: there is no Clerk, no Supabase
       * session, and no account — a creator is a token in `localStorage` and a
       * voter is a cookie the server mints. Left at their defaults, these three
       * write a session to `localStorage`, try to refresh a token that does not
       * exist, and read an access token out of the URL on every page load.
       */
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    /*
     * NO `realtime: { params: { eventsPerSecond } }`. It was here as a per-tab
     * rate backstop and it was two things wrong at once: `eventsPerSecond`
     * appears nowhere in realtime-js 2.120.0, and `RealtimeClient.params` is
     * assigned `{}` at construction and never read again — so it was dead
     * config wearing a confident comment. The real ceiling is the project's
     * 100 messages/second counted per DELIVERY (§1.3), which is a server-side
     * limit no client option can police. Left absent deliberately, so nobody
     * re-adds it believing it does something.
     */
  });

  return cached;
};
