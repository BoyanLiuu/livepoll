/*
 * The guess a tap makes before the server answers. These mirror the three cases
 * the service implements, because the whole risk of an optimistic update is the
 * two disagreeing.
 */

import { describe, expect, it } from "vitest";
import { applyTap } from "@/lib/optimistic";
import type { Tally } from "@/lib/schemas/poll";

/* Visible by default: the counts are what most of these cases are about. */
const tally = (over: Partial<Extract<Tally, { resultsVisible: true }>> = {}) =>
  ({
    options: [
      { id: "a", label: "A", position: 1, voteCount: 10 },
      { id: "b", label: "B", position: 2, voteCount: 5 },
    ],
    respondentCount: 15,
    mySelection: [],
    lastVoteAt: null,
    version: 1,
    resultsVisible: true,
    ...over,
  }) satisfies Tally;

/* A withheld tally, whose options carry no counts at all. */
const hiddenTally = (
  over: Partial<Extract<Tally, { resultsVisible: false }>> = {},
) =>
  ({
    options: [
      { id: "a", label: "A", position: 1 },
      { id: "b", label: "B", position: 2 },
    ],
    respondentCount: 15,
    mySelection: [],
    lastVoteAt: null,
    version: 1,
    resultsVisible: false,
    ...over,
  }) satisfies Tally;

const countOf = (t: Tally, id: string) =>
  t.resultsVisible
    ? t.options.find((option) => option.id === id)?.voteCount
    : undefined;

describe("applyTap when the tally is visible", () => {
  it("adds a first vote and a respondent", () => {
    const next = applyTap(tally(), { optionId: "a", allowMultiple: false });
    expect(next.mySelection).toEqual(["a"]);
    expect(countOf(next, "a")).toBe(11);
    expect(next.respondentCount).toBe(16);
  });

  it("moves a single-answer vote without changing the total or the respondents", () => {
    const next = applyTap(tally({ mySelection: ["a"] }), {
      optionId: "b",
      allowMultiple: false,
    });
    expect(next.mySelection).toEqual(["b"]);
    expect(countOf(next, "a")).toBe(9);
    expect(countOf(next, "b")).toBe(6);
    // Still one person, and the same one.
    expect(next.respondentCount).toBe(15);
  });

  it("deselects on a pick-any poll and drops the respondent with their last pick", () => {
    const next = applyTap(tally({ mySelection: ["a"] }), {
      optionId: "a",
      allowMultiple: true,
    });
    expect(next.mySelection).toEqual([]);
    expect(countOf(next, "a")).toBe(9);
    expect(next.respondentCount).toBe(14);
  });

  it("keeps the respondent when a pick-any voter still holds another", () => {
    const next = applyTap(tally({ mySelection: ["a", "b"] }), {
      optionId: "a",
      allowMultiple: true,
    });
    expect(next.mySelection).toEqual(["b"]);
    expect(next.respondentCount).toBe(15);
  });

  it("is a no-op when a single-answer voter taps their own answer again", () => {
    const before = tally({ mySelection: ["a"] });
    const next = applyTap(before, { optionId: "a", allowMultiple: false });
    /*
     * The property A7 rests on: a repeat is safe. A toggle here would delete
     * the vote on a retry after a lost response.
     */
    expect(next).toBe(before);
  });

  it("never guesses a count below zero", () => {
    const next = applyTap(
      tally({
        options: [{ id: "a", label: "A", position: 1, voteCount: 0 }],
        mySelection: ["a"],
        respondentCount: 0,
      }),
      { optionId: "a", allowMultiple: true },
    );
    expect(countOf(next, "a")).toBe(0);
    expect(next.respondentCount).toBe(0);
  });
});

describe("applyTap when the tally is hidden", () => {
  const hidden = hiddenTally();

  it("moves the selection and leaves the respondent count alone", () => {
    const next = applyTap(hidden, { optionId: "a", allowMultiple: false });
    expect(next.mySelection).toEqual(["a"]);
    /*
     * An optimistic increment here would reveal numbers the voter has not
     * earned — and a rejection would then take them away, which reads as a
     * glitch rather than a rejection. There is nothing to increment anyway:
     * a withheld tally carries no counts.
     */
    expect(next.respondentCount).toBe(15);
    expect(next.resultsVisible).toBe(false);
  });

  it("never reveals the tally on its own word", () => {
    const next = applyTap(hidden, { optionId: "a", allowMultiple: false });
    expect(next.resultsVisible).toBe(false);
  });
});

describe("applyTap and lastVoteAt", () => {
  it("leaves it to the server rather than guessing from the client clock", () => {
    const stamp = new Date("2026-11-12T09:41:00Z");
    const next = applyTap(tally({ lastVoteAt: stamp }), {
      optionId: "a",
      allowMultiple: false,
    });
    expect(next.lastVoteAt).toEqual(stamp);
  });
});
