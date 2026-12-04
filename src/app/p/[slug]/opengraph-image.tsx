/*
 * The share image: a poll's results as a PNG, so a link pasted into Slack or a
 * post unfurls as the bars rather than as a bare URL.
 *
 * `next/og` rather than the `@vercel/og` the plan names — the same renderer,
 * built into Next since 13.3, so there is no dependency to add. Next also wires
 * the `og:image` tags from this file's existence, which is why nothing in
 * `generateMetadata` mentions it.
 *
 * THE LEAK RULE APPLIES HERE HARDEST, and this is the whole reason the file is
 * written around one boolean.
 *
 * An unfurl image is cached by Slack, by Twitter, by whatever link scanner the
 * recipient's company runs — and then served to everyone who sees the link,
 * none of whom have voted. So a poll whose creator hid the results until you
 * vote must not have its counts in this image. Not "not rendered": not fetched.
 *
 * `getPollView(slug, "")` is exactly the right call for that, because the empty
 * voter token makes it the anonymous view: `resultsVisible` comes back true only
 * when the creator published the results or the poll has closed, and when it is
 * false the options carry no `voteCount` at all. The discriminated `Tally`
 * written at A3 for the HTML path does the work again here — a version of this
 * file that leaked would have to be a type error first.
 */

import { ImageResponse } from "next/og";
import { getPollView } from "@/lib/services/poll";
import { shareOf, type Share } from "@/lib/tally";

/*
 * A KNOWN STALENESS, inherent rather than a bug, and worth saying before
 * somebody reports it. The `og:image` URL Next emits carries a hash of this
 * FILE, not of the poll's data — so Slack, Twitter and every link scanner
 * cache one image per URL and will keep showing it after the numbers move, or
 * after a poll closes and its results become public. Nothing on our side can
 * expire their cache.
 *
 * It is safe in the only direction that matters: this renders the ANONYMOUS
 * view, which is the most restrictive one, so a stale image can under-report
 * but can never reveal a tally that was hidden when it was made.
 */

/**
 * `og:image:alt`, which was missing and is the one accessibility gap this file
 * had. A poll shared into Slack is an image with no text alternative, so a
 * screen-reader user was told nothing at all about it — inconsistent with a
 * project where §10 goes to the trouble of announcing vote state and not tally
 * changes.
 *
 * GENERIC, because it has to be: Next accepts `alt` only as a static export,
 * so it cannot name the question. It describes the KIND of image, which is what
 * a reader needs to decide whether to follow the link — the question itself is
 * already the `og:title` beside it.
 */
export const alt = "A Livepoll poll, with its answers and current results";

/** The size every unfurl expects. Smaller gets upscaled; larger is wasted. */
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/*
 * Lifted from `globals.css` as sRGB hex, because Satori reads neither CSS
 * variables nor `oklch`. MEASURED, not converted by hand: these are what Chrome
 * rasterises the live tokens to, read off the deployed page. A hand-converted
 * palette would drift from the app by a few percent in a way nobody would spot
 * until the image sat next to a screenshot.
 */
const COLOR = {
  paper: "#075930",
  cardBg: "#f9f5ec",
  cardInk: "#032617",
  card2: "#ede7db",
  cardMuted: "#42594c",
  accent2: "#f68953",
} as const;

/*
 * FOUR answers at most, and the number is a trade rather than a limit.
 *
 * The card holds 630 - 80 outer - 88 inner = 462px. A row is 34px of label + 6
 * + 12px of bar, and 12px of gap: 52. Five rows (308) plus the footer (53) left
 * the question barely 100px — one line of a 46px face — so a 135-character
 * question clamped after "Given everything we discussed this quarter" and the
 * rest was simply gone. Four rows (244) leave 165: two full lines.
 *
 * THE QUESTION IS WHAT MAKES SOMEONE CLICK, so it gets the room. A truncated
 * answer list is honest — the footer says how many there are — where a
 * truncated question is the unfurl failing at its only job.
 */
const MAX_ROWS = 4;

/**
 * The question, cut to what two lines hold, with an ellipsis if it was cut.
 *
 * SIGNALS THE TRUNCATION, which pure clipping cannot: a question that simply
 * stops looks like the image failed, where one ending in a character everyone
 * reads as "there is more" sends the reader to the poll. Approximate by
 * construction — characters are not pixels and the face is proportional — so
 * the exact `maxHeight` above stays as the backstop for a line of unusually
 * wide glyphs.
 *
 * 96 is two lines of roughly 48 characters at 42px across the card's width,
 * measured against the rendered image rather than computed from metrics.
 */
const questionFor = (question: string): string =>
  question.length <= 96 ? question : `${question.slice(0, 95).trimEnd()}…`;

/*
 * ONE EXPLICIT TYPE for a row, which is load-bearing rather than tidy. The
 * slice has to happen INSIDE each branch and the result has to be annotated:
 * `tally.options.slice(...)` on the union first gives `BallotOption[] |
 * Option[]`, and TypeScript will not carry the discriminant through either the
 * slice or the `.map` callback. Without both, `share !== null` stops narrowing
 * and the whole thing stops compiling.
 */
type Row = {
  label: string;
  voteCount: number | null;
  /*
   * `Share` is `{ exact, whole }` and `exact` is ALREADY a percentage, not a
   * fraction — `shareOf` multiplies by 100 itself. The first version of this
   * file typed this `number | null` and then multiplied again, so every bar
   * would have been 100% wide. Reusing the project's own type rather than a
   * bare number is what made that a compile error.
   */
  share: Share | null;
};

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const view = await getPollView(slug, "");

  /*
   * A deleted poll still has its link in somebody's chat history. `notFound()`
   * is not available to an image route, and an unfurl that fails renders as
   * nothing — so this says what happened instead of looking broken.
   */
  if (view === null) {
    return new ImageResponse(
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: COLOR.paper,
          color: COLOR.cardBg,
          fontSize: 56,
        }}
      >
        This poll no longer exists
      </div>,
      size,
    );
  }

  const { poll, tally } = view;

  /*
   * NARROWED ONCE, HERE, rather than inside the map — and the first version of
   * this file did it inside the map and would not compile:
   * `Property 'voteCount' does not exist on type 'BallotOption'`. The union's
   * discriminant cannot be read through a callback, which is the type system
   * making "do not render what you were not sent" structural rather than a
   * thing to remember. The same pattern, for the same reason, as `vote-card`.
   */
  const rows: Row[] = tally.resultsVisible
    ? tally.options.slice(0, MAX_ROWS).map((option) => ({
        label: option.label,
        voteCount: option.voteCount,
        share: shareOf(option, tally.respondentCount),
      }))
    : tally.options.slice(0, MAX_ROWS).map((option) => ({
        label: option.label,
        voteCount: null,
        share: null,
      }));
  const truncated = tally.options.length > MAX_ROWS;

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: COLOR.paper,
        padding: 40,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          background: COLOR.cardBg,
          color: COLOR.cardInk,
          borderRadius: 28,
          padding: 44,
        }}
      >
        <div
          style={{
            fontSize: 42,
            fontWeight: 700,
            /*
             * AN INTEGER LINE BOX AND AN EXACT TWO-LINE CAP, which is the only
             * thing that reliably cuts between lines rather than through
             * glyphs.
             *
             * `maxHeight` with a fractional `lineHeight` left a sliver of the
             * third line showing — half-height letters above the answers,
             * which reads as a broken image rather than as truncated text.
             * **AND `WebkitLineClamp` DOES NOT WORK HERE:** Satori accepts the
             * property and ignores it, so `lineClamp: 2` rendered every line
             * and let the container clip, which is the same sliver. Measured
             * on a real 135-character question, twice.
             *
             * 54px x 2 = 108 exactly. The ellipsis comes from `questionFor`
             * below rather than from CSS, because `textOverflow` needs a line
             * box Satori will not give it.
             */
            lineHeight: "54px",
            maxHeight: 108,
            overflow: "hidden",
          }}
        >
          {questionFor(poll.question)}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            marginTop: 28,
            /*
             * NOT `flex: 1`. That let the rows claim the card's slack and then
             * overflow into the footer — which is exactly what shipped: the
             * fifth row rendered straight through the answered count. The rows
             * now take their natural height and the footer is pinned by its own
             * `auto` margin. `hidden` guarantees a clip rather than an overlap
             * if the row arithmetic above is ever wrong again.
             */
            overflow: "hidden",
          }}
        >
          {rows.map((row) => {
            const { label, voteCount, share } = row;
            return (
              <div
                key={row.label}
                style={{ display: "flex", flexDirection: "column", gap: 6 }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 28,
                  }}
                >
                  <span>{label}</span>
                  {voteCount !== null && share !== null && (
                    <span style={{ color: COLOR.cardMuted }}>
                      {share.whole}% · {voteCount}{" "}
                      {voteCount === 1 ? "vote" : "votes"}
                    </span>
                  )}
                </div>
                {/*
                    The rail renders either way: on a hidden tally it is an
                    empty track, which reads as "there are results, they are
                    not for you yet" rather than as a missing element.
                  */}
                <div
                  style={{
                    display: "flex",
                    height: 12,
                    borderRadius: 999,
                    background: COLOR.card2,
                  }}
                >
                  {share !== null && (
                    <div
                      style={{
                        /* `exact`, clamped: a multi-answer poll's shares can
                             each be under 100 while summing past it, which is
                             correct, but a single bar must never exceed its
                             track. */
                        width: `${Math.min(Math.max(share.exact, 0), 100)}%`,
                        height: "100%",
                        borderRadius: 999,
                        background: COLOR.accent2,
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 24,
            color: COLOR.cardMuted,
            /*
             * Pins the footer to the card's bottom edge whatever the rows came
             * to, which is what `flex: 1` on the rows was wrongly doing.
             */
            marginTop: "auto",
            paddingTop: 24,
          }}
        >
          {/*
              `respondentCount` is public either way — it says how busy a poll
              is, not which answer is winning — so it is the one number a
              withheld tally still gets to show. It is also what makes the
              hidden version an invitation rather than a blank.
            */}
          <span>
            {tally.respondentCount}{" "}
            {tally.respondentCount === 1 ? "person has" : "people have"}{" "}
            answered
            {truncated ? ` · ${tally.options.length} answers` : ""}
          </span>
          <span>
            {poll.isOpen
              ? tally.resultsVisible
                ? "Vote to change this"
                : "Vote to see the results"
              : "Voting closed"}
          </span>
        </div>
      </div>
    </div>,
    size,
  );
}
