import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      /*
       * Next resolves `server-only` itself at build time, so nothing installs
       * it and a test importing a server module has nothing to resolve. See
       * `test/server-only.ts` for why an empty module is the right stand-in.
       */
      "server-only": fileURLToPath(
        new URL("./test/server-only.ts", import.meta.url),
      ),
    },
  },
  test: {
    /*
     * `.tsx` too, for the component tests. They stay on the `node` default and
     * opt into jsdom with a `@vitest-environment` docblock, so one form test
     * does not slow every schema test down behind a DOM nobody asked for.
     */
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    exclude: ["e2e/**", "node_modules/**"],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    /*
     * FOUR WORKERS, and the number is the shared pooler's, not this suite's.
     *
     * The session pooler allows 15 clients for the WHOLE Supabase project
     * (confirmed off the project settings, 2 December 2026) —
     * `cadence`, `paste` and `hacker_news_clone` draw on the same 15 — and each
     * test file is a process holding up to `DATABASE_POOL_MAX` (3). 4 x 3 = 12
     * fits with headroom; exceeding it reads as `EMAXCONNSESSION: max clients
     * reached in session mode`, which looks exactly like a connection leak and
     * is not one. Raising this is a decision about the neighbouring apps.
     *
     * It is a consequence of the LOCAL connection, not of the suite:
     * `DATABASE_URL` points at the session pooler on 5432 because 6543 is
     * unreachable from this network (`cadence` and `paste` both measured
     * `ETIMEDOUT`). On 6543 the ceiling is far higher and this cap could go.
     *
     * Here rather than in a `test:db` script, because a limit that depends on
     * which command you typed is not a limit.
     */
    maxWorkers: 4,
  },
});
