/*
 * `/` is the landing page AND the create form, one screen, as the prototype
 * has it. The hero, the sample and the terms around the form are ported at A8.
 *
 * Prerendered: it reads nothing, so there is nothing to fetch per request and
 * nothing private to keep out of a cache. The form hydrates as a client leaf.
 */

import { PollForm } from "@/components/poll-form";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-8 px-6 py-12">
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline gap-3">
          <span aria-hidden className="flex w-7 flex-col gap-[3px]">
            <span className="h-[3px] w-full rounded-pill bg-accent" />
            <span className="h-[3px] w-2/3 rounded-pill bg-accent" />
            <span className="h-[3px] w-1/3 rounded-pill bg-accent" />
          </span>
          <h1
            className="font-display text-3xl text-ink"
            style={{
              fontWeight: "var(--display-weight)",
              letterSpacing: "var(--tracking-display)",
            }}
          >
            Livepoll
          </h1>
        </div>
        <p className="text-lg text-ink-2">Ask the room. Watch it answer.</p>
      </div>

      <PollForm />
    </main>
  );
}
