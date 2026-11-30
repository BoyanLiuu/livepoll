# livepoll

Ask a question, get a link, and watch a room answer it. A poll takes about
fifteen seconds to make and needs no account from anyone — a creator holds an
opaque token in their browser, a voter is an opaque cookie. Votes land on a
counter that many people hit at the same instant, and the bars move on every
open screen as they do.

A poll can also be pasted into someone else's page as an `<iframe>` and voted on
there, with no script on the host page.

Deduplication is deliberately soft: clearing the cookie or opening a private
window defeats it, and the interface says so rather than implying a guarantee it
cannot keep.

The build plan, the architecture document and the design system this is built
against are kept outside this repository and are not published, so they are
described here rather than linked.

## Status

Step A1 of A1–A8 then B1–B8: the scaffold. No database, no realtime, and no
product behaviour yet.

The build is phased deliberately. Phase A builds every screen against an
in-memory store so the whole app is clickable before any of it is real; Phase B
swaps that store for Postgres and then builds realtime on top of it. The seam is
one service module written at its final signatures from the start, so the swap
replaces one file's body and nothing above it changes.

## Running it

```bash
pnpm install
pnpm dev            # http://localhost:3102
```

`pnpm check` is the full gate — typecheck, lint, format check, unit tests, then
a production build. Run it before asking for a review.

| Command                             | What it does                                |
| ----------------------------------- | ------------------------------------------- |
| `pnpm dev`                          | dev server on port 3102, bound to localhost |
| `pnpm typecheck`                    | `next typegen` then `tsc --noEmit`          |
| `pnpm lint`                         | ESLint                                      |
| `pnpm format` / `pnpm format:check` | Prettier, with the Tailwind class sorter    |
| `pnpm test`                         | Vitest unit tests                           |
| `pnpm build`                        | production build                            |

## Stack

Next.js 16 (App Router) and React 19 with TypeScript, Tailwind CSS v4 and
shadcn/ui, deployed on Vercel. Later steps add Prisma over Supabase Postgres,
`supabase-js` for a subscribe-only realtime channel, TanStack Query, React Hook
Form with Zod, Motion, and `dnd-kit`. None of those are wired yet.

Fonts are Gabarito and Manrope through `next/font/google`, which downloads them
at build time and serves them from this app, so no font request reaches a
third-party host at runtime.

Two deliberate departures from the workspace default, both recorded with the
design documents:

**Nothing signs in.** There is no authentication library. A creator is an opaque
token in `localStorage`, keyed by poll so that creating a second poll cannot
orphan the first; a voter is an opaque `httpOnly` cookie the server mints. The
permission model is possession of a secret, not identity, and losing the secret
means losing the ability to manage that poll.

**Cache Components is off**, where the sibling projects here enable it. Nothing
on the vote page may be cached across voters: which options are yours, and
whether the tally is visible to you at all, are both private to the request.

## Where the colours come from

`src/app/globals.css` ports the prototype's tokens, kept in the prototype's own
`oklch` values so they diff against it directly. The palette is dark — `paper`
is a deep green and `ink` is near-white. shadcn's semantic variables are aliased
onto those tokens rather than given values of their own, so a shadcn component
and a hand-written one land on the same colours.
