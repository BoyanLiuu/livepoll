/*
 * What arrives on `poll:<id>`, and what it is allowed to do to a tally.
 *
 * PURE, AND SEPARATE FROM THE HOOK ON PURPOSE. The rule below is the security
 * boundary of the whole realtime path, and a rule that can only be tested by
 * mounting a component and faking a WebSocket does not get tested.
 *
 * PARSED, NOT TRUSTED. The payload crosses a public channel: anyone holding the
 * publishable key can publish to `poll:<id>` as easily as subscribe to it, so
 * this message is untrusted input exactly like a request body. An unparsed
 * `payload.options` reaching the renderer is how a stranger rewrites the bars
 * on someone's projector.
 */

import { z } from "zod";
import type { Tally } from "@/lib/schemas/poll";

/*
 * `voteCount` is `int().nonnegative()` rather than `number()`: the column has a
 * `CHECK (vote_count >= 0)` behind it, so a negative here means the message did
 * not come from our trigger, and rendering a negative bar width is the visible
 * symptom we would rather not debug.
 */
const broadcastOptionSchema = z.object({
  id: z.uuid(),
  voteCount: z.int().nonnegative(),
});

export const tallyMessageSchema = z.object({
  pollId: z.uuid(),
  /*
   * `poll_tallies.version`. The ordering key for everything below: a message
   * whose version is not newer than what is on screen is discarded whole,
   * which is what makes two writers and two triggers safe.
   */
  version: z.int().nonnegative(),
  respondentCount: z.int().nonnegative(),
  /*
   * NULL IS MEANINGFUL AND IS NOT "no options". It is the trigger saying "this
   * poll hides its results, so I am not putting counts on a public topic" —
   * which a subscriber who HAS voted answers by refetching, and one who has not
   * ignores. An empty array would mean a poll with no answers, which cannot
   * happen, so the two are kept distinguishable.
   */
  options: z.array(broadcastOptionSchema).nullable(),
  lastVoteAt: z.string().nullable(),
  at: z.string(),
});

export type TallyMessage = z.infer<typeof tallyMessageSchema>;

/**
 * Takes the server's numbers and keeps THIS browser's selection.
 *
 * THE BUG THIS EXISTS FOR. A refetch is a round trip, and A7 deliberately lets
 * a vote be in flight while the voter taps again — so the server can answer
 * "you are on A" while the screen has already optimistically moved to B, and
 * applying its `mySelection` wholesale flips the radio back to A until the
 * vote's own response lands. That is the exact flicker A7's sequence numbers
 * were built to prevent, reintroduced through a second channel the vote
 * sequencer knows nothing about.
 *
 * So the refetch is authoritative about COUNTS and the local tally is
 * authoritative about SELECTION, which is also the division
 * `applyTallyMessage` already uses for the patch path. A rejected vote is A7's
 * rollback to undo, not this.
 *
 * B5 is where the two writers are properly reconciled; this keeps the newer
 * channel from undoing the older one in the meantime.
 */
export const withLocalSelection = (
  server: Tally,
  mySelection: string[],
): Tally => ({ ...server, mySelection });

/**
 * Applies a refetched tally, or refuses it as older than the screen.
 *
 * THE HOLE THIS CLOSES. The refetch has its own sequencer, but that only orders
 * refetches against EACH OTHER — it knows nothing about broadcasts. So:
 *
 *   1. a message at version 11 lands with no counts; a refetch goes out
 *   2. another vote's message at version 12 lands and is applied
 *   3. the refetch answers with the state at version 11
 *
 * Applying step 3 does not merely show stale counts — it sets `version` BACK to
 * 11, so the next message at 12 is discarded as not-newer and the screen stays
 * wrong until version 13. Refusing it is safe: if step 2's message also
 * withheld counts it issued its own refetch, which supersedes this one anyway.
 */
export const applyRefetch = (
  current: Tally,
  server: Tally,
  mySelection: string[],
): Tally | null =>
  server.version < current.version
    ? null
    : withLocalSelection(server, mySelection);

/**
 * The result of applying a message.
 *
 * A UNION, so "this message was not newer" cannot be mistaken for "here is the
 * new tally". The caller has to read `applied` before it can reach a tally,
 * which is the difference between discarding a stale message and quietly
 * applying it.
 */
export type Applied =
  | { applied: false; reason: "not-newer" }
  | {
      applied: true;
      tally: Tally;
      /**
       * True only when this viewer may see counts AND the message carried
       * none. The hook turns this into one `getTally` call; everything else is
       * patched from the payload and costs no round trip.
       */
      needsRefetch: boolean;
    };

const parsedDate = (value: string | null): Date | null => {
  if (value === null) return null;
  const date = new Date(value);
  // An unparseable timestamp becomes "no last vote" rather than an Invalid Date
  // that renders as "Invalid Date" in the detail row.
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Applies a broadcast to the tally on screen.
 *
 * THE RULE, and it is the same one `services/poll.ts` enforces for HTTP: a
 * viewer who may not see counts is not given counts. Here that is nearly free,
 * because `Tally` is discriminated on `resultsVisible` — the hidden branch has
 * nowhere to put a `voteCount`, so the compiler refuses the leak rather than
 * relying on this function remembering to.
 *
 * `resultsVisible` is NEVER changed by a message. It is the server's decision,
 * it depends on who is asking, and a broadcast is the same bytes for everyone
 * on the topic — so a message that could flip it would be one subscriber's
 * state deciding another's.
 */
export const applyTallyMessage = (
  current: Tally,
  message: TallyMessage,
): Applied => {
  /*
   * NOT NEWER, SO NOT APPLIED. Two reasons this fires in normal operation,
   * both by design:
   *
   *   - ONE VOTE SENDS TWO MESSAGES. The `options` and `poll_tallies` triggers
   *     both fire, and since B5 deferred them to commit both carry the same
   *     final snapshot at the same version. The second is a duplicate, and
   *     discarding it here is cheaper than re-rendering identical bars.
   *   - THE VOTER'S OWN RESPONSE MAY HAVE LANDED FIRST, already carrying this
   *     version. Applying the message again would be harmless but pointless.
   *
   * And one that is not routine: a message held up behind a slower one, which
   * would otherwise walk the counts backwards.
   */
  if (message.version <= current.version) {
    return { applied: false, reason: "not-newer" };
  }

  const common = {
    respondentCount: message.respondentCount,
    version: message.version,
    mySelection: current.mySelection,
    lastVoteAt: parsedDate(message.lastVoteAt),
  };

  /*
   * HIDDEN: patch the public fields and stop. No refetch — this viewer has
   * nothing further to learn, because the only thing the message withheld is
   * the thing they have not earned. `current.options` is carried through
   * unchanged: they are `BallotOption`s, with no counts to go stale.
   */
  if (!current.resultsVisible) {
    return {
      applied: true,
      tally: { ...common, resultsVisible: false, options: current.options },
      needsRefetch: false,
    };
  }

  /*
   * VISIBLE but the message carried no counts: a hidden-results poll where
   * this viewer has voted. The numbers exist and they are entitled to them,
   * and the topic is the wrong place to have sent them — so this is the one
   * path that costs a round trip, and `getTally` is what decides again, on the
   * server, that they may have it.
   */
  if (message.options === null) {
    return {
      applied: true,
      tally: { ...common, resultsVisible: true, options: current.options },
      needsRefetch: true,
    };
  }

  /*
   * VISIBLE and the counts arrived. Patched BY ID onto the options already on
   * screen rather than replacing the list: the message carries no labels and
   * no positions, so rebuilding the list from it would drop both. An option
   * the message does not mention keeps its current count — which is what makes
   * two triggers firing for one vote idempotent instead of racy.
   */
  const counts = new Map(message.options.map((o) => [o.id, o.voteCount]));

  return {
    applied: true,
    tally: {
      ...common,
      resultsVisible: true,
      options: current.options.map((option) => {
        const voteCount = counts.get(option.id);
        return voteCount === undefined ? option : { ...option, voteCount };
      }),
    },
    needsRefetch: false,
  };
};
