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
  },
});
