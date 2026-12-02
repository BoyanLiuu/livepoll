/*
 * `.env` is loaded here, not only by Next and the Prisma CLI.
 *
 * Vitest does not read dotfiles, so without this every database-backed test
 * sees no `DATABASE_URL` and fails inside the client's own guard — a message
 * about `.env` vs `.env.local` that is true in general and misleading here,
 * because the file is fine and the runner simply never read it.
 *
 * WHAT THIS HANDS EVERY TEST, AND THE RULE THAT HAS TO COME WITH IT.
 *
 * Loading it gives the WHOLE suite live credentials for the shared Supabase
 * project — not a scratch copy, because there is none: local development points
 * at the same database `cadence`, `paste` and `hacker_news_clone` use, with a
 * schema each. There is nothing dangerous in that today, since no test touches
 * the database. From B3 there will be.
 *
 * So the rule, from the plan's B7 line and `CLAUDE.md`: **a test that WRITES is
 * opt-in behind `LIVEPOLL_DB_WRITE_TESTS=1`**, never inferred from `NODE_ENV`
 * or from which script was typed, so `pnpm check` stays read-only. The gate
 * belongs with the first test that needs it rather than stubbed in ahead of
 * one — this note is here so whoever writes that test does not have to
 * rediscover why it matters.
 *
 * The other half of the cost is the pooler: 15 clients for the whole project,
 * which is what caps `maxWorkers` in `vitest.config.mts`.
 */
import "dotenv/config";
