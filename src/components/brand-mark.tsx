/*
 * The three-bar mark, in one place.
 *
 * ONE SOURCE OF GEOMETRY, which is the whole reason this file exists. The
 * header drew the bars as three CSS spans and the browser tab had no icon at
 * all, so the tab fell back to the generic globe — two representations of one
 * mark that could not agree because only one of them existed. `icon.tsx`
 * renders from `BRAND_BARS` as well, so the tab and the header are the same
 * shape by construction rather than by someone remembering.
 *
 * NOT `"use client"`, deliberately and load-bearingly. `icon.tsx` is a Server
 * Component, and a non-component export of a client module reaches it as a
 * stub that throws rather than as a value — which this project has already
 * shipped once, silently, in the embed's auto-height. Nothing here needs a
 * hook, so nothing here needs the directive.
 */

/**
 * Bar widths, top to bottom, in the mark's 26-unit box.
 *
 * ASCENDING — the shortest bar on top — at the owner's request on 4 December
 * 2026. `hallmark/`'s mark descends (22, 15, 9), so this is a deliberate
 * departure from the approved design rather than a port of it. It also reads
 * better for what the product does: a bar chart filling up rather than
 * draining.
 */
export const BRAND_BARS = [9, 15, 22] as const;

/** The bar height and the gap between them, in the same 26-unit box. */
const BAR = 5;
const GAP = 1.5;

/*
 * Vertically centred in the box: three 5-unit bars with 1.5 between them is
 * 19.5, so 3.25 of padding each side. Centred inside a SQUARE is what lets the
 * mark sit on `align-items: center` beside the wordmark — and the previous
 * version's bare 15px-tall stack on `items-baseline` is exactly why the mark
 * looked low against the text, which was the second half of the report.
 */
const TOP = (26 - (BAR * 3 + GAP * 2)) / 2;

export const BrandMark = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 26 26"
    aria-hidden="true"
    className={className}
    /* `currentColor`, so the mark takes the colour of whatever it sits in. */
    fill="currentColor"
  >
    {BRAND_BARS.map((width, index) => (
      <rect
        key={width}
        x="2"
        y={TOP + index * (BAR + GAP)}
        width={width}
        height={BAR}
        rx={BAR / 2}
      />
    ))}
  </svg>
);
