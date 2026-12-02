/*
 * The percentage maths. The plan names two cases for this file by hand — a
 * zero denominator, and a multi-answer poll whose bars sum past 100% — because
 * both are correct behaviour that looks like a bug.
 */

import { describe, expect, it } from "vitest";
import { shareOf, shareText, voteText } from "@/lib/tally";
import type { Option } from "@/lib/schemas/poll";

const option = (voteCount: number, id = "o"): Option => ({
  id,
  label: "An answer",
  position: 1,
  voteCount,
});

describe("shareOf", () => {
  it("does not divide by zero when nobody has answered", () => {
    expect(shareOf(option(0), 0)).toEqual({ exact: 0, whole: 0 });
    // Guards the arithmetic, not just the guard: NaN would pass a truthiness check.
    expect(Number.isNaN(shareOf(option(0), 0).exact)).toBe(false);
  });

  it("takes people as the denominator, not selections", () => {
    // 7 of 10 people chose it.
    expect(shareOf(option(7), 10).whole).toBe(70);
  });

  it("lets a multi-answer poll's bars sum past 100%", () => {
    /*
     * The fixture's shape: 61 selections from 34 people. Summing to ~179% is
     * correct — people picked more than one thing — and is what Reddit and X
     * do. Dividing by selections instead would force the total to 100 and
     * answer a question nobody asked.
     */
    const counts = [14, 9, 17, 12, 9];
    const total = counts
      .map((count) => shareOf(option(count), 34).exact)
      .reduce((sum, share) => sum + share, 0);
    expect(Math.round(total)).toBe(179);
    expect(total).toBeGreaterThan(100);
  });

  it("gives one person's single vote the full bar", () => {
    expect(shareOf(option(1), 1).whole).toBe(100);
  });
});

describe("shareText", () => {
  it("never reports a real vote as 0%", () => {
    // 1 of 500 rounds to 0, and "0%" beside a count of 1 denies the vote.
    const share = shareOf(option(1), 500);
    expect(share.whole).toBe(0);
    expect(shareText(share)).toBe("<1%");
  });

  it("reports a genuine nothing as 0%", () => {
    expect(shareText(shareOf(option(0), 10))).toBe("0%");
  });

  it("rounds to whole per cent otherwise", () => {
    expect(shareText(shareOf(option(1), 3))).toBe("33%");
  });
});

describe("voteText", () => {
  it("counts in words that agree with the number", () => {
    expect(voteText(0)).toBe("0 votes");
    expect(voteText(1)).toBe("1 vote");
    expect(voteText(2)).toBe("2 votes");
  });
});
