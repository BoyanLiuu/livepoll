/*
 * The fixture polls, in Postgres.
 *
 * REPLACES `_store.ts`, which was Phase A's in-memory seed and is gone. The
 * `poll.test.ts` header predicted this exactly: those tests asserted totals
 * that lived in the store's seed data, so B3 needed an equivalent way to put a
 * real database into a known state.
 *
 * TEST-ONLY, AND IT WRITES. Nothing in the app imports this. It is guarded by
 * `requireWriteTests()` below, because the Supabase project is shared with
 * three sibling apps and there is no scratch copy — `pnpm check` must stay
 * read-only, so a suite that writes is opt-in and says so.
 */

import { prisma } from "@/lib/db/client";

/**
 * THE PROTOTYPE'S SLUGS, kept deliberately. `hallmark/` uses `q7Hk2mPa` in its
 * renders and every URL written down so far — in the memo, in the review
 * notes, in a browser's history — points at these. Inventing fresh ones for
 * Phase B would have silently broken all of it for no gain.
 *
 * Fixed, so a test names a poll by its awkward state rather than by an id it
 * has to thread through.
 */
export const FIXTURES = {
  /** Open, one answer each, results hidden until you vote. Scheduled close. */
  singleOpen: "q7Hk2mPa",
  /** Closed by hand: `closedAt` set, `closesAt` never was. */
  closedByHand: "Lm3vR8tc",
  /** Pick-any, results shown before voting. */
  multiShown: "Zp5wN2qe",
  /** Nobody has voted — the zero-denominator case. */
  noVotes: "Hx8dK4sb",
} as const;

/** Fixed creator tokens, so a manage-view test can authorize as the creator. */
export const FIXTURE_CREATOR_TOKENS = {
  [FIXTURES.singleOpen]: "11111111-1111-4111-8111-111111111111",
  [FIXTURES.closedByHand]: "22222222-2222-4222-8222-222222222222",
  [FIXTURES.multiShown]: "33333333-3333-4333-8333-333333333333",
  [FIXTURES.noVotes]: "44444444-4444-4444-8444-444444444444",
} as const;

/** A fixture's votes come from these, so a real voter's token never collides. */
const fixtureVoter = (n: number) => `fixture-voter-${n}`;

/**
 * Whether writes were asked for explicitly: `LIVEPOLL_DB_WRITE_TESTS=1`, never
 * inferred from `NODE_ENV` and never from which script was typed — a limit that
 * depends on the command is not a limit. The database is shared with `cadence`,
 * `paste` and `hacker_news_clone` and local development points at the same one,
 * so an accidental write is somebody else's problem too.
 *
 * TWO MECHANISMS, AND THEY ARE NOT THE SAME ONE. An earlier version of this
 * comment said the guard "throws rather than skipping" while the suite used
 * `describe.skipIf` — the code and the comment disagreed, which a review caught:
 *
 *   - The SUITE skips when the gate is off. It has to: `pnpm check` is required
 *     to be read-only AND green, and those two cannot both hold if the suite
 *     fails without the gate. The skip is announced by a test that names the
 *     flag, so it is not silent.
 *   - `requireWriteTests()` THROWS, and that is for everything that is not the
 *     suite — the seed script, or anything that imports these helpers later.
 *     Nothing can write to the shared database by accident just because it
 *     forgot to check a flag.
 */
export const writeTestsEnabled = (): boolean =>
  process.env.LIVEPOLL_DB_WRITE_TESTS === "1";

export const requireWriteTests = (): void => {
  if (!writeTestsEnabled()) {
    /*
     * Both commands named, because this guard has two callers and the message
     * used to send them both to the test one — a seed that refused told you to
     * run the suite.
     */
    throw new Error(
      "this writes to the shared database: set LIVEPOLL_DB_WRITE_TESTS=1 " +
        "(`pnpm test:db` for the suite, `pnpm db:seed` for the fixtures)",
    );
  }
};

type Spec = {
  slug: string;
  question: string;
  isOpen: boolean;
  allowMultiple: boolean;
  showResultsBeforeVote: boolean;
  closesAt: Date | null;
  closedAt: Date | null;
  /** Label, then how many people chose it. */
  options: [label: string, votes: number][];
  /**
   * How many distinct people voted. For a single-answer poll this equals the
   * total; for a multi-answer one it is smaller, which is what makes the bars
   * sum past 100%.
   */
  respondents: number;
};

const specs = (): Spec[] => [
  {
    slug: FIXTURES.singleOpen,
    question: "Where should we eat on Friday?",
    isOpen: true,
    allowMultiple: false,
    showResultsBeforeVote: false,
    closesAt: new Date("2099-12-31T12:00:00Z"),
    closedAt: null,
    options: [
      ["Noodle bar", 15],
      ["Taco truck", 11],
      ["Falafel place", 8],
      ["Picnic in the park", 4],
    ],
    respondents: 38,
  },
  {
    slug: FIXTURES.closedByHand,
    question: "Move the Monday stand-up to 9:30?",
    isOpen: false,
    allowMultiple: false,
    showResultsBeforeVote: false,
    closesAt: null,
    closedAt: new Date("2026-11-10T17:00:00Z"),
    options: [
      ["Yes, 9:30", 21],
      ["Keep it at 9:15", 9],
    ],
    respondents: 30,
  },
  {
    slug: FIXTURES.multiShown,
    question: "Which offsite activities are you up for?",
    isOpen: true,
    allowMultiple: true,
    showResultsBeforeVote: true,
    closesAt: null,
    closedAt: null,
    options: [
      ["Escape room", 14],
      ["Climbing wall", 9],
      ["Cooking class", 17],
      ["A boat on the river", 12],
      ["Board game café", 9],
    ],
    // 61 selections from 34 people, so the bars legitimately sum past 100%.
    respondents: 34,
  },
  {
    slug: FIXTURES.noVotes,
    question: "What should we call the new meeting room?",
    isOpen: true,
    allowMultiple: false,
    showResultsBeforeVote: false,
    closesAt: null,
    closedAt: null,
    options: [
      ["The Orchard", 0],
      ["Room 4", 0],
      ["The Greenhouse", 0],
    ],
    respondents: 0,
  },
];

/**
 * Puts the fixtures into Postgres, replacing whatever was there.
 *
 * Deletes by the fixture slugs only, so a test run never touches a poll it did
 * not create — the cascade takes that poll's options, votes, attempts and tally
 * with it.
 *
 * COUNTS ARE WRITTEN, NOT DERIVED, and that is a change from Phase A. The store
 * derived `vote_count` from the vote rows so the two could not disagree; here
 * the denormalised column is the product's real shape, so the seed writes both
 * and the integration tests are what prove `cast_vote` keeps them in step.
 */
export const seedFixtures = async (): Promise<void> => {
  requireWriteTests();

  await prisma.poll.deleteMany({
    where: { slug: { in: Object.values(FIXTURES) } },
  });

  for (const spec of specs()) {
    const poll = await prisma.poll.create({
      data: {
        slug: spec.slug,
        question: spec.question,
        creatorToken:
          FIXTURE_CREATOR_TOKENS[
            spec.slug as keyof typeof FIXTURE_CREATOR_TOKENS
          ],
        isOpen: spec.isOpen,
        allowMultiple: spec.allowMultiple,
        showResultsBeforeVote: spec.showResultsBeforeVote,
        closesAt: spec.closesAt,
        closedAt: spec.closedAt,
        options: {
          create: spec.options.map(([label, votes], index) => ({
            label,
            position: index + 1,
            voteCount: votes,
          })),
        },
        tally: { create: { respondentCount: spec.respondents } },
      },
      select: {
        id: true,
        options: { select: { id: true, position: true } },
      },
    });

    /*
     * Votes are handed out from a pool of `respondents` tokens, each option
     * starting where the previous one stopped. No option draws the same token
     * twice, because every count here is smaller than the pool — so a voter can
     * hold several picks on a multi-answer poll and never two on one option,
     * which the unique key would refuse anyway.
     */
    const byPosition = [...poll.options].sort(
      (a, b) => a.position - b.position,
    );
    const rows: { pollId: string; optionId: string; voterToken: string }[] = [];
    let cursor = 0;

    for (const [index, [, votes]] of spec.options.entries()) {
      const option = byPosition[index];
      if (option === undefined) continue;
      for (let i = 0; i < votes; i += 1) {
        /*
         * `cursor % 0` is NaN, which would write `fixture-voter-NaN` rows. Only
         * the all-zero fixture has a pool of zero, so the loop never runs there
         * today — guarded anyway, because a future fixture with respondents but
         * no votes would hit it silently.
         */
        if (spec.respondents === 0) break;
        rows.push({
          pollId: poll.id,
          optionId: option.id,
          voterToken: fixtureVoter(cursor % spec.respondents),
        });
        cursor += 1;
      }
    }

    if (rows.length > 0) await prisma.vote.createMany({ data: rows });
  }
};

/** Removes the fixtures. For a suite that should leave nothing behind. */
export const clearFixtures = async (): Promise<void> => {
  requireWriteTests();
  await prisma.poll.deleteMany({
    where: { slug: { in: Object.values(FIXTURES) } },
  });
};
