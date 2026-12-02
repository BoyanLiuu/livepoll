/*
 * Per-option sequence numbers for in-flight mutations.
 *
 * Two requests on one option have no ordering guarantee. Tap an answer, tap it
 * again quickly, and the second response can arrive first — so applying every
 * response as it lands leaves the selection showing whatever the *earlier*
 * request said, which is a state the voter already moved on from. No error, no
 * warning: the screen simply disagrees with the last thing they did.
 *
 * The fix is to number each request per option and ignore a response that is no
 * longer the newest for that option.
 *
 * THE CALLER CHOOSES THE SCOPE, and the right scope is whatever the tap writes.
 *
 * On a pick-any poll each answer is an independent toggle, so the key is the
 * option id and a single shared counter would discard responses that are still
 * perfectly valid. On a one-answer-each poll every tap writes the same single
 * selection — a tap on B moves the vote off A — so those taps DO race, and they
 * must share one key. Keying by option there leaves a late reply for the
 * abandoned answer still "current" for its own key, and applying it flips the
 * selection back to an answer the voter already left.
 *
 * That is why this module takes a key rather than an option: it cannot know
 * which of the two a poll is.
 *
 * This discards stale RESPONSES. It does nothing about duplicate REQUESTS,
 * which is why `castVote` has to be safe to repeat: a retry after a lost
 * response must not destroy a vote. That property lives in the service, and at
 * B3 in `UNIQUE (poll_id, voter_token, option_id)`.
 */

export type Sequencer = {
  /** Claims the next number for this key and returns it. */
  issue: (key: string) => number;
  /** Whether that number is still the newest issued for the key. */
  isCurrent: (key: string, issued: number) => boolean;
};

export const createSequencer = (): Sequencer => {
  const latest = new Map<string, number>();

  return {
    issue: (key) => {
      const next = (latest.get(key) ?? 0) + 1;
      latest.set(key, next);
      return next;
    },
    isCurrent: (key, issued) => latest.get(key) === issued,
  };
};
