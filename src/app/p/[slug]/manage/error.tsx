"use client";

/*
 * The manage screen failed to render.
 *
 * ITS OWN BOUNDARY, because `error.tsx` covers a segment and everything under
 * it: without this, a failure here showed the vote page's copy — "Votes already
 * cast are safe" — to a creator trying to close or delete their poll. True, and
 * an answer to a question they did not ask.
 *
 * The panel already handles a failing `getManageView` itself; this catches what
 * it cannot, which is a throw during its own render.
 */

export default function ManageError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-6 py-12">
      <h1
        className="font-display text-3xl text-ink"
        style={{
          fontWeight: "var(--display-weight)",
          letterSpacing: "var(--tracking-display)",
        }}
      >
        That didn’t load. Try again.
      </h1>

      {/*
        What a creator needs to know first: nothing has happened to the poll.
        This screen means the manage view could not be drawn, not that the poll
        is closed, deleted, or damaged.
      */}
      <p className="max-w-prose text-ink-2">
        The poll is fine and still open to voters — this screen could not be
        drawn. Nothing has been closed or deleted.
      </p>

      <button
        type="button"
        onClick={reset}
        className="self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
      >
        Try again
      </button>
    </main>
  );
}
