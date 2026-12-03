/*
 * What the manage view shows while it resolves.
 *
 * WHY HERE AND NOT ON THE VOTE PAGE, which is where the scope line sounds like
 * it belongs. The vote page is server-rendered: the question, the answers and
 * the counts are in the HTML before the browser paints anything, so there is no
 * moment to fill and no shift to prevent. Giving it a skeleton would mean
 * splitting one query into two sequential round trips — the poll first so the
 * 404 is decided before streaming, then the tally — which makes every page load
 * slower to show something nobody would see.
 *
 * The manage view is the one that genuinely waits. It is `"use client"` as a
 * route decision (§8), because `creator_token` lives in `localStorage` and no
 * Server Component can read it, so it mounts, reads the token, and only then
 * asks the server. Until B8 that gap rendered one line of text — "Opening the
 * manage view…" — which was then replaced by a full panel of bars. That is the
 * layout shift the scope line is about.
 *
 * REDUCED MOTION NEEDS NOTHING HERE. §10 asks that the skeleton keep its shape
 * and stop pulsing, and `globals.css` already kills animations under
 * `prefers-reduced-motion` with `!important`. The shape is structural, so it
 * survives on its own.
 */

/** One bar's worth of skeleton: a label line above a rail. */
const BarRow = ({ width }: { width: string }) => (
  <div className="flex flex-col gap-2">
    <div className="h-4 rounded-pill bg-card-2" style={{ width }} />
    <div className="h-3 rounded-pill bg-card-2" />
  </div>
);

export const ManageSkeleton = () => (
  <div className="flex flex-col gap-5">
    {/*
      THE ANNOUNCEMENT SURVIVES, which a bare skeleton would have thrown away.
      The previous version of this state was a `role="status"` paragraph, so a
      screen reader was told the page was working; a skeleton is invisible to
      one. Keeping the live region and hiding it visually means both readers get
      an answer — the shape for one, the sentence for the other.
    */}
    <p role="status" aria-live="polite" className="sr-only">
      Opening the manage view…
    </p>

    {/*
      `aria-hidden`, because every box below is decoration. Without it a screen
      reader walks a dozen empty divs looking for content that is not there yet.
    */}
    <div
      aria-hidden="true"
      className="flex animate-pulse flex-col gap-5 rounded-card bg-card p-5"
    >
      {/* The question. */}
      <div className="h-7 w-3/4 rounded-pill bg-card-2" />

      {/*
        Three bars, not the real count — which is unknowable here, since the
        count is in the answer this is waiting for. Three is the create form's
        shortest realistic poll, so the skeleton is never taller than what
        replaces it: too short settles downward into place, where too tall
        pushes content up and is the shift this exists to avoid.
      */}
      <div className="flex flex-col gap-4">
        <BarRow width="55%" />
        <BarRow width="40%" />
        <BarRow width="62%" />
      </div>

      {/* The detail rows under the bars. */}
      <div className="flex flex-col gap-2 border-t border-card-rule pt-4">
        <div className="h-3 w-1/3 rounded-pill bg-card-2" />
        <div className="h-3 w-2/5 rounded-pill bg-card-2" />
      </div>
    </div>
  </div>
);
