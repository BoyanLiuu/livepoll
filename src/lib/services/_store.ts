/*
 * PHASE A ONLY. Deleted at B3, when `services/poll.ts` reaches for Prisma
 * instead. Nothing outside `services/poll.ts` may import this — that constraint
 * is what makes B3 a swap of one module's body rather than a rewrite upward.
 *
 * It lives in the Next server process, so two browser tabs share it and a vote
 * in one is visible in the other on refresh. Hot reload resets it, which is why
 * it reseeds rather than starting empty: a reset lands on a known set of polls
 * instead of an app that looks broken.
 *
 * Counts are DERIVED FROM VOTES here, not written beside them. The real schema
 * denormalises `options.vote_count` and maintains it in `cast_vote`, so seeding
 * a count and a vote list separately would let them disagree — and the first
 * real vote cast against a fixture would expose the drift. Deriving them makes
 * that impossible by construction.
 */

import type { Poll } from "@/lib/schemas/poll";

export type StoredOption = {
  id: string;
  pollId: string;
  label: string;
  position: number;
};

export type StoredVote = {
  pollId: string;
  optionId: string;
  voterToken: string;
  createdAt: Date;
  changedAt: Date | null;
};

export type StoredPoll = Poll & { creatorToken: string };

export type Store = {
  polls: Map<string, StoredPoll>;
  options: Map<string, StoredOption>;
  votes: StoredVote[];
};

/*
 * Called inside `seed()`, not at module load. Every reseed therefore hands out
 * fresh `Date` objects — otherwise one caller mutating a date would corrupt the
 * module-level fixture and `resetStore()` would re-seed from the damage it was
 * supposed to undo.
 */
const iso = (value: string) => new Date(value);

/** A fixture's votes come from these, so a real voter's token never collides. */
const fixtureVoter = (n: number) => `fixture-voter-${n}`;

/*
 * Ids are real uuids, not "p1" and "o1", because the action layer validates
 * them as uuids and Postgres will store them as `uuid` columns. A fixture that
 * could not pass the app's own validation would not be a fixture of anything.
 * They are regenerated on every seed; nothing refers to one by value.
 */

/**
 * The fixtures' creator tokens, FIXED and keyed by slug, so a manage link for a
 * fixture poll can be constructed while clicking around Phase A — the token
 * never reaches this browser's `localStorage` otherwise, since this browser did
 * not create them.
 *
 * Named rather than written inline beside each fixture, and exported, because
 * the test that proves `getPollView` withholds the token has to assert on the
 * real value. A literal copied into that test is a literal that silently stops
 * matching the moment a token here changes, which leaves the assertion passing
 * and guarding nothing.
 */
export const FIXTURE_CREATOR_TOKENS = {
  q7Hk2mPa: "11111111-1111-4111-8111-111111111111",
  Lm3vR8tc: "22222222-2222-4222-8222-222222222222",
  Zp5wN2qe: "33333333-3333-4333-8333-333333333333",
  Hx8dK4sb: "44444444-4444-4444-8444-444444444444",
} as const;

type FixtureSpec = {
  poll: Omit<StoredPoll, "id"> & { id: string };
  /** Label, then how many people chose it. */
  options: [label: string, votes: number][];
  /**
   * How many distinct people voted. For a single-answer poll this equals the
   * total; for a multi-answer one it is smaller, which is what makes the bars
   * sum past 100%.
   */
  respondents: number;
};

const fixtureSpecs = (): FixtureSpec[] => [
  {
    // Open, one answer each, results hidden until you vote. Has a scheduled close.
    poll: {
      id: crypto.randomUUID(),
      slug: "q7Hk2mPa",
      question: "Where should we eat on Friday?",
      isOpen: true,
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: iso("2026-12-31T12:00:00Z"),
      closedAt: null,
      createdAt: iso("2026-11-12T08:30:00Z"),
      creatorToken: FIXTURE_CREATOR_TOKENS.q7Hk2mPa,
    },
    options: [
      ["Noodle bar", 15],
      ["Taco truck", 11],
      ["Falafel place", 8],
      ["Picnic in the park", 4],
    ],
    respondents: 38,
  },
  {
    // Closed by hand, so `closedAt` is set and `closesAt` never was. Results stay up.
    poll: {
      id: crypto.randomUUID(),
      slug: "Lm3vR8tc",
      question: "Move the Monday stand-up to 9:30?",
      isOpen: false,
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: null,
      closedAt: iso("2026-11-10T17:00:00Z"),
      createdAt: iso("2026-11-09T10:05:00Z"),
      creatorToken: FIXTURE_CREATOR_TOKENS.Lm3vR8tc,
    },
    options: [
      ["Yes, 9:30", 21],
      ["Keep it at 9:15", 9],
    ],
    respondents: 30,
  },
  {
    // Pick any, results shown before voting. 61 selections from 34 people, so
    // the bars legitimately sum to about 179%.
    poll: {
      id: crypto.randomUUID(),
      slug: "Zp5wN2qe",
      question: "Which offsite activities are you up for?",
      isOpen: true,
      allowMultiple: true,
      showResultsBeforeVote: true,
      closesAt: null,
      closedAt: null,
      createdAt: iso("2026-11-11T14:20:00Z"),
      creatorToken: FIXTURE_CREATOR_TOKENS.Zp5wN2qe,
    },
    options: [
      ["Escape room", 14],
      ["Climbing wall", 9],
      ["Cooking class", 17],
      ["A boat on the river", 12],
      ["Board game café", 9],
    ],
    respondents: 34,
  },
  {
    // Nobody has voted. The empty state, and the zero-denominator case the
    // percentage maths must not divide by.
    poll: {
      id: crypto.randomUUID(),
      slug: "Hx8dK4sb",
      question: "What should we call the new meeting room?",
      isOpen: true,
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: null,
      closedAt: null,
      createdAt: iso("2026-11-12T09:38:00Z"),
      creatorToken: FIXTURE_CREATOR_TOKENS.Hx8dK4sb,
    },
    options: [
      ["The Orchard", 0],
      ["Room 4", 0],
      ["The Greenhouse", 0],
    ],
    respondents: 0,
  },
];

const seed = (): Store => {
  const store: Store = { polls: new Map(), options: new Map(), votes: [] };

  for (const spec of fixtureSpecs()) {
    store.polls.set(spec.poll.id, { ...spec.poll });

    /*
     * Votes are handed out from a pool of `respondents` tokens, each option
     * starting where the previous one stopped. No option draws the same token
     * twice, because every count here is smaller than the pool — so a voter can
     * hold several picks on a multi-answer poll and never two on one option.
     */
    let cursor = 0;
    for (const [position, [label, votes]] of spec.options.entries()) {
      const id = crypto.randomUUID();
      store.options.set(id, {
        id,
        pollId: spec.poll.id,
        label,
        position: position + 1,
      });

      for (let i = 0; i < votes; i += 1) {
        store.votes.push({
          pollId: spec.poll.id,
          optionId: id,
          voterToken: fixtureVoter(cursor % spec.respondents),
          createdAt: spec.poll.createdAt,
          changedAt: null,
        });
        cursor += 1;
      }
    }
  }

  return store;
};

/*
 * Held on `globalThis` so Next's dev-mode module reloading does not silently
 * hand out a second, empty store while the first one still holds the polls a
 * tab is looking at.
 */
const globalForStore = globalThis as unknown as { livepollStore?: Store };

export const store: Store = (globalForStore.livepollStore ??= seed());

/** Reseeds to the fixture state. For tests, so one does not leak into the next. */
export const resetStore = () => {
  const fresh = seed();
  store.polls = fresh.polls;
  store.options = fresh.options;
  store.votes = fresh.votes;
};
