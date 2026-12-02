/*
 * The landing illustration: one vote seen twice — the same poll on a phone and
 * on a bigger screen, both showing the same numbers.
 *
 * A SERVER COMPONENT, and inert. The prototype builds this out of real
 * `<button>` elements and captions it "Tap another answer on the phone and the
 * big screen follows", because there it is a live demo. Here it would be four
 * focusable controls that do nothing on the first screen a visitor meets, so
 * the buttons are gone and the caption no longer offers something the page
 * cannot do.
 *
 * `aria-hidden` on the mock, with the description in the caption instead. A
 * screen reader walking "Noodle bar, 39%, 15 votes" on the landing page has no
 * way to tell this apart from a poll it could vote in — the numbers are
 * scenery, and the caption is what they actually mean.
 */

const SAMPLE = [
  { label: "Noodle bar", votes: 15, percent: 39 },
  { label: "Taco truck", votes: 11, percent: 29 },
  { label: "Falafel place", votes: 8, percent: 21 },
  { label: "Picnic in the park", votes: 4, percent: 11 },
] as const;

const Bar = ({
  percent,
  mine = false,
}: {
  percent: number;
  mine?: boolean;
}) => (
  <div className="h-1.5 w-full overflow-hidden rounded-pill bg-paper-3/40">
    <div
      className={`h-full rounded-pill ${mine ? "bg-accent-2" : "bg-accent"}`}
      style={{ width: `${percent}%` }}
    />
  </div>
);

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

        <p className="font-display text-2xl text-ink">
          38 <span className="text-base">votes</span>
        </p>

        <p className="font-display text-lg text-ink">
          Where should we eat on Friday?
        </p>

        <ol className="flex flex-col gap-2">
          {SAMPLE.map((option) => (
            <li key={option.label} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm text-ink">
                <span>{option.label}</span>
                <span className="text-xs text-ink-2">
                  {option.votes} votes · {option.percent}%
                </span>
              </div>
              <Bar percent={option.percent} />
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
              <span>{option.percent}%</span>
            </div>
            <Bar percent={option.percent} mine={index === 0} />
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
