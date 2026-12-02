/*
 * The business logic. Plain arguments in, plain data out — no `Request`, no
 * `Response`, no React. That shape is the point: it is what lets the
 * concurrency load tests call the real vote path directly instead of
 * reimplementing it, and it is why B3 can replace the body of this module with
 * Prisma and change nothing above it.
 *
 * PHASE A: every function below is backed by `_store.ts`, an in-memory map.
 * The signatures are final; the implementations are not. At B3 the imports from
 * `./_store` go, `cast_vote` takes over the vote path, and the derived counts
 * here become reads of the columns Postgres maintains.
 *
 * There is no artificial delay and no failure switch. A Server Action is a real
 * HTTP POST even when the data behind it is fake, so DevTools throttling makes
 * the pending state visible and offline mode makes a vote fail.
 */

import type {
  BallotOption,
  CreatePoll,
  CreatePollResult,
  ManageView,
  Option,
  Poll,
  PollView,
  Result,
  Tally,
} from "@/lib/schemas/poll";
import { store, type StoredPoll } from "@/lib/services/_store";
import { randomSlug } from "@/lib/services/slug";

/*
 * A scheduled close is enforced on read and on write, not by a background job.
 * Nothing in the plan runs one, and Vercel's Hobby scheduler is daily — which
 * cannot honour a close time set for 14:30. So `isOpen` on the wire means "open
 * right now": the stored flag AND a close time that has not arrived.
 *
 * `closedAt` stays the record of a *manual* close. An auto-closed poll has
 * `closedAt: null` and a `closesAt` in the past, which is how the two are told
 * apart.
 */
const isEffectivelyOpen = (poll: StoredPoll): boolean =>
  poll.isOpen &&
  (poll.closesAt === null || poll.closesAt.getTime() > Date.now());

const bySlug = (slug: string): StoredPoll | undefined => {
  for (const poll of store.polls.values()) if (poll.slug === slug) return poll;
  return undefined;
};

/*
 * The shape callers get. Fields are listed rather than spread-with-omit, and
 * that is deliberate: an allowlist keeps a column added later OUT by default,
 * where `{ creatorToken: _, ...rest }` would pass it through the moment it
 * existed. This is the one function whose whole job is withholding a secret, so
 * it should fail closed.
 */
const publicPoll = (poll: StoredPoll): Poll => ({
  id: poll.id,
  slug: poll.slug,
  question: poll.question,
  isOpen: isEffectivelyOpen(poll),
  allowMultiple: poll.allowMultiple,
  showResultsBeforeVote: poll.showResultsBeforeVote,
  /*
   * Copied, not aliased. The store holds these `Date` objects, and handing out
   * the same instances lets a caller mutate a row from the outside. At B3
   * Prisma returns a fresh object per query, so anything that quietly relied on
   * two "copies" being one object would change behaviour at the swap this seam
   * exists to make uneventful.
   */
  closesAt: poll.closesAt === null ? null : new Date(poll.closesAt),
  closedAt: poll.closedAt === null ? null : new Date(poll.closedAt),
  createdAt: new Date(poll.createdAt),
});

/** The ballot: the answers, in order, and nothing about how they are doing. */
const ballotFor = (pollId: string): BallotOption[] =>
  [...store.options.values()]
    .filter((option) => option.pollId === pollId)
    .sort((a, b) => a.position - b.position)
    .map(({ id, label, position }) => ({ id, label, position }));

const optionsFor = (pollId: string): Option[] =>
  ballotFor(pollId).map(({ id, label, position }) => ({
    id,
    label,
    position,
    /*
     * Counted from the votes rather than stored beside them. Postgres keeps a
     * denormalised `options.vote_count` that `cast_vote` maintains, because a
     * count derived on read cannot be incremented atomically under load —
     * which is the whole concurrency argument. Here the data is small and
     * single-threaded, so deriving it removes any chance of the two
     * disagreeing while the real mechanism does not exist yet.
     */
    voteCount: store.votes.filter((vote) => vote.optionId === id).length,
  }));

/** People, not selections — the denominator a percentage is taken against. */
const respondentsFor = (pollId: string): number =>
  new Set(
    store.votes
      .filter((vote) => vote.pollId === pollId)
      .map((vote) => vote.voterToken),
  ).size;

const selectionFor = (pollId: string, voterToken: string): string[] =>
  store.votes
    .filter((vote) => vote.pollId === pollId && vote.voterToken === voterToken)
    .map((vote) => vote.optionId);

/*
 * `max(votes.created_at)` — a *changed* vote does not move it. §5 defines the
 * field this way and rejects the alternative by name: a change also patches
 * `options`, so "last vote" would jump for something that was not a new vote.
 */
const lastVoteAtFor = (pollId: string): Date | null => {
  const times = store.votes
    .filter((vote) => vote.pollId === pollId)
    .map((vote) => vote.createdAt.getTime());
  return times.length === 0 ? null : new Date(Math.max(...times));
};

/*
 * THE ONE PLACE THE COUNTS ARE HANDED OUT, and the one place that decides
 * whether they may be. Every read goes through here — the vote page, a vote's
 * response, and `getTally` — so a caller cannot assemble a tally that carries
 * counts it should not have.
 */
const tallyFor = (pollId: string, voterToken: string): Tally => {
  const poll = store.polls.get(pollId);
  const mySelection = selectionFor(pollId, voterToken);
  const common = {
    respondentCount: respondentsFor(pollId),
    mySelection,
    lastVoteAt: lastVoteAtFor(pollId),
  };

  /*
   * Results default to hidden so a running total cannot anchor a first vote.
   * Having voted earns sight of it; so does the creator having said so.
   */
  const resultsVisible =
    (poll?.showResultsBeforeVote ?? false) || mySelection.length > 0;

  return resultsVisible
    ? { ...common, resultsVisible: true, options: optionsFor(pollId) }
    : { ...common, resultsVisible: false, options: ballotFor(pollId) };
};

export const createPoll = async (
  input: CreatePoll,
): Promise<CreatePollResult> => {
  /*
   * Retried on collision rather than trusted. Eight base62 characters make a
   * repeat vanishingly unlikely, but `UNIQUE (slug)` in Postgres is what makes
   * this correct instead of hopeful, and the retry is the same path a reissued
   * value would take.
   */
  let slug = randomSlug();
  while (bySlug(slug) !== undefined) slug = randomSlug();

  const id = crypto.randomUUID();
  const creatorToken = crypto.randomUUID();

  store.polls.set(id, {
    id,
    slug,
    question: input.question,
    isOpen: true,
    allowMultiple: input.allowMultiple,
    showResultsBeforeVote: input.showResultsBeforeVote,
    closesAt: input.closesAt ?? null,
    closedAt: null,
    createdAt: new Date(),
    creatorToken,
  });

  input.options.forEach((option, index) => {
    const optionId = crypto.randomUUID();
    store.options.set(optionId, {
      id: optionId,
      pollId: id,
      label: option.label,
      position: index + 1,
    });
  });

  /*
   * The token goes back to the caller because only the browser can write
   * `localStorage`. This response is the one and only time it crosses — never
   * on a read, and never on the vote page, where it would sit in page source
   * for every voter.
   */
  return { slug, creatorToken };
};

export const getPollView = async (
  slug: string,
  voterToken: string,
): Promise<PollView | null> => {
  const poll = bySlug(slug);
  if (poll === undefined) return null;

  /*
   * The same `tallyFor` the vote path uses, rather than a second assembly of
   * the same fields. The visibility rule was written twice before, which is one
   * copy too many for a rule that decides what leaves the server.
   */
  return { poll: publicPoll(poll), tally: tallyFor(poll.id, voterToken) };
};

export const getTally = async (
  pollId: string,
  voterToken: string,
): Promise<Result<Tally>> => {
  if (!store.polls.has(pollId)) return { ok: false, error: "unknown-poll" };
  return { ok: true, data: tallyFor(pollId, voterToken) };
};

/**
 * Sets this voter's selection on one option. Not "add a vote" — setting is safe
 * to repeat and safe to lose, where an increment is neither.
 *
 * Three cases, exactly as §4 has them: no vote on this option yet, insert; a
 * single-answer poll with a vote elsewhere, move it; a multi-answer poll where
 * this option is already chosen, deselect. Every tap commits — there is no
 * confirm step, so a multi-answer voter's picks land one at a time.
 */
export const castVote = async (args: {
  pollId: string;
  optionId: string;
  voterToken: string;
  /*
   * Unread until B2 adds the `(ip_hash, poll_id)` rate limit inside
   * `cast_vote`, and present now anyway because this is a final signature.
   * It has to be a parameter rather than something read from the request
   * further down, so B7's load tests can hand each simulated voter its own
   * hash — 500 votes sharing one is exactly what the limiter rejects, and the
   * alternative is a test-only bypass, which is production code whose purpose
   * is to be switched off.
   */
  ipHash: string;
}): Promise<Result<Tally>> => {
  const { pollId, optionId, voterToken } = args;

  const poll = store.polls.get(pollId);
  if (poll === undefined) return { ok: false, error: "unknown-poll" };

  const option = store.options.get(optionId);
  if (option === undefined || option.pollId !== pollId) {
    return { ok: false, error: "unknown-option" };
  }

  if (!isEffectivelyOpen(poll)) return { ok: false, error: "poll-closed" };

  const mine = store.votes.filter(
    (vote) => vote.pollId === pollId && vote.voterToken === voterToken,
  );
  const onThisOption = mine.find((vote) => vote.optionId === optionId);

  if (onThisOption !== undefined && poll.allowMultiple) {
    // Pick-any: tapping a chosen option takes it back.
    store.votes = store.votes.filter((vote) => vote !== onThisOption);
  } else if (onThisOption !== undefined) {
    /*
     * One answer each, and this is already their answer, so there is nothing to
     * do. A no-op rather than a deselect — and the distinction is load-bearing
     * rather than pedantic. §5 relies on this call being "set my selection"
     * rather than a toggle, because setting is safe to repeat and safe to lose
     * where a toggle applied twice is wrong. Sequence numbers discard stale
     * *responses*, not duplicate *requests*, so a retry after a lost response
     * must not delete the voter's vote. At B3 the same property comes from
     * `UNIQUE (poll_id, voter_token, option_id)`, where a duplicate insert
     * conflicts instead of destroying anything.
     */
  } else if (!poll.allowMultiple && mine.length > 0) {
    // One answer each, so this moves the existing vote rather than adding one.
    mine[0].optionId = optionId;
    mine[0].changedAt = new Date();
  } else {
    store.votes.push({
      pollId,
      optionId,
      voterToken,
      createdAt: new Date(),
      changedAt: null,
    });
  }

  return { ok: true, data: tallyFor(pollId, voterToken) };
};

/**
 * The manage screen's data, or a refusal.
 *
 * The one READ that needs the creator token, because the screen it feeds is
 * client-rendered — `creator_token` lives in `localStorage`, where no Server
 * Component can reach it, so the gate cannot sit where the page is produced.
 *
 * Refuses exactly as the mutations do, and in the same order: an unknown slug
 * before a token check, because a deleted poll is gone for its creator too and
 * "forbidden" would wrongly suggest it still exists.
 */
export const getManageView = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<Result<ManageView>> => {
  const poll = bySlug(args.slug);
  if (poll === undefined) return { ok: false, error: "unknown-poll" };
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  return {
    ok: true,
    data: {
      poll: publicPoll(poll),
      /*
       * `optionsFor`, not `tallyFor`. The creator always sees the counts — the
       * hidden-results setting is about not anchoring a voter's first vote, and
       * the person who set it is owed the results of their own poll.
       */
      options: optionsFor(poll.id),
      respondentCount: respondentsFor(poll.id),
      lastVoteAt: lastVoteAtFor(poll.id),
    },
  };
};

export const setPollOpen = async (args: {
  slug: string;
  creatorToken: string;
  isOpen: boolean;
}): Promise<Result<Poll>> => {
  const poll = bySlug(args.slug);
  if (poll === undefined) return { ok: false, error: "unknown-poll" };

  /*
   * Possession of the token is the whole permission model — there is nobody to
   * be, only a secret held or not. A client-supplied token is untrusted input
   * like any other field.
   */
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  poll.isOpen = args.isOpen;
  // Nulled on reopen: nothing ever shows a previous closing time on an open poll.
  poll.closedAt = args.isOpen ? null : new Date();

  /*
   * Reopening also clears a close time that has already passed. Without this,
   * `isEffectivelyOpen` would read the spent `closesAt` and shut the poll again
   * immediately, so Reopen would appear to do nothing. The close time has done
   * its job; keeping it would only serve to undo the creator's instruction.
   */
  if (
    args.isOpen &&
    poll.closesAt !== null &&
    poll.closesAt.getTime() <= Date.now()
  ) {
    poll.closesAt = null;
  }

  return { ok: true, data: publicPoll(poll) };
};

export const deletePoll = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<Result<null>> => {
  const poll = bySlug(args.slug);
  if (poll === undefined) return { ok: false, error: "unknown-poll" };
  if (poll.creatorToken !== args.creatorToken) {
    return { ok: false, error: "forbidden" };
  }

  // What `ON DELETE CASCADE` does in Postgres. The slug stops resolving; no undo.
  for (const [id, option] of store.options)
    if (option.pollId === poll.id) store.options.delete(id);
  store.votes = store.votes.filter((vote) => vote.pollId !== poll.id);
  store.polls.delete(poll.id);

  return { ok: true, data: null };
};
