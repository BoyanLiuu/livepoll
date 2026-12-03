/*
 * THE PROJECT'S REAL TEST. `ARCHITECTURE.md` §4: two assertions, because
 * adding and subtracting fail differently.
 *
 *   1. N concurrent votes must end with sum(vote_count) = count(votes) = N.
 *      A broken transaction boundary shows up as a total that is too low.
 *   2. N concurrent vote CHANGES must leave the total at N with no count below
 *      zero. A change moves a vote; it never creates or destroys one. This is
 *      the one that catches a bad decrement, and the first can never find it.
 *
 * FIFTY, NOT FIVE HUNDRED (`decisions.md`, 2026-12-02). The scale was a
 * test-cost decision and nothing in the design moved with it: the atomic
 * counter writes, the id-ordered `FOR UPDATE`, the advisory lock on
 * `(poll_id, voter_token)` and the single-round-trip function are all exactly
 * what §4 specifies. A transaction boundary that holds for fifty overlapping
 * writers is the same boundary at five hundred; what the extra 450 bought was
 * traffic against a free-tier project five apps share.
 *
 * THROUGH THE SERVICE, NOT RAW SQL. `castVote` is the function the app calls,
 * so it is the function under test — a test that reaches past the path it
 * claims to cover proves nothing about it. That `services/poll.ts` takes plain
 * arguments and returns plain data is what makes this possible, and is why A3
 * wrote it that way.
 *
 * EACH SIMULATED VOTER SUPPLIES ITS OWN `ip_hash`. Fifty votes sharing one is
 * precisely what the rate limiter exists to reject, so a single-hash harness
 * would fail for the wrong reason — and the alternative, a test-only bypass,
 * is production code whose purpose is to be switched off.
 */

/*
 * SET BEFORE THE CLIENT EXISTS, which is the only reason this works. The pool
 * is built lazily on first query and then cached, and `poolMax()` reads this
 * variable inside `createClient()` — so assigning it at module scope lands
 * before any query in this file. Vitest isolates each test file in its own
 * worker, so this does not widen the pool for any other suite.
 *
 * WHY 8, measured on 2026-12-02 rather than guessed: 50 parallel calls through
 * one Prisma client reach an effective parallelism of 1.9 at the app default of
 * 3, and 4.9 at 8. The session pooler allows 15 clients for the WHOLE shared
 * project, so 8 leaves 7 for `cadence`, `paste`, `hacker_news_clone` and
 * `tiny_url`. Overlap is the property these assertions need; volume never was.
 */
process.env.DATABASE_POOL_MAX ??= "8";

import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/client";
import { writeTestsEnabled } from "@/lib/services/_fixtures";
import {
  castVote,
  createPoll,
  deletePoll,
  getPollView,
} from "@/lib/services/poll";

/** The number of simultaneous voters. See the header for why it is not 500. */
const VOTERS = 50;

/*
 * WAY OVER THE DEFAULT 5s, because 50 votes take about 4.9 SECONDS from a
 * laptop — and the reason is worth knowing, because the obvious guess is
 * wrong.
 *
 * IT IS NOT LOCK CONTENTION. Measured 2026-12-03 against this database: 24
 * concurrent updates of ONE shared row cost 373ms, 24 reads cost 357ms, and 24
 * updates spread over four rows cost 359ms — all within noise of the 330ms that
 * perfect 8-way parallelism would cost. Row locks here are free. The
 * `poll_tallies` row that every vote now bumps is not a bottleneck, and the
 * `FOR UPDATE` pair in the move case is not either: moves measured FASTER than
 * first votes (4369ms against 4887ms), which lock contention cannot explain.
 *
 * IT IS ROUND-TRIP LATENCY, and the shape of the vote path. One round trip to
 * this pooler is 110ms, and `castVote` is about four SEQUENTIAL ones: the
 * `cast_vote` call, then reading the tally back through `getTally`. That is
 * ~440ms per vote of pure waiting, which no amount of pool width removes
 * because the queries within one vote depend on each other. `cast_vote` being a
 * single round trip was a real design win; the three that follow it are the
 * price of returning the new tally.
 *
 * SO THE SECONDS ARE A MEASUREMENT OF THIS LAPTOP'S DISTANCE FROM us-west-2,
 * not a throughput claim about the design. Deployed in the database's own
 * region the same path is single-digit milliseconds. The numbers below are
 * reported so the README can say that honestly rather than quote a figure that
 * sounds like a limit of the system.
 */
const TIMEOUT = 120_000;

/** Reports what the run actually cost, for the README write-up to quote. */
const timed = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
  const started = Date.now();
  const value = await run();
  console.info(`[b7] ${label}: ${Date.now() - started}ms`);
  return value;
};

/*
 * Its OWN poll, created and destroyed here rather than borrowed from the
 * fixtures. Fifty votes landing on a fixture would leave it unrecognisable to
 * every other suite, and the cascade on delete makes the cleanup one statement.
 */
const QUESTION = "B7: does the counter survive a room voting at once?";
const OPTIONS = ["Alpha", "Bravo", "Charlie", "Delta"];

const voter = (n: number) => `b7-voter-${n}`;
/* A DISTINCT hash per voter, which is the whole point. */
const ipHash = (n: number) => `b7-hash-${n}`.padEnd(64, "0");

type Board = {
  /** `sum(options.vote_count)` — the denormalised counters. */
  counters: number;
  /** `count(votes)` — the rows those counters are supposed to describe. */
  rows: number;
  /** `poll_tallies.respondent_count` — people, not selections. */
  people: number;
  /** The lowest single count, so a negative cannot hide inside a right sum. */
  lowest: number;
};

describe.skipIf(!writeTestsEnabled())(
  "the counter under concurrency (set LIVEPOLL_DB_WRITE_TESTS=1 to run)",
  () => {
    let pollId = "";
    let slug = "";
    let creatorToken = "";
    let optionIds: string[] = [];

    const read = async (): Promise<Board> => {
      const [options, rows, tally] = await Promise.all([
        prisma.option.findMany({
          where: { pollId },
          select: { voteCount: true },
        }),
        prisma.vote.count({ where: { pollId } }),
        prisma.pollTally.findUnique({
          where: { pollId },
          select: { respondentCount: true },
        }),
      ]);

      return {
        counters: options.reduce((sum, o) => sum + o.voteCount, 0),
        rows,
        people: tally?.respondentCount ?? 0,
        lowest: Math.min(...options.map((o) => o.voteCount)),
      };
    };

    beforeAll(async () => {
      const created = await createPoll({
        question: QUESTION,
        options: OPTIONS.map((label) => ({ label })),
        allowMultiple: false,
        showResultsBeforeVote: true,
        closesAt: undefined,
      });
      slug = created.slug;
      creatorToken = created.creatorToken;

      const view = await getPollView(slug, "b7-setup");
      if (view === null) throw new Error("the poll B7 just created is missing");
      pollId = view.poll.id;
      optionIds = view.tally.options.map((option) => option.id);
    });

    afterAll(async () => {
      // One statement; the cascade takes the options, votes, attempts and
      // tally row with it. Leaving this poll behind would pollute a shared
      // database with a 50-vote poll nobody can explain.
      if (slug !== "") await deletePoll({ slug, creatorToken });
    });

    it(
      `counts ${VOTERS} simultaneous first votes exactly once each`,
      { timeout: TIMEOUT },
      async () => {
        /*
         * ASSERTION 1. Every voter picks an option by index, so the four options
         * get an uneven but known share — what matters is the TOTAL, because a
         * lost update is a vote that went nowhere.
         *
         * `Promise.all` rather than a loop: fired together, they overlap as far
         * as the pool allows, which is the condition being tested. In sequence
         * this would pass against a deliberately broken function.
         */
        const results = await timed(`${VOTERS} first votes`, () =>
          Promise.all(
            Array.from({ length: VOTERS }, (_, n) =>
              castVote({
                pollId,
                optionId: optionIds[n % optionIds.length] ?? "",
                voterToken: voter(n),
                ipHash: ipHash(n),
              }),
            ),
          ),
        );

        // Not one refusal. A rate-limited or closed poll would make the counts
        // below "correct" for the wrong reason, which is the failure mode of a
        // concurrency test that does not check its own preconditions.
        const refused = results.filter((r) => !r.ok);
        expect(refused).toEqual([]);

        const board = await read();
        expect(board.counters).toBe(VOTERS);
        expect(board.rows).toBe(VOTERS);
        // Single-answer poll, so one vote each means fifty people.
        expect(board.people).toBe(VOTERS);
        expect(board.lowest).toBeGreaterThanOrEqual(0);
      },
    );

    it(
      `moves ${VOTERS} simultaneous vote changes without creating or destroying one`,
      { timeout: TIMEOUT },
      async () => {
        /*
         * ASSERTION 2, and the one that matters. A change is a decrement AND an
         * increment in one transaction, across two rows, with two voters able to
         * swap in opposite directions at the same moment — which is the deadlock
         * the id-ordered `FOR UPDATE` exists to prevent. A bad decrement shows up
         * here and is invisible to assertion 1, because the total it checks never
         * changes.
         *
         * Every voter moves to the NEXT option, so all four counts change and
         * the total must not.
         */
        const before = await read();
        expect(before.counters).toBe(VOTERS);

        const results = await timed(`${VOTERS} vote changes`, () =>
          Promise.all(
            Array.from({ length: VOTERS }, (_, n) =>
              castVote({
                pollId,
                optionId: optionIds[(n + 1) % optionIds.length] ?? "",
                voterToken: voter(n),
                ipHash: ipHash(n),
              }),
            ),
          ),
        );

        expect(results.filter((r) => !r.ok)).toEqual([]);

        const after = await read();
        // THE TOTAL IS UNTOUCHED. A move is not a vote.
        expect(after.counters).toBe(VOTERS);
        expect(after.rows).toBe(VOTERS);
        // And nobody became a new respondent by changing their mind.
        expect(after.people).toBe(VOTERS);
        /*
         * NO COUNT BELOW ZERO. `CHECK (vote_count >= 0)` would abort the
         * transaction rather than store a negative, so this asserting zero is
         * also asserting that no transaction was aborted and silently swallowed.
         */
        expect(after.lowest).toBeGreaterThanOrEqual(0);
      },
    );

    it("leaves the counters and the vote rows describing the same world", async () => {
      /*
       * The invariant both assertions are really about, stated once on its own.
       * `vote_count` is denormalised — it exists so a broadcast carries ten
       * rows instead of an aggregate — and the whole risk of denormalising is
       * the copy drifting from the thing it copies. Per option, not just in
       * total: two equal-and-opposite errors would cancel in a sum.
       */
      const grouped = await prisma.vote.groupBy({
        by: ["optionId"],
        where: { pollId },
        _count: { _all: true },
      });
      const counted = new Map(
        grouped.map((row) => [row.optionId, row._count._all]),
      );

      const options = await prisma.option.findMany({
        where: { pollId },
        select: { id: true, voteCount: true },
      });

      for (const option of options) {
        expect(option.voteCount).toBe(counted.get(option.id) ?? 0);
      }
    });
  },
);
