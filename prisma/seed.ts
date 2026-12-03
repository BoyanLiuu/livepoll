/*
 * Puts the fixture polls into Postgres so the app can be clicked through.
 *
 * DEVELOPMENT ONLY, and it writes — so it goes through the same
 * `LIVEPOLL_DB_WRITE_TESTS` gate the integration suite uses rather than
 * inventing a second rule. `pnpm db:seed` sets it.
 *
 * It shares `_fixtures.ts` with the tests on purpose: one definition of the
 * awkward states, so what you click through is what the suite asserts. Two
 * copies would drift, and the one that drifted would be the one nobody ran.
 */

/*
 * `.env` first, for the same reason `vitest.setup.ts` does it: only Next and
 * the Prisma CLI read dotfiles on their own. Without this the lazy client
 * throws its "DATABASE_URL is not set" guard, which is accurate and points at
 * the wrong thing — the file is fine, this script just never read it.
 */
import "dotenv/config";

import { prisma } from "../src/lib/db/client";
import { seedFixtures, FIXTURES } from "../src/lib/services/_fixtures";

/*
 * Wrapped rather than top-level `await`: tsx compiles this to CJS, where
 * top-level await is not available, and the error it gives names the output
 * format rather than the line — worth the three extra lines to avoid.
 */
const main = async () => {
  await seedFixtures();

  console.log("seeded:");
  for (const [state, slug] of Object.entries(FIXTURES)) {
    console.log(`  /p/${slug}  ${state}`);
  }
};

/*
 * DISCONNECT, AND REPORT A FAILURE AS ONE. `@prisma/adapter-pg` builds its pool
 * without `allowExitOnIdle`, so the idle sockets keep the event loop alive and
 * the script prints its output and then sits there. And `void main()` alone
 * turns a rejection — the write gate refusing, most likely — into an unhandled
 * rejection with a stack instead of the guard's sentence and a non-zero exit.
 */
main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
