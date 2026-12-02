import { describe, expect, it } from "vitest";
import { createSequencer } from "@/lib/sequence";

describe("createSequencer", () => {
  it("makes the newest issue for an option the current one", () => {
    const seq = createSequencer();
    const first = seq.issue("o-1");
    const second = seq.issue("o-1");

    // The stale response: issued first, arriving second.
    expect(seq.isCurrent("o-1", first)).toBe(false);
    expect(seq.isCurrent("o-1", second)).toBe(true);
  });

  it("counts options separately, so one tap does not stale another", () => {
    const seq = createSequencer();
    const a = seq.issue("o-1");
    const b = seq.issue("o-2");
    /*
     * A global counter would discard `a` here, though nothing about tapping a
     * different answer makes the first response wrong.
     */
    expect(seq.isCurrent("o-1", a)).toBe(true);
    expect(seq.isCurrent("o-2", b)).toBe(true);
  });

  it("treats a number it never issued as not current", () => {
    const seq = createSequencer();
    expect(seq.isCurrent("o-1", 1)).toBe(false);
    seq.issue("o-1");
    expect(seq.isCurrent("o-1", 99)).toBe(false);
  });
});
