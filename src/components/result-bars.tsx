"use client";

/*
 * The bars. Motion arrives at A7; this is the shape and the numbers.
 *
 * Every count is rendered as TEXT beside its bar. A bar's width is unavailable
 * to a screen reader and unreliable to the eye — two bars a few per cent apart
 * are indistinguishable — so the width is the impression and the text is the
 * fact.
 */

import { motion, useReducedMotion } from "motion/react";
import type { Option } from "@/lib/schemas/poll";
import { shareOf, shareText, voteText, type Share } from "@/lib/tally";

/**
 * The track. Exported because a ballot row carries the same bar once this
 * viewer may see the tally — the approved comp has one list whose rows gain
 * their numbers, not a second list underneath.
 *
 * Presentational: the numbers beside it are the accessible version, so a screen
 * reader is not made to read a second copy as a meter.
 */
export const ShareBar = ({ share, mine }: { share: Share; mine: boolean }) => {
  const reduced = useReducedMotion();

  return (
    <div
      aria-hidden
      className="h-2 w-full overflow-hidden rounded-pill bg-paper-3"
    >
      <motion.div
        className={`h-full rounded-pill ${mine ? "bg-accent-2" : "bg-accent"}`}
        /*
         * Capped at 100% of the track. The share itself can exceed 100 only if
         * more votes than respondents land on ONE option, which the unique
         * constraint prevents — the cap is here so a data fault draws a full bar
         * rather than overflowing the container.
         */
        /*
         * ANIMATED, because watching a number move is the product rather than
         * decoration — which is also why no chart library is here: they animate
         * on mount and fight you on everything after it.
         *
         * `initial={false}` so a bar does not grow from zero on every mount; the
         * first paint is the current value and only a CHANGE animates.
         */
        animate={{ width: `${Math.min(share.exact, 100)}%` }}
        initial={false}
        transition={
          reduced
            ? /*
               * `prefers-reduced-motion` gets a defined path, not a courtesy: the
               * bar jumps to its value. A zero duration rather than a skipped
               * animation, so there is one code path and the final width cannot
               * differ between the two.
               */
              { duration: 0 }
            : /* The prototype's "short" duration and its ease-out curve. */
              { duration: 0.22, ease: [0.16, 1, 0.3, 1] }
        }
      />
    </div>
  );
};

/** "14 votes · 23%", the fact beside the impression. */
export const ShareText = ({
  voteCount,
  share,
}: {
  voteCount: number;
  share: Share;
}) => (
  <span className="shrink-0 text-xs text-muted-ink">
    {voteText(voteCount)} · {shareText(share)}
  </span>
);

type Props = {
  options: Option[];
  respondentCount: number;
  /** Option ids belonging to the person reading, marked as theirs. */
  mySelection: string[];
};

export const ResultBars = ({
  options,
  respondentCount,
  mySelection,
}: Props) => (
  <ol className="flex flex-col gap-3" aria-label="Results">
    {options.map((option) => {
      const share = shareOf(option, respondentCount);
      const mine = mySelection.includes(option.id);

      return (
        <li key={option.id} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-card-ink">
              {option.label}
              {mine && (
                <span className="ml-2 text-xs text-accent-2">Your vote</span>
              )}
            </span>
            {/*
              Count and percentage both, because they answer different
              questions: how many people, and how many of the people.
            */}
            <ShareText voteCount={option.voteCount} share={share} />
          </div>

          <ShareBar share={share} mine={mine} />
        </li>
      );
    })}
  </ol>
);
