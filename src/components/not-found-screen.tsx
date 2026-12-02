/*
 * The designed 404, shared by every boundary that can reach it.
 *
 * ONE SCREEN, THREE BOUNDARIES. `notFound()` resolves to the nearest
 * `not-found.tsx`, and a root boundary alone does not serve a throw from inside
 * a nested dynamic route, so `/p/[slug]` and `/embed/[slug]` each carry one too.
 *
 * A SERVER COMPONENT, and that is load-bearing rather than a preference. The
 * first version was a Client Component reading `usePathname()` so it could show
 * the link that failed, the way the comp does. For a dynamic route's
 * `notFound()` that renders NOTHING — status 404, correct, with an empty layout
 * shell and no error anywhere: there is no router context in that pass, the
 * component fails, and Next swallows it. It looked like a broken page rather
 * than a missing poll, and only showed up because the served HTML was checked.
 *
 * So the failed link is not shown here. The comp puts it under the heading, and
 * the one place it is still legible is the visitor's own address bar — which is
 * where they typed or pasted it. Recorded as a deviation rather than silently
 * dropped.
 */

import Link from "next/link";

/*
 * `{" "}` before each `<br />` on purpose. Without it the accessible name of
 * the heading is "There’s no pollat this link" — a `<br>` contributes no
 * whitespace to the computed name, so a screen reader announces the two lines
 * run together. The same slip was visible on the landing page's headings.
 */
export const NotFoundScreen = () => (
  <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center gap-5 px-6 py-12">
    <h1
      className="font-display text-4xl text-ink sm:text-5xl"
      style={{
        fontWeight: "var(--display-weight)",
        letterSpacing: "var(--tracking-display)",
      }}
    >
      There’s no poll <br />
      at this link
    </h1>

    <p className="max-w-prose text-lg text-ink-2">
      Whoever made it may have deleted it, or a letter is missing. Poll links
      care about capitals.
    </p>

    {/*
      `target="_top"` because this screen is ALSO the embed's 404. `/` is served
      with `frame-ancestors 'none'`, so a reader inside someone else's page who
      clicked this got a browser CSP refusal in the frame instead of the landing
      page. Breaking out of the frame is the only way the link can work there,
      and when nothing is framing us `_top` is this window anyway.
    */}
    <Link
      href="/"
      target="_top"
      className="self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
    >
      Make a poll
    </Link>
  </main>
);
