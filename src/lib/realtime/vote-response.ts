/*
 * B5: where the optimistic path meets a real broadcast.
 *
 * THE PROBLEM IN ONE SENTENCE. Two things write the tally on screen — this
 * voter's own `castVote` response and a broadcast from somebody else's vote —
 * and they are authoritative about different halves of it.
 *
 *   The RESPONSE knows whose selection it is. It was answered with this
 *   browser's cookie, and it is the only thing that may turn `resultsVisible`
 *   true, because earning the numbers by voting is a server decision.
 *
 *   A BROADCAST knows the counts. It is the same bytes for every spectator and
 *   says nothing about who anybody is.
 *
 * Neither is authoritative about the other's half, and until B5 both wrote the
 * whole thing. `applyTallyMessage` fixed the selection direction — a broadcast
 * keeps the local selection. This fixes the count direction: a response older
 * than what is on screen no longer walks the counts backwards.
 */

import type { Tally } from "@/lib/schemas/poll";

/**
 * Merges this voter's own vote response into what is on screen.
 *
 * A7's sequencer has already decided this response is not superseded by a
 * later tap, so its SELECTION is taken unconditionally. What is conditional is
 * the numbers.
 */
export const applyVoteResponse = (current: Tally, response: Tally): Tally => {
  /*
   * THE REVEAL. A first vote on a results-hidden poll is the one moment
   * `resultsVisible` turns true, and the response is the only thing holding
   * counts at that moment — the local tally has `BallotOption`s with no
   * numbers in them at all. So this transition takes the response whole, and
   * it cannot be version-gated: there is nothing on screen to keep.
   */
  if (!current.resultsVisible) return response;

  /*
   * A response at least as new as the screen: take it whole. The equal case is
   * deliberately included — a response carrying the same version carries the
   * same counts, so there is nothing to protect and taking it keeps this
   * function's output identical to the server's answer.
   */
  if (response.version >= current.version) return response;

  /*
   * OLDER THAN THE SCREEN. This is the race B5 exists for: Alice's vote
   * commits, her `getTally` reads the counts, and before her response arrives
   * Bob's vote commits and broadcasts. She applies Bob's numbers, then her own
   * response lands describing a world before Bob voted — and a bar drops by
   * one on a projector, which is precisely the lost update this project
   * promises cannot happen.
   *
   * So: her selection, the screen's numbers. Her own vote is already in those
   * numbers, because Bob's broadcast was a full snapshot taken after her
   * commit.
   */
  return { ...current, mySelection: response.mySelection };
};
