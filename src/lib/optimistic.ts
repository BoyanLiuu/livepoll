/*
 * What a tap looks like before the server has answered.
 *
 * This duplicates the three cases `castVote` implements, which is inherent to
 * an optimistic update rather than an oversight — something has to guess, and
 * the guess has to match. Two things keep the duplication honest: it is one
 * pure function rather than logic smeared through a component, and the server's
 * response always overwrites it, so a wrong guess is corrected rather than
 * compounded.
 */

import type { Tally } from "@/lib/schemas/poll";

/**
 * The tally as it will look if the tap succeeds.
 *
 * **The selection is always optimistic. The counts are not.**
 *
 * Results default to hidden, so an optimistic increment on a first vote would
 * reveal numbers the voter has not earned — and if the server then rejects the
 * vote, take them away again. That reads as a glitch rather than as a
 * rejection. So when the tally is not yet visible this moves the selection and
 * leaves every number alone, and `resultsVisible` only ever turns true on the
 * server's word.
 *
 * `lastVoteAt` is left alone for the same reason in miniature: guessing it from
 * the client's clock is the implementation §5 considered and rejected.
 *
 * The `resultsVisible: false` branch is not a choice this function makes — the
 * type gives it no counts to adjust. A withheld tally carries `BallotOption`s,
 * which have no `voteCount` at all, so "do not reveal what they have not
 * earned" is enforced by the compiler rather than by remembering.
 */
export const applyTap = (
  tally: Tally,
  { optionId, allowMultiple }: { optionId: string; allowMultiple: boolean },
): Tally => {
  const mine = tally.mySelection.includes(optionId);

  // One answer each, and this is already their answer: nothing to do.
  if (mine && !allowMultiple) return tally;

  const selection = mine
    ? // Pick-any, already chosen: the tap takes it back.
      tally.mySelection.filter((id) => id !== optionId)
    : allowMultiple
      ? [...tally.mySelection, optionId]
      : // One answer each: this replaces whatever they had.
        [optionId];

  /*
   * A withheld tally has no numbers to move: its options are `BallotOption`s.
   * Only the selection changes, and `resultsVisible` stays false — it turns
   * true on the server's word and never on a guess, because flipping it here is
   * the reveal itself.
   */
  if (!tally.resultsVisible) {
    return { ...tally, mySelection: selection };
  }

  const removed = mine ? [optionId] : [];
  const gained = mine ? [] : [optionId];
  // A single-answer move drops the previous pick as well as gaining the new one.
  const replaced =
    !mine && !allowMultiple
      ? tally.mySelection.filter((id) => id !== optionId)
      : [];

  const delta = (id: string) =>
    (gained.includes(id) ? 1 : 0) -
    (removed.includes(id) || replaced.includes(id) ? 1 : 0);

  return {
    ...tally,
    mySelection: selection,
    options: tally.options.map((option) => ({
      ...option,
      // Never below zero, however wrong the guess turns out to be.
      voteCount: Math.max(0, option.voteCount + delta(option.id)),
    })),
    /*
     * People, not selections. They become a respondent on their first pick and
     * stop being one when their last is taken back; a move changes nothing.
     */
    respondentCount:
      tally.mySelection.length === 0 && selection.length > 0
        ? tally.respondentCount + 1
        : tally.mySelection.length > 0 && selection.length === 0
          ? Math.max(0, tally.respondentCount - 1)
          : tally.respondentCount,
  };
};
