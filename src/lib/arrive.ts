"use client";

/*
 * One number climbing to where it belongs — the landing illustration's whole
 * motion idea.
 *
 * THE FOCAL MOMENT IS VOTES ARRIVING, which is the only thing this product is
 * about: a counter a room hits at once, where the numbers move on every screen
 * that has it open. So the illustration performs that once on load rather than
 * fading up like any other section. A generic entrance would be decoration
 * here; this is the page demonstrating its own claim before the visitor has
 * read the caption.
 *
 * SSR-SAFE BY CONSTRUCTION, which decides the shape of this hook. The value
 * starts AT its target, so the server renders the real number and a visitor
 * with no JavaScript sees a true poll rather than a row of zeros. The climb is
 * then started from zero in a LAYOUT effect — before the browser paints — so
 * there is no frame where the final number flashes and snaps back. Motion's
 * `initial` prop would have been the shorter route and gets this backwards: it
 * renders the zero state into the HTML.
 */

import { animate, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect } from "react";

/*
 * `useLayoutEffect` warns when a component renders on the server, and this one
 * does. The environment never changes within a process, so choosing once at
 * module scope is constant rather than conditional — the usual isomorphic
 * shim, written out so the reason is visible.
 */
const useBeforePaint =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * THE BUDGET IS THE WHOLE SEQUENCE, start to settle: one second, set by the
 * owner on 4 December 2026.
 *
 * Expressed as the total rather than as a per-element duration because that is
 * the number anyone actually has an opinion about — "how long until it is
 * done". The per-element duration is derived from it below, so changing this
 * one line moves the whole thing and nothing drifts out of step.
 */
const TOTAL = 1;

/** Per-sibling delay, so the rows cascade rather than moving as one block. */
export const ARRIVE_STAGGER = 0.07;

/**
 * The last of the illustration's four rows starts three staggers in, and it is
 * the one that has to land on the budget — so it sets the duration everything
 * else uses. The total leads with no delay and therefore settles earlier, which
 * is the order votes land in.
 */
const DURATION = TOTAL - ARRIVE_STAGGER * 3;

/**
 * A value that renders at `target` and climbs to it from zero once, on mount.
 *
 * Returns a `MotionValue`, so a counting number is rendered by Motion rather
 * than by React state — no re-render per frame for a figure that changes sixty
 * times a second.
 */
export const useArrive = (target: number, delay = 0) => {
  const value = useMotionValue(target);
  /*
   * Reduced motion keeps the number and drops the climb. The information is
   * the tally, not the travel — and a count ticking up is exactly the kind of
   * movement the preference is set to avoid.
   */
  const still = useReducedMotion();

  useBeforePaint(() => {
    if (still) return;

    value.set(0);
    const controls = animate(value, target, {
      duration: DURATION,
      delay,
      /*
       * Exponential ease-out: fast away, settling slowly into place. Votes
       * land in a rush and then the number holds, which is what the room
       * actually feels like. No bounce — a tally that overshoots has reported
       * a number that was never true.
       */
      ease: [0.16, 1, 0.3, 1],
    });

    return () => controls.stop();
  }, [value, target, delay, still]);

  return value;
};
