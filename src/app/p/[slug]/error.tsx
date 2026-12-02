"use client";

/*
 * The vote page failed to load. Distinct from the 404 next door, and the
 * distinction is the whole message: the link is fine, the fetch was not.
 *
 * A Client Component because an error boundary has to be one — `reset` is a
 * function Next hands in, and re-running the render is the only "Try again"
 * that means anything here.
 */

export default function VotePageError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-4 px-6 py-12 text-center">
      <h1
        className="font-display text-3xl text-ink sm:text-4xl"
        style={{
          fontWeight: "var(--display-weight)",
          letterSpacing: "var(--tracking-display)",
        }}
      >
        This poll didn’t load
      </h1>

      {/*
        "Votes already cast are safe" is the sentence worth keeping. A failure
        on the read path says nothing about the write path, and a voter who has
        already answered will assume the worst unless told otherwise.
      */}
      <p className="max-w-prose text-ink-2">
        The link is fine; the poll couldn’t be fetched just now. Votes already
        cast are safe.
      </p>

      <button
        type="button"
        onClick={reset}
        className="rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
      >
        Try again
      </button>
    </main>
  );
}
