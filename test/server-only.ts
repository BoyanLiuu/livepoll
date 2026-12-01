/*
 * A stand-in for the `server-only` package, which is not a dependency here:
 * Next resolves that import itself at build time, so nothing installs it and a
 * Vitest run has nothing to resolve.
 *
 * Empty on purpose. The real module's whole job is to fail the BUILD when a
 * client bundle imports it, and a test run is neither bundle — so there is
 * nothing for it to do here, and aliasing it away is cheaper than dropping the
 * guard from the module it protects. `vitest.config.ts` wires it up.
 */

export {};
