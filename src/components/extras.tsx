/*
 * The three things a poll does beyond its own link: it embeds, it carries a QR,
 * and its maker can manage it.
 *
 * BEYOND THE PROTOTYPE, at Boyan's request. `hallmark/index.html` has a hero
 * and the terms and nothing between them, so this section has no comp. It
 * borrows the terms section's shape — a heading column and content beside it —
 * rather than inventing a third layout, and every claim in it is a capability
 * the app already has.
 *
 * A SERVER COMPONENT except the QR. The mocks are static markup and ship no
 * JavaScript; each is `aria-hidden` with the card's own words carrying the
 * meaning, because a screen reader walking a fake browser chrome or a row of
 * settings labels has been told nothing.
 */

import { QrSample } from "@/components/qr-sample";

/* The poll as it looks inside someone else's article: a frame within a page. */
const EmbedMock = () => (
  <div
    aria-hidden
    className="flex w-full flex-col gap-3 rounded-card bg-paper-2/10 p-4"
  >
    {/* The host page's own text, which the embed sits inside. */}
    <div className="h-2 w-2/3 rounded-pill bg-paper-3/50" />
    <div className="h-2 w-full rounded-pill bg-paper-3/40" />

    <div className="flex flex-col gap-2 rounded-control bg-card p-3 text-card-ink">
      <p className="text-sm font-medium">Which day suits everyone?</p>
      <div className="rounded-control border border-card-rule px-2 py-1.5 text-xs">
        Thursday
      </div>
      <div className="rounded-control border border-accent-2 bg-accent/10 px-2 py-1.5 text-xs">
        Friday
      </div>
    </div>

    <div className="h-2 w-5/6 rounded-pill bg-paper-3/40" />
  </div>
);

/* The manage view's own controls, at a glance. */
const ManageMock = () => (
  <div
    aria-hidden
    className="flex w-full flex-col gap-3 rounded-card bg-card p-4 text-card-ink"
  >
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-medium">Answers each</span>
      <span className="text-sm text-card-muted">One</span>
    </div>
    <div className="flex items-center justify-between gap-3 border-t border-card-rule pt-3">
      <span className="text-sm font-medium">Results before voting</span>
      <span className="text-sm text-card-muted">Hidden</span>
    </div>
    <div className="mt-1 flex gap-2">
      <span className="rounded-pill border border-card-rule px-3 py-1 text-xs">
        Close voting
      </span>
      <span className="rounded-pill border border-error px-3 py-1 text-xs text-error">
        Delete poll
      </span>
    </div>
  </div>
);

const EXTRAS = [
  {
    term: "Paste it into your own page",
    detail:
      "The manage view gives you an iframe snippet. Readers vote inside it and see the same numbers; they cannot close or delete the poll from there.",
    visual: <EmbedMock />,
  },
  {
    term: "Let a room join by camera",
    detail:
      "Every poll gets a QR code for its link, beside a button that copies it. Put it on a screen and the room scans it.",
    visual: <QrSample />,
  },
  {
    term: "Close it, reopen it, delete it",
    detail:
      "The browser that made a poll can manage it: the settings it was made with, voting closed or reopened, and a permanent delete behind a confirmation. Save the manage link to do that from another device.",
    visual: <ManageMock />,
  },
] as const;

export const Extras = () => (
  <section aria-labelledby="extras-title" className="mt-24">
    <div className="grid gap-8 md:grid-cols-[18rem_1fr]">
      <h2
        id="extras-title"
        className="font-display text-4xl text-ink sm:text-5xl"
        style={{
          fontWeight: "var(--display-weight)",
          letterSpacing: "var(--tracking-display)",
        }}
      >
        More than
        <br />a link
      </h2>

      <ul className="flex flex-col">
        {EXTRAS.map(({ term, detail, visual }) => (
          <li
            key={term}
            className="grid items-start gap-5 border-b border-rule py-8 last:border-b-0 sm:grid-cols-[20rem_1fr] sm:gap-8"
          >
            {visual}
            <div className="flex flex-col gap-1">
              <h3 className="font-display text-ink">{term}</h3>
              <p className="text-ink-2">{detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  </section>
);
