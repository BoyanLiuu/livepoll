/*
 * Reconciling this voter's own vote response against what a broadcast has
 * already put on screen. The other half of B5; `tally-message.test.ts` is the
 * broadcast's half.
 */

import { describe, expect, it } from "vitest";
import { applyVoteResponse } from "@/lib/realtime/vote-response";
import type { Option, Tally } from "@/lib/schemas/poll";

const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";
const AT = 10;

const option = (id: string, position: number, voteCount: number): Option => ({
  id,
  label: `Answer ${position}`,
  position,
  voteCount,
});

const visible = (
  over: Partial<Extract<Tally, { resultsVisible: true }>> = {},
): Tally => ({
  resultsVisible: true,
  options: [option(A, 1, 4), option(B, 2, 7)],
  respondentCount: 11,
  mySelection: [A],
  lastVoteAt: new Date("2026-12-01T10:00:00Z"),
  version: AT,
  ...over,
});

const hidden = (
  over: Partial<Extract<Tally, { resultsVisible: false }>> = {},
): Tally => ({
  resultsVisible: false,
  options: [
    { id: A, label: "Answer 1", position: 1 },
    { id: B, label: "Answer 2", position: 2 },
  ],
  respondentCount: 11,
  mySelection: [],
  lastVoteAt: null,
  version: AT,
  ...over,
});

describe("a response older than the screen", () => {
  it("keeps the screen's counts and takes only the selection", () => {
    /*
     * THE RACE B5 EXISTS FOR.
     *
     *   1. Alice's vote commits. Her `getTally` reads the counts at version 11.
     *   2. Before her response arrives, Bob's vote commits and broadcasts
     *      version 12. Alice's screen applies Bob's numbers.
     *   3. Her own response lands describing a world before Bob voted.
     *
     * `setTally(result.data)` — which is what A7 wrote and B4 left alone —
     * applies step 3 and a bar drops by one on the projector. That is
     * indistinguishable from the lost update this project promises cannot
     * happen, and the transaction was correct the whole time.
     */
    const onScreen = visible({
      options: [option(A, 1, 5), option(B, 2, 9)],
      respondentCount: 14,
      version: 12,
    });
    const response = visible({
      options: [option(A, 1, 5), option(B, 2, 7)],
      respondentCount: 12,
      mySelection: [B],
      version: 11,
    });

    const merged = applyVoteResponse(onScreen, response);

    // Bob's numbers survive — Alice's own vote is already inside them, because
    // his broadcast was a full snapshot taken after her commit.
    expect(merged.resultsVisible && merged.options).toEqual([
      option(A, 1, 5),
      option(B, 2, 9),
    ]);
    expect(merged.respondentCount).toBe(14);
    expect(merged.version).toBe(12);
    // But the response is the only thing that knows where Alice ended up.
    expect(merged.mySelection).toEqual([B]);
  });
});

describe("a response at least as new as the screen", () => {
  it("is taken whole", () => {
    const response = visible({
      options: [option(A, 1, 6), option(B, 2, 7)],
      respondentCount: 13,
      mySelection: [B],
      version: AT + 1,
    });

    expect(applyVoteResponse(visible(), response)).toEqual(response);
  });

  it("is taken whole at an EQUAL version too", () => {
    /*
     * The equal case is deliberate. A response carrying the same version
     * carries the same counts, so there is nothing to protect — and taking it
     * keeps this function's output identical to the server's answer rather
     * than a merge of two things that agree.
     */
    const response = visible({ mySelection: [B], version: AT });
    expect(applyVoteResponse(visible(), response)).toEqual(response);
  });
});

describe("the first vote on a results-hidden poll", () => {
  it("takes the response whole, because that is the reveal", () => {
    /*
     * THE CASE A NAIVE VERSION GATE BREAKS. This is the one moment
     * `resultsVisible` turns true, and the response is the only thing holding
     * counts — the screen has `BallotOption`s with no numbers in them at all.
     * Gating it on version would leave a voter who just earned the results
     * looking at a ballot, which is the opposite of what voting bought them.
     */
    const response = visible({ mySelection: [A], version: AT + 1 });

    const merged = applyVoteResponse(hidden(), response);

    expect(merged.resultsVisible).toBe(true);
    expect(merged.resultsVisible && merged.options).toEqual(response.options);
  });

  it("does so even when the response is behind the screen's version", () => {
    /*
     * A broadcast from somebody else's vote advances a NON-voter's version
     * while carrying no counts, so by the time this voter's first response
     * arrives the screen can legitimately be ahead of it. There is still
     * nothing on screen to protect.
     */
    const onScreen = hidden({ version: 99 });
    const response = visible({ mySelection: [A], version: 12 });

    const merged = applyVoteResponse(onScreen, response);

    expect(merged.resultsVisible).toBe(true);
    expect(merged.resultsVisible && merged.options).toEqual(response.options);
  });
});

describe("what the response always decides", () => {
  it("the selection, in every branch", () => {
    // A7's sequencer has already dropped superseded responses, so whatever
    // reaches here is this voter's latest intent as the server recorded it.
    for (const [current, response] of [
      [visible(), visible({ mySelection: [B], version: AT + 1 })],
      [visible({ version: 50 }), visible({ mySelection: [B], version: 1 })],
      [hidden(), visible({ mySelection: [B], version: AT + 1 })],
    ] as const) {
      expect(applyVoteResponse(current, response).mySelection).toEqual([B]);
    }
  });
});
