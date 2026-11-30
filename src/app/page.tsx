/*
 * A1's placeholder. `/` is the landing page *and* the create form: the form
 * arrives at A5 and the hero, sample and terms around it at A8, ported from
 * `hallmark/index.html`. Until then this page exists to prove the scaffold —
 * that the fonts load, the prototype's tokens resolve, and the app runs.
 */
export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 px-6">
      <div className="flex items-baseline gap-3">
        <span
          aria-hidden
          className="flex w-7 flex-col gap-[3px]"
          title="The result bars, which are also the mark"
        >
          <span className="bg-accent h-[3px] w-full rounded-pill" />
          <span className="bg-accent h-[3px] w-2/3 rounded-pill" />
          <span className="bg-accent h-[3px] w-1/3 rounded-pill" />
        </span>
        <h1
          className="font-display text-ink text-3xl"
          style={{
            fontWeight: "var(--display-weight)",
            letterSpacing: "var(--tracking-display)",
          }}
        >
          Livepoll
        </h1>
      </div>

      <p className="text-ink-2 text-lg">
        Ask the room. Watch it answer.
      </p>

      <p className="text-muted text-sm">
        Scaffold only — step A1. The create form lands at A5, the vote page at
        A6, and the landing content at A8.
      </p>
    </main>
  );
}
