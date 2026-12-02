/*
 * The reduced-motion rule, which §10 makes a first-class path rather than a
 * courtesy. It lived as a ternary inside a JSX prop, where nothing could reach
 * it; these are the assertions that were impossible before it moved.
 */

import { describe, expect, it } from "vitest";
import { barTransition, dragTransition } from "@/lib/motion";

describe("the bar's transition", () => {
  it("jumps, rather than skipping the animation, under reduced motion", () => {
    /*
     * Zero duration and not `undefined`: one code path, so the final width
     * cannot differ between the two. A skipped animation is a second way of
     * arriving somewhere, and the two ways drift.
     */
    expect(barTransition(true)).toEqual({ duration: 0 });
  });

  it("uses the prototype's short duration and ease-out otherwise", () => {
    const transition = barTransition(false);
    expect(transition.duration).toBeGreaterThan(0);
    expect(transition.ease).toEqual([0.16, 1, 0.3, 1]);
  });

  it("always names a duration, so neither path inherits a library default", () => {
    for (const reduced of [true, false]) {
      expect(typeof barTransition(reduced).duration).toBe("number");
    }
  });
});

describe("the drag transition", () => {
  it("refuses what dnd-kit offers under reduced motion", () => {
    /*
     * The gap this closes: `dnd-kit` writes its transition as an INLINE style,
     * which a stylesheet rule cannot override without `!important` — so
     * reordering kept animating for someone who had asked for no animation,
     * while the bars correctly did not.
     */
    expect(dragTransition(true, "transform 250ms ease")).toBeUndefined();
  });

  it("passes it through otherwise", () => {
    expect(dragTransition(false, "transform 250ms ease")).toBe(
      "transform 250ms ease",
    );
  });

  it("stays undefined when dnd-kit offers nothing", () => {
    expect(dragTransition(false, undefined)).toBeUndefined();
    expect(dragTransition(true, undefined)).toBeUndefined();
  });
});
