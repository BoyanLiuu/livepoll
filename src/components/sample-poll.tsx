"use client";

/*
 * The landing illustration: one vote seen twice — the same poll on a phone and
 * on a bigger screen, both showing the same numbers.
 *
 * `"use client"` AS OF 4 DECEMBER 2026, and it was a Server Component until
 * then. The hooks force it, which is the only thing that earns the directive
 * in this project (§8) — and what they buy is the page performing its own
 * claim: the tally arrives once on load, the way it does on a real poll, and
 * then holds. The caption underneath says the numbers "update as people vote";
 * before this, the one place that sentence could have been demonstrated was
 * sitting perfectly still.
 *
 * STILL INERT, and still `aria-hidden`. The prototype builds this from real
 * `<button>`s and captions it "Tap another answer and the big screen follows",
 * because there it is a live demo. Here that would be four focusable controls
 * that do nothing on the first screen a visitor meets. A screen reader walking
 * "Noodle bar, 39%, 15 votes" has no way to tell this apart from a poll it
 * could vote in — the numbers are scenery, and the caption is what they mean.
 */

import { motion, useTransform } from "motion/react";
import { ARRIVE_STAGGER, useArrive } from "@/lib/arrive";

const SAMPLE = [
  { label: "Noodle bar", votes: 15, percent: 39 },
  { label: "Taco truck", votes: 11, percent: 29 },
  { label: "Falafel place", votes: 8, percent: 21 },
  { label: "Picnic in the park", votes: 4, percent: 11 },
] as const;

const TOTAL = SAMPLE.reduce((sum, option) => sum + option.votes, 0);

/*
 * TABULAR FIGURES ON EVERY CLIMBING NUMBER. Proportional digits are different
 * widths, so a count passing through 11 → 38 shifts the text beside it on
 * almost every frame and the whole row twitches. It is the single detail that
 * separates a counter that was built from one that was assembled, and it costs
 * one class.
 */
const FIGURES = "[font-variant-numeric:tabular-nums]";

/** A number that climbs to its value once, on load. */
const Arriving = ({
  value,
  delay = 0,
  className = "",
}: {
  value: number;
  delay?: number;
  className?: string;
}) => {
  const motionValue = useArrive(value, delay);
  // Rounded for display only: the underlying value stays fractional, so the
  // easing is smooth rather than stepping between integers.
  const shown = useTransform(motionValue, (current) => Math.round(current));

  return <motion.span className={className}>{shown}</motion.span>;
};

/*
 * `scaleX`, NEVER `width`. Animating width relayouts the row on every frame;
 * a transform is composited and leaves the text beside it alone. The track
 * keeps its own full width, so the bar grows inside a lane that was already
 * there rather than pushing anything.
 */
const Bar = ({
  percent,
  delay = 0,
  mine = false,
}: {
  percent: number;
  delay?: number;
  mine?: boolean;
}) => {
  const scaleX = useArrive(1, delay);

  return (
    <div className="h-1.5 w-full overflow-hidden rounded-pill bg-paper-3/40">
      <motion.div
        className={`h-full rounded-pill ${mine ? "bg-accent-2" : "bg-accent"}`}
        style={{ width: `${percent}%`, scaleX, transformOrigin: "left" }}
      />
    </div>
  );
};

export const SamplePoll = () => (
  <figure className="flex flex-col gap-3">
    <div aria-hidden className="flex flex-col gap-3">
      {/* The poll as the room sees it. */}
      {/*
        Extra space at the bottom so the phone below can straddle the card
        without landing on a row: the first attempt overlapped the right edge
        and covered a count, which is worse than the gap it closed.
      */}
      <div className="flex flex-col gap-3 rounded-card bg-paper-2/10 p-4 pb-20">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          {/*
            `bg-card text-card-ink`, not `text-paper-ink`: there is no
            `--color-paper-ink` in `@theme`, so that class emitted nothing and
            the chip rendered inherited text on a background the same green as
            the card behind it. Prettier sorting an unknown class to the front
            is the tell — a recognised utility would have been grouped.
          */}
          <span className="rounded-pill bg-card px-2 py-0.5 text-card-ink">
            Live
          </span>
          <span>12 have this open</span>
        </div>

        {/*
          THE TOTAL LEADS, with no delay, and the rows follow it. The headline
          is what a room watches, so it starts first and is still climbing as
          the bars fill underneath — which is the order votes actually land in.
        */}
        <p className="font-display text-2xl text-ink">
          <Arriving value={TOTAL} className={FIGURES} />{" "}
          <span className="text-base">votes</span>
        </p>

        <p className="font-display text-lg text-ink">
          Where should we eat on Friday?
        </p>

        <ol className="flex flex-col gap-2">
          {SAMPLE.map((option, index) => (
            <li key={option.label} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm text-ink">
                <span>{option.label}</span>
                <span className={`text-xs text-ink-2 ${FIGURES}`}>
                  <Arriving
                    value={option.votes}
                    delay={index * ARRIVE_STAGGER}
                  />{" "}
                  votes ·{" "}
                  <Arriving
                    value={option.percent}
                    delay={index * ARRIVE_STAGGER}
                  />
                  %
                </span>
              </div>
              <Bar percent={option.percent} delay={index * ARRIVE_STAGGER} />
            </li>
          ))}
        </ol>
      </div>

      {/* The same poll, on the phone of the person who just voted. */}
      {/*
        OVERLAPPED, not stacked. Separated, the two mocks read as two unrelated
        cards with a gap of dead green between them; the comp straddles the
        phone across the room card's bottom edge, which is what makes "one vote
        seen twice" read as one idea.
      */}
      <div className="-mt-16 mr-auto ml-6 flex w-56 flex-col gap-2 rounded-card bg-card p-3 text-card-ink shadow-card">
        <p className="text-sm font-medium">Where should we eat on Friday?</p>
        <p className="text-xs text-card-muted">Your vote is in.</p>
        {SAMPLE.slice(0, 2).map((option, index) => (
          <div
            key={option.label}
            className={`flex flex-col gap-1 rounded-control border px-2 py-1.5 ${
              index === 0 ? "border-accent-2 bg-accent/10" : "border-card-rule"
            }`}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span>{option.label}</span>
              {/*
                THE SAME DELAY AS THE ROOM CARD'S MATCHING ROW, which is the
                point of animating the phone at all. The caption claims every
                copy shows the same numbers; two screens settling in step is
                that claim demonstrated, where independent timings would quietly
                contradict it.
              */}
              <span className={FIGURES}>
                <Arriving
                  value={option.percent}
                  delay={index * ARRIVE_STAGGER}
                />
                %
              </span>
            </div>
            <Bar
              percent={option.percent}
              delay={index * ARRIVE_STAGGER}
              mine={index === 0}
            />
          </div>
        ))}
        <p className="text-[0.65rem] text-card-muted">One vote per browser.</p>
      </div>
    </div>

    {/*
      RE-CAPTIONED. The prototype says "Tap another answer on the phone and the
      big screen follows", which promises two things this app does not have: a
      projector view, and a tappable demo here. What it really shows is one
      poll open twice — which is true, and is the product.
    */}
    <figcaption className="text-sm text-ink-2">
      A sample poll, open on two screens at once. Every copy shows the same
      numbers and updates as people vote — there is no separate big-screen mode,
      it is the same page.
    </figcaption>
  </figure>
);
