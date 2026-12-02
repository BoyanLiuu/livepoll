/*
 * How things move, as values rather than as a decision buried in a component.
 *
 * `prefers-reduced-motion: reduce` is a first-class path here, not a courtesy:
 * animating between tallies IS the product, so the reduced path has to be
 * defined rather than left to whatever the animation library does by default.
 * Extracted so that rule can be asserted by a test — in a component it was a
 * ternary inside a JSX prop, which nothing could reach.
 */

export type BarTransition = {
  duration: number;
  ease?: readonly [number, number, number, number];
};

/**
 * The bar's transition.
 *
 * Under reduced motion the bar JUMPS to its value: zero duration rather than a
 * skipped animation, so there is one code path and the final width cannot
 * differ between the two. The number is the point; the travel is decoration.
 *
 * The easing is the prototype's "short" duration and its ease-out curve.
 */
export const barTransition = (reduced: boolean): BarTransition =>
  reduced ? { duration: 0 } : { duration: 0.22, ease: [0.16, 1, 0.3, 1] };

/**
 * The drag transition for a reorderable row.
 *
 * `null` means "no transition" to `dnd-kit`, which otherwise hands back its own
 * CSS string and applies it as an INLINE style — so a stylesheet rule cannot
 * override it without `!important`, and reordering kept animating for someone
 * who asked for no animation. Refused here, at the source.
 */
export const dragTransition = (
  reduced: boolean,
  offered: string | undefined,
): string | undefined => (reduced ? undefined : offered);
