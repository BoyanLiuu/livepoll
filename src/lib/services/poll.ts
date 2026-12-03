/*
 * The business logic. Plain arguments in, plain data out — no `Request`, no
 * `Response`, no React. That shape is the point: it is what lets the
 * concurrency load tests call the real vote path directly instead of
 * reimplementing it, and it is why B3 could replace the body of this module
 * with Prisma and change nothing above it.
 *
 * PHASE B. The in-memory store is gone. Every signature here is the one A3
 * wrote, which is the whole reason this swap is one file.
 *
 * TWO RULES THIS MODULE ENFORCES AND NOTHING ELSE CAN:
 *
 * 1. A HIDDEN TALLY IS NEVER SELECTED, not merely never returned. The queries
 *    below branch BEFORE they ask for `voteCount`, so a viewer who has not
 *    earned the numbers is not sent them — the discriminated `Tally` is what
 *    makes forgetting that a type error rather than a leak.
 *
 * 2. THE VOTE PATH IS `livepoll.cast_vote`, never statements from here. One
 *    round trip, and no caller can skip the transaction boundary: the
 *    function body IS the transaction. Its correctness — the lock order, the
 *    three cases, the rate limit — lives in the migration.
 */

import { prisma } from "@/lib/db/client";
import type {
  BallotOption,
  CreatePoll,
  CreatePollResult,
  ManageView,
  Option,
  Poll,
  PollView,
  Result,
  ServiceError,
  Tally,
} from "@/lib/schemas/poll";
import { randomSlug } from "@/lib/services/slug";

/** The columns a `Poll` is built from, and only those. */
const pollColumns = {
  id: true,
  slug: true,
  question: true,
  isOpen: true,
  allowMultiple: true,
  showResultsBeforeVote: true,
  closesAt: true,
  closedAt: true,
  createdAt: true,
} as const;

type PollRow = {
  id: string;
  slug: string;
  question: string;
  isOpen: boolean;
  allowMultiple: boolean;
  showResultsBeforeVote: boolean;
  closesAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
};

/*
 * A scheduled close is enforced on read and on write, not by a background job.
 * Nothing in the plan runs one, and Vercel's Hobby scheduler is daily — which
 * cannot honour a close time set for 14:30. So `isOpen` on the wire means "open
 * right now": the stored flag AND a close time that has not arrived.
 *
 * `cast_vote` applies the same rule in SQL. Two copies of one sentence, which is
 * the price of the write path living in the database — they are tested together
 * by the integration suite rather than trusted to stay in step.
 */
const isEffectivelyOpen = (poll: {
  isOpen: boolean;
  closesAt: Date | null;
}): boolean =>
  poll.isOpen &&
  (poll.closesAt === null || poll.closesAt.getTime() > Date.now());

/*
 * Fields are listed rather than spread, and that is deliberate: an allowlist
 * keeps a column added later OUT by default, where a spread would pass it
 * through the moment it existed. This is the one function whose whole job is
 * withholding a secret — `creator_token` is on the row it is built from — so it
 * fails closed.
 */
const publicPoll = (poll: PollRow): Poll => ({
  id: poll.id,
  slug: poll.slug,
  question: poll.question,
  isOpen: isEffectivelyOpen(poll),
  allowMultiple: poll.allowMultiple,
  showResultsBeforeVote: poll.showResultsBeforeVote,
  closesAt: poll.closesAt,
  closedAt: poll.closedAt,
  createdAt: poll.createdAt,
});

/** The ballot: the answers, in order, and nothing about how they are doing. */
const ballotFor = async (pollId: string): Promise<BallotOption[]> =>
  prisma.option.findMany({
    where: { pollId },
    orderBy: { position: "asc" },
    select: { id: true, label: true, position: true },
  });

const countedOptionsFor = async (pollId: string): Promise<Option[]> =>
  prisma.option.findMany({
    where: { pollId },
    orderBy: { position: "asc" },
    select: { id: true, label: true, position: true, voteCount: true },
  });

/**
 * People, not selections — the denominator a percentage is taken against.
 *
 * Read from `poll_tallies` rather than counted, because that row is the
 * published value: it is in the Realtime publication, so the number a
 * subscriber receives and the number a page renders are the same number. A
 * missing row means nobody has voted.
 */
const tallyRowFor = async (
  pollId: string,
): Promise<{ respondentCount: number; version: number }> =>
  (await prisma.pollTally.findUnique({
    where: { pollId },
    select: { respondentCount: true, version: true },
  })) ?? { respondentCount: 0, version: 0 };

const selectionFor = async (
  pollId: string,
  voterToken: string,
): Promise<string[]> =>
  (
    await prisma.vote.findMany({
      where: { pollId, voterToken },
      select: { optionId: true },
    })
  ).map((vote) => vote.optionId);

/*
 * `max(created_at)` — a *changed* vote does not move it. §5 defines the field
 * this way and rejects the alternative by name: a change also patches
 * `options`, so "last vote" would jump for something that was not a new vote.
 */
const lastVoteAtFor = async (pollId: string): Promise<Date | null> =>
  (
    await prisma.vote.aggregate({
      where: { pollId },
      _max: { createdAt: true },
    })
  )._max.createdAt;

/*
 * THE ONE PLACE A TALLY IS BUILT, and the one place that decides whether the
 * counts may be in it. Every read goes through here — the vote page, a vote's
 * response, and `getTally` — so no caller can assemble a tally carrying numbers
 * it should not have.
 */
const tallyFor = async (
  poll: {
    id: string;
    showResultsBeforeVote: boolean;
    isOpen: boolean;
    closesAt: Date | null;
  },
  voterToken: string,
): Promise<Tally> => {
  const [mySelection, row, lastVoteAt] = await Promise.all([
    selectionFor(poll.id, voterToken),
    tallyRowFor(poll.id),
    lastVoteAtFor(poll.id),
  ]);

  /*
   * `version` and `respondentCount` come from ONE row read, which is the point
   * of reading them together: a tally whose version did not match its own
   * counts would order the client's two writers against the wrong snapshot.
   */
  const common = {
    respondentCount: row.respondentCount,
    version: row.version,
    mySelection,
    lastVoteAt,
  };

  /*
   * Results default to hidden so a running total cannot anchor a first vote.
   * Having voted earns sight of it; so does the creator having said so.
   *
   * AND SO DOES THE POLL BEING CLOSED, which this rule missed until B3 ran it
   * against real data. The setting exists to stop a tally anchoring a vote —
   * once voting is over there is no vote left to anchor, and the capability
   * list is explicit: "cannot vote on a closed poll, but can still read its
   * results." Without this a visitor to a closed poll with thirty votes was
   * told nobody had answered.
   */
  const resultsVisible =
    poll.showResultsBeforeVote ||
    mySelection.length > 0 ||
    !isEffectivelyOpen(poll);

  /*
   * THE BRANCH IS BEFORE THE QUERY. `ballotFor` does not select `voteCount` at
   * all, so a withheld tally is withheld in the SQL rather than dropped on the
   * way out — which is the difference between a rule and a habit.
   */
  return resultsVisible
    ? {
        ...common,
        resultsVisible: true,
        options: await countedOptionsFor(poll.id),
      }
    : { ...common, resultsVisible: false, options: await ballotFor(poll.id) };
};

export const createPoll = async (
  input: CreatePoll,
): Promise<CreatePollResult> => {
  const creatorToken = crypto.randomUUID();

  /*
   * Retried on collision rather than trusted. Eight base62 characters make a
   * repeat vanishingly unlikely, and `UNIQUE (slug)` is what makes this correct
   * instead of hopeful — the retry is the same path a reissued value takes.
   *
   * The constraint is the authority, not a pre-check: asking "does this slug
   * exist" and then inserting is a race, and the whole point of this project is
   * not writing those.
   */
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = randomSlug();
    try {
      await prisma.$transaction(async (tx) => {
        const poll = await tx.poll.create({
          data: {
            slug,
            question: input.question,
            creatorToken,
            isOpen: true,
            allowMultiple: input.allowMultiple,
            showResultsBeforeVote: input.showResultsBeforeVote,
            closesAt: input.closesAt ?? null,
            options: {
              create: input.options.map((option, index) => ({
                label: option.label,
                position: index + 1,
              })),
            },
          },
          select: { id: true },
        });

        /*
         * The tally row is created WITH the poll, not on the first vote.
         * `cast_vote` can upsert it, but a subscriber that joins before anyone
         * votes needs a row to receive updates for — and a reader needs a zero
         * to render rather than an absence to interpret.
         */
        await tx.pollTally.create({
          data: { pollId: poll.id, respondentCount: 0 },
        });
      });

      /*
       * The token goes back to the caller because only the browser can write
       * `localStorage`. This response is the one and only time it crosses —
       * never on a read, and never on the vote page, where it would sit in page
       * source for every voter.
       */
      return { slug, creatorToken };
    } catch (error) {
      // P2002 is the unique violation: this slug was taken between the two
      // attempts. Anything else is not a collision and must not be swallowed.
      if (!isUniqueViolation(error)) throw error;
    }
  }

  throw new Error(
    "could not find a free slug in five attempts, which at 8 base62 " +
      "characters means something other than chance is wrong",
  );
};

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code: unknown }).code === "P2002";

const isMissingRow = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code: unknown }).code === "P2025";

export const getPollView = async (
  slug: string,
  voterToken: string,
): Promise<PollView | null> => {
  const poll = await prisma.poll.findUnique({
    where: { slug },
    select: pollColumns,
  });
  if (poll === null) return null;

  return { poll: publicPoll(poll), tally: await tallyFor(poll, voterToken) };
};

export const getTally = async (
  pollId: string,
  voterToken: string,
): Promise<Result<Tally>> => {
  const poll = await prisma.poll.findUnique({
    where: { id: pollId },
    // `isOpen` and `closesAt` because a closed poll's results are public.
    select: {
      id: true,
      showResultsBeforeVote: true,
      isOpen: true,
      closesAt: true,
    },
  });
  if (poll === null) return { ok: false, error: "unknown-poll" };

  return { ok: true, data: await tallyFor(poll, voterToken) };
};

/** What `livepoll.cast_vote` answers with, mapped to this module's errors. */
const voteErrorFor = (status: string): ServiceError | null => {
  switch (status) {
    case "ok":
      return null;
    case "unknown-poll":
    case "unknown-option":
    case "poll-closed":
    case "rate-limited":
      return status;
    default:
      // A status this module does not know is a migration and a service that
      // have drifted apart. Louder than returning a wrong error.
      throw new Error(`cast_vote returned an unrecognised status: ${status}`);
  }
};

/**
 * Sets this voter's selection on one option. Not "add a vote" — setting is safe
 * to repeat and safe to lose, where an increment is neither.
 *
 * The three cases, the lock ordering and the rate limit are all inside
 * `livepoll.cast_vote`; this function's whole job is calling it and shaping the
 * answer. That is why the load tests can drive the real vote path.
 */
export const castVote = async (args: {
  pollId: string;
  optionId: string;
  voterToken: string;
  /*
   * `sha256(ip + pepper)`, derived in the action layer. A PARAMETER rather than
   * something read from the request further down, so B7's load tests can hand
   * each simulated voter its own — 50 votes sharing one is precisely what the
   * limiter rejects, and the alternative is a test-only bypass.
   */
  ipHash: string;
}): Promise<Result<Tally>> => {
  const [row] = await prisma.$queryRaw<{ status: string }[]>`
    select livepoll.cast_vote(
      ${args.pollId}::uuid,
      ${args.optionId}::uuid,
      ${args.voterToken},
      ${args.ipHash}
    ) as status
  `;

  const error = voteErrorFor(row?.status ?? "unknown-poll");
  if (error !== null) return { ok: false, error };

  return getTally(args.pollId, args.voterToken);
};

/**
 * The manage screen's data, or a refusal.
 *
 * The one READ that needs the creator token, because the screen it feeds is
 * client-rendered — `creator_token` lives in `localStorage`, where no Server
 * Component can reach it.
 *
 * An unknown slug is checked BEFORE the token, because a deleted poll is gone
 * for its creator too and "forbidden" would wrongly suggest it still exists.
 */
export const getManageView = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<Result<ManageView>> => {
  const poll = await prisma.poll.findUnique({
    where: { slug: args.slug },
    select: { ...pollColumns, creatorToken: true },
  });
  if (poll === null) return { ok: false, error: "unknown-poll" };
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  const [options, row, lastVoteAt] = await Promise.all([
    /*
     * `countedOptionsFor`, always. The creator always sees the counts:
     * `show_results_before_vote` exists so a running total cannot anchor a
     * VOTER's first vote, and applying it to the person who set it would
     * withhold a poll's results from its owner.
     */
    countedOptionsFor(poll.id),
    tallyRowFor(poll.id),
    lastVoteAtFor(poll.id),
  ]);

  return {
    ok: true,
    data: {
      poll: publicPoll(poll),
      options,
      respondentCount: row.respondentCount,
      lastVoteAt,
    },
  };
};

export const setPollOpen = async (args: {
  slug: string;
  creatorToken: string;
  isOpen: boolean;
}): Promise<Result<Poll>> => {
  const poll = await prisma.poll.findUnique({
    where: { slug: args.slug },
    select: { id: true, creatorToken: true, closesAt: true },
  });
  if (poll === null) return { ok: false, error: "unknown-poll" };

  /*
   * Possession of the token is the whole permission model — there is nobody to
   * be, only a secret held or not. A client-supplied token is untrusted input
   * like any other field.
   */
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  /*
   * Reopening also clears a close time that has already passed. Without this,
   * `isEffectivelyOpen` would read the spent `closesAt` and shut the poll again
   * immediately, so Reopen would appear to do nothing. The close time has done
   * its job; keeping it would only serve to undo the creator's instruction.
   */
  const spent =
    args.isOpen &&
    poll.closesAt !== null &&
    poll.closesAt.getTime() <= Date.now();

  /*
   * THE ROW CAN VANISH BETWEEN THE CHECK AND THE WRITE. Two manage tabs, one
   * deleting while the other closes: Prisma raises P2025 and the Server Action
   * REJECTS, so the screen says "That didn't send. Try again." about a poll
   * that is gone. `unknown-poll` is the truth and the screen already has words
   * for it.
   */
  try {
    const updated = await prisma.poll.update({
      where: { id: poll.id },
      data: {
        isOpen: args.isOpen,
        // Nulled on reopen: nothing shows a previous closing time on an open poll.
        closedAt: args.isOpen ? null : new Date(),
        ...(spent ? { closesAt: null } : {}),
      },
      select: pollColumns,
    });
    return { ok: true, data: publicPoll(updated) };
  } catch (error) {
    if (isMissingRow(error)) return { ok: false, error: "unknown-poll" };
    throw error;
  }
};

export const deletePoll = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<Result<null>> => {
  const poll = await prisma.poll.findUnique({
    where: { slug: args.slug },
    select: { id: true, creatorToken: true },
  });
  if (poll === null) return { ok: false, error: "unknown-poll" };
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  /*
   * One statement. `ON DELETE CASCADE` takes the options, the votes, the
   * attempts and the tally row with it — which is what makes this one
   * statement instead of five in the right order. The slug stops resolving;
   * there is no undo.
   */
  try {
    await prisma.poll.delete({ where: { id: poll.id } });
  } catch (error) {
    /*
     * Already gone — two tabs, both pressing Delete. The second one succeeded
     * at what it wanted, so reporting a transport failure would be a lie about
     * the only operation here with no undo.
     */
    if (!isMissingRow(error)) throw error;
    return { ok: false, error: "unknown-poll" };
  }

  return { ok: true, data: null };
};
