/*
 * The browser tab's icon — the same three-bar mark the page header shows.
 *
 * There was no icon at all before this, so every tab fell back to the
 * browser's generic globe. Next wires the `<link rel="icon">` from this file's
 * existence, which is why nothing in `layout.tsx` mentions it.
 *
 * DRAWN FROM `BRAND_BARS`, the same array the header's SVG reads, so the tab
 * and the header cannot drift. That they had drifted — one drawn in CSS, the
 * other not drawn at all — is the report this answers.
 *
 * DIVS, NOT THE `BrandMark` SVG. Satori renders a subset of SVG and all of
 * flexbox, so rounded divs are the shape it is certain to get right at 32px;
 * the geometry is shared, the rendering is whatever each context does well.
 */

import { ImageResponse } from "next/og";
import { BRAND_BARS } from "@/components/brand-mark";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

/*
 * Measured off the deployed page rather than converted by hand, as the share
 * image's palette was: Satori reads neither CSS variables nor `oklch`.
 */
const PAPER = "#075930";
const ACCENT = "#ffb37c";

/** The mark's 26-unit box scaled to the icon's 32 pixels. */
const UNIT = 32 / 26;

export default function Icon() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 1.5 * UNIT,
        background: PAPER,
        /*
         * No border radius on the plate. Every browser and OS masks a
         * favicon to its own shape, and pre-rounding it leaves a dark
         * sliver inside their mask.
         */
        padding: 2 * UNIT,
      }}
    >
      {BRAND_BARS.map((width) => (
        <div
          key={width}
          style={{
            width: width * UNIT,
            height: 5 * UNIT,
            borderRadius: 999,
            background: ACCENT,
          }}
        />
      ))}
    </div>,
    size,
  );
}
