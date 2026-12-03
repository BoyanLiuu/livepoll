import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";

/*
 * The one Prisma client. Four things here are not boilerplate, and each is a
 * failure this project's `CLAUDE.md` has already paid for once.
 *
 * 1. THE URL COMES FROM A DRIVER ADAPTER, not from the schema. Prisma 7 rejects
 *    `url` in a `datasource` block as a hard validation error; the migrate URL
 *    lives in `prisma.config.ts` and the runtime URL here. They are different
 *    connections on purpose — `prisma migrate` cannot run over transaction-mode
 *    pooling, so it uses the session pooler while the app uses the transaction
 *    pooler.
 *
 * 2. THE POOL BUDGET IS PER PROCESS, AND THERE IS MORE THAN ONE PROCESS. Next
 *    runs several render workers, each opening its own pool, so the real
 *    ceiling is `workers x max`. It matters more here than in a sibling app:
 *    the session pooler allows 15 clients for the WHOLE shared project, and
 *    B7's concurrency test fires 50 votes at once.
 *
 *    FIFTY PARALLEL CALLS ARE NOT FIFTY PARALLEL TRANSACTIONS, and this number
 *    is what decides how many are. Measured 2026-12-02, 50 `pg_sleep` calls
 *    through one client: effective parallelism 1.9 at `max: 3`, 4.9 at 8, 6.3
 *    at 10, 7.8 at 15 — always about half to two-thirds of the pool, never
 *    more. The default of 3 is right for the app, where several render workers
 *    each open a pool; B7 raises it to 8 for its own run, which overlaps about
 *    five transactions and still leaves 7 clients for the sibling apps.
 *
 * 3. IT IS CACHED ACROSS HOT RELOADS. Without the global, `next dev` leaks a
 *    pool per edit and exhausts the pooler in a few minutes of work.
 *
 * 4. IT IS BUILT LAZILY, ON FIRST QUERY. Constructed at module scope, merely
 *    IMPORTING this file would throw when `DATABASE_URL` is unset — and every
 *    Phase A test suite imports the service, which until B3 has no database
 *    and is not supposed to need one.
 */

/**
 * The pool size, or 3 for anything that is not a usable positive number.
 *
 * Exported so a test can exercise THIS function rather than a copy of it.
 */
export const poolMax = (): number => {
  const parsed = Number(process.env.DATABASE_POOL_MAX);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 3;
};

const createClient = (): PrismaClient => {
  /*
   * READ HERE, not at module scope. Captured on import, the laziness below
   * would be a lie: only the THROW would be deferred, while the value itself
   * was fixed the moment anything imported this file — so a test that sets
   * `DATABASE_URL` after importing the service would be ignored, and the stale
   * value then memoised on `globalThis` for the rest of the process.
   */
  const connectionString = process.env.DATABASE_URL;

  if (connectionString === undefined || connectionString === "") {
    // A clear failure at the first query beats `undefined` reaching the driver
    // and surfacing as an unrelated connection error.
    throw new Error(
      "DATABASE_URL is not set. It belongs in `.env`, NOT `.env.local` — the " +
        "Prisma CLI does not read `.env.local`, so splitting them yields a " +
        "working app and a failing migration.",
    );
  }

  const adapter = new PrismaPg({
    connectionString,
    /*
     * `??` alone would not do: an empty or unparseable value is a STRING, so it
     * survives a nullish check and then coerces to 0 — a pool that can never
     * hand out a connection.
     */
    max: poolMax(),
  });

  return new PrismaClient({ adapter });
};

const globalForPrisma = globalThis as unknown as {
  livepollPrisma?: PrismaClient;
};

const getClient = (): PrismaClient => {
  /*
   * Cached in production too: a serverless invocation reuses the module, and a
   * fresh pool per request is what exhausts a pooler shared by four apps.
   */
  globalForPrisma.livepollPrisma ??= createClient();
  return globalForPrisma.livepollPrisma;
};

/**
 * The client, resolved on first property access.
 *
 * A Proxy rather than a function, so every call site reads `prisma.poll`
 * exactly as it would with a real client — the laziness is invisible, which is
 * what stops someone "simplifying" it back into an eager construction and
 * breaking every suite that has no database.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    return Reflect.get(getClient() as object, property, receiver);
  },
}) as PrismaClient;
