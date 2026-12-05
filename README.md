# Livepoll

**Ask a question, share a link, and watch a room answer it.** No accounts, no
sign-up, no app — a poll takes about fifteen seconds to make, and every vote
moves the bars on every screen that has it open.

### [▸ Try it: livepoll-khaki.vercel.app](https://livepoll-khaki.vercel.app/)

Make a poll on the home page and open the link in two windows. Vote in one and
watch the other.

![The Livepoll home page: a create-a-poll form beside a live sample poll showing
38 votes across four answers, with the same poll mirrored on a phone](assets/readme/landing.png)

---

## What's actually interesting here

The CRUD is not the point. Two problems are:

**Getting many simultaneous votes onto one row without losing any.** Every vote
goes through one Postgres function, `livepoll.cast_vote`, whose body *is* the
transaction. Counters move with atomic `UPDATE`s rather than read-modify-write;
a changed vote takes its two row locks in id order so two voters swapping in
opposite directions queue instead of deadlocking; and an advisory lock on
`(poll_id, voter_token)` serialises one voter's own concurrent taps while
leaving different voters parallel.

**Getting a tally change out to everyone.** A database trigger broadcasts the
new tally on the poll's own channel. The payload is assembled in SQL rather than
being whatever row changed — which is what makes the next section possible.

### A hidden tally is withheld, not merely unrendered

A poll can keep its results hidden until you vote. That promise is kept at every
layer, because the realtime channel is public and anything on it is readable by
anyone:

- The **page** a non-voter receives contains no counts. Not hidden with CSS —
  the query never selects them.
- The **broadcast** carries no counts for such a poll. The trigger checks the
  poll's own setting before building the payload.
- The **share image** a link unfurls as renders the anonymous view, so a cached
  preview can under-report but never leak.

It is enforced by types rather than by vigilance: `Tally` is a discriminated
union on `resultsVisible`, and the hidden branch has nowhere to put a vote
count. Rendering one is a compile error.

## How a vote travels

![How a vote travels: the voter's browser calls a Server Action, which calls
livepoll.cast_vote in Postgres as one round trip and one transaction. A trigger
broadcasts the new tally on the poll's channel, and every open browser patches
its copy without reloading](assets/readme/vote-path.svg)

A tap calls a Server Action, which validates it and calls `cast_vote` — one
round trip, one transaction. A trigger on the counters then broadcasts the new
tally on `poll:<id>`, and every browser subscribed to that poll patches its own
copy. Nothing reloads, and no hidden tally is ever put on the wire.

## Correctness under concurrency, measured

Both assertions run against real Postgres through the same service the app
calls — not raw SQL, because a test that reaches past the path it covers proves
nothing about it.

| Assertion | Result |
| --- | --- |
| 50 simultaneous first votes | `sum(vote_count) = count(votes) = 50`, 50 respondents, nothing negative |
| 50 simultaneous vote changes | total stays 50, no count below zero, no new respondents |
| The denormalised invariant | `vote_count` equals `count(votes)` **per option**, since two equal-and-opposite errors would cancel in a sum |

The second assertion is the one that catches a bad decrement, and the first can
never find it: a change moves a vote across two rows in one transaction, and the
total it would check never moves.

**What the timings are not.** Fifty votes take about 4.9s from a laptop and
fifty changes about 4.4 — changes being *faster* is the clue. It is not lock
contention: 24 concurrent updates of **one shared row** cost 373ms against
357ms for 24 reads, both within noise of the 330ms perfect 8-way parallelism
would cost. Row locks here are free. It is round-trip latency — one trip to the
pooler is 110ms and a vote is about four sequential ones — so the seconds
measure a laptop's distance from `us-west-2`, not a limit of the design.

**What is not proven.** The advisory lock has no test that fails without it.
After several attempts I could not make two `cast_vote` calls for the *same*
voter demonstrably overlap through one Prisma client, so it is reasoned from the
SQL rather than demonstrated. Saying so seemed better than implying otherwise.

## Paste a poll into someone else's page

One `<iframe>`, no script on the host page, and readers vote without leaving the
article.

![A poll embedded in an article on a different website, rendering and voting
inside the host page](assets/readme/embed.png)

```html
<iframe src="https://livepoll-khaki.vercel.app/embed/YOUR_SLUG"
        width="100%" height="470" style="border:0" title="Your question"></iframe>
```

Framing policy is split per route: `frame-ancestors *` on `/embed/*` only, while
the vote and manage pages stay `'none'` — a framed Delete under a transparent
overlay is textbook clickjacking, and delete has no undo. Auto-height is opt-in
via a second one-line script, which validates the message's origin, its shape,
**and** that `event.source` is the frame it is about to resize; without that last
check, two polls on one page fight over each other's height forever.

## Run it locally

```bash
pnpm install
cp .env.example .env     # then fill in the five it requires
pnpm db:deploy           # apply migrations
pnpm dev                 # http://localhost:3102
```

| Command | What it does |
| --- | --- |
| `pnpm check` | the full gate: typecheck, lint, format, unit tests, production build |
| `pnpm test` | unit tests — read-only, no database |
| `pnpm test:db` | the integration and concurrency suites, against real Postgres |
| `pnpm db:seed` | the four fixture polls |

`pnpm check` is green at **179 tests**; the database suite runs **209**. Writes
are gated behind `LIVEPOLL_DB_WRITE_TESTS=1` so `pnpm check` can never touch
the database.

## Stack

Next.js 16 (App Router) and React 19, TypeScript, Tailwind CSS v4 with
shadcn/ui, Prisma over Supabase Postgres, `supabase-js` for a subscribe-only
Broadcast channel, React Hook Form with Zod, Motion, and `dnd-kit`. Deployed on
Vercel.

Three deliberate absences:

- **No auth library.** Nothing signs in. A creator is an opaque token in
  `localStorage`, keyed per poll; a voter is an opaque `httpOnly` cookie the
  server mints. The permission model is possession of a secret, not identity.
- **No query library.** The tally is one value with one owner and two writers —
  this voter's own response and a broadcast — so it is `useState`, ordered by a
  version column so the later-arriving payload cannot overwrite the newer one.
- **No client state store.** Same reason: a second store would mean two things
  claiming the same value.

## Limits, stated plainly

- **Deduplication is soft.** Clearing the cookie or opening a private window
  defeats it. The interface says so rather than implying a guarantee it cannot
  keep, and in a third-party frame Safari's cookie rules mean readers are
  deduplicated per embedding site, or not at all.
- **Scale is demo scale** — around 25 concurrent viewers per poll. The free
  tier allows 100 realtime messages per second counted *per delivery*, so
  fan-out multiplies and the 200-connection cap is a decoy.
- **A vote cannot be taken back or moved** from the UI. On a pick-any poll you
  can still add answers; you just cannot remove one.
