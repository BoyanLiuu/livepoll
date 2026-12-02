/*
 * `/` is the landing page AND the create form, one screen, as the prototype
 * has it.
 *
 * Prerendered: it reads nothing, so there is nothing to fetch per request and
 * nothing private to keep out of a cache. The form hydrates as a client leaf,
 * and everything around it — hero, sample, terms — is static markup that ships
 * no JavaScript at all.
 *
 * The copy is PORTED, not written. The hero lines, the lead, and all four terms
 * come from `hallmark/index.html` verbatim; the renders were built against
 * them, and rewording them here would quietly put the app and its design record
 * out of step.
 */

import { PollForm } from "@/components/poll-form";
import { SamplePoll } from "@/components/sample-poll";

/* From the prototype's terms list, word for word. */
const TERMS = [
  {
    term: "No account",
    detail:
      "This browser keeps the key to your poll. Save the manage link if you’ll want it on another device.",
  },
  {
    term: "One vote per browser",
    detail:
      "It’s a soft check: a private window can vote again. Fine for lunch, not for an election.",
  },
  {
    term: "Live on every screen",
    detail: "A vote shows up on every open copy of the poll, with no refresh.",
  },
  {
    term: "Closing",
    detail: "Close it by hand, or set a time. The results stay up afterwards.",
  },
] as const;

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center px-6 py-6">
        <p className="flex items-baseline gap-3">
          {/* The mark is the result bars, which is why it survives the rename. */}
          <span aria-hidden className="flex w-7 flex-col gap-[3px]">
            <span className="h-[3px] w-full rounded-pill bg-accent" />
            <span className="h-[3px] w-2/3 rounded-pill bg-accent" />
            <span className="h-[3px] w-1/3 rounded-pill bg-accent" />
          </span>
          <span
            className="font-display text-2xl text-ink"
            style={{
              fontWeight: "var(--display-weight)",
              letterSpacing: "var(--tracking-display)",
            }}
          >
            Livepoll
          </span>
        </p>
      </header>

      <main className="mx-auto w-full max-w-6xl px-6 pb-16">
        <div className="grid gap-10 md:grid-cols-2 md:items-start">
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              {/*
                `tabIndex={-1}` as in the prototype: the page's own heading is
                where a skip link or a client navigation should land.
              */}
              <h1
                id="home-title"
                tabIndex={-1}
                className="font-display text-4xl text-ink sm:text-5xl"
                style={{
                  fontWeight: "var(--display-weight)",
                  letterSpacing: "var(--tracking-display)",
                }}
              >
                Ask the room. <br />
                Watch it answer.
              </h1>
              <p className="text-lg text-ink-2">
                No account, just a link.
                <br />
                Every vote shows up live.
              </p>
            </div>

            <PollForm />
          </div>

          <SamplePoll />
        </div>

        <section aria-labelledby="terms-title" className="mt-16">
          <div className="grid gap-8 md:grid-cols-[18rem_1fr]">
            <h2
              id="terms-title"
              className="font-display text-3xl text-ink"
              style={{
                fontWeight: "var(--display-weight)",
                letterSpacing: "var(--tracking-display)",
              }}
            >
              Before you <br />
              ask the room
            </h2>

            {/*
              A description list, because that is what it is: four terms and
              what each one means. The prototype uses `dl` too — this is the
              one place the markup and the design agree without translation.
            */}
            <dl className="flex flex-col">
              {TERMS.map(({ term, detail }) => (
                <div
                  key={term}
                  className="grid gap-1 border-b border-rule py-4 last:border-b-0 sm:grid-cols-[14rem_1fr] sm:gap-6"
                >
                  <dt className="font-display text-ink">{term}</dt>
                  <dd className="text-ink-2">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>
    </div>
  );
}
