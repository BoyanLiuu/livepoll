/*
 * The service against REAL POSTGRES, which is the plan's integration list.
 *
 * It calls `services/poll.ts` directly rather than raw SQL, so it exercises the
 * path the app actually uses — a test that bypasses the path under test proves
 * nothing about it. The old header predicted this file would not survive B3,
 * and it did not: it asserted totals that lived in the in-memory store's seed
 * data, so the fixtures moved to `_fixtures.ts` and into the database.
 *
 * WRITE-GATED. The Supabase project is shared with three sibling apps and local
 * development points at the same database; there is no scratch copy. So this
 * runs only under `LIVEPOLL_DB_WRITE_TESTS=1` (`pnpm test:db`), and `pnpm
 * check` stays read-only. The reason is in the suite's name, because a silent
 * skip looks like a deliberate choice — `cadence` paid for that with 31 tests
 * reporting as skipped beside a working database.
 */

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/client";
import type { Tally } from "@/lib/schemas/poll";
import {
  clearFixtures,
  FIXTURE_CREATOR_TOKENS,
  FIXTURES,
  seedFixtures,
  writeTestsEnabled,
} from "@/lib/services/_fixtures";
import {
  castVote,
  createPoll,
  deletePoll,
  getManageView,
  getPollView,
  getTally,
  setPollOpen,
} from "@/lib/services/poll";

const voter = "voter-under-test";
const ipHash = "hash-under-test";

/** Narrows a tally this viewer has earned sight of; throws if the gate is shut. */
const withCounts = (tally: Tally) => {
  if (!tally.resultsVisible) throw new Error("expected a visible tally");
  return tally;
};

const view = async (slug: string) => {
  const result = await getPollView(slug, voter);
  if (result === null) throw new Error(`fixture ${slug} missing`);
  return result;
};

const idsFor = async (slug: string) => {
  const poll = await prisma.poll.findUniqueOrThrow({
    where: { slug },
    select: { id: true, options: { select: { id: true, position: true } } },
  });
  const options = [...poll.options].sort((a, b) => a.position - b.position);
  return { pollId: poll.id, options: options.map((o) => o.id) };
};

describe.skipIf(!writeTestsEnabled())(
  "the service against Postgres (set LIVEPOLL_DB_WRITE_TESTS=1 to run)",
  () => {
    beforeEach(seedFixtures);
    afterAll(clearFixtures);

    describe("the fixtures", () => {
      it("counts the people who answered, whether or not they may see the tally", async () => {
        const poll = await view(FIXTURES.singleOpen);
        // One answer each, so people and selections are the same number: 38.
        expect(poll.tally.respondentCount).toBe(38);
        expect(poll.tally.resultsVisible).toBe(false);
      });

      it("gives the multi-answer poll more selections than people", async () => {
        const poll = await view(FIXTURES.multiShown);
        const tally = withCounts(poll.tally);
        const selections = tally.options.reduce(
          (sum, o) => sum + o.voteCount,
          0,
        );
        expect(selections).toBe(61);
        expect(poll.tally.respondentCount).toBe(34);
        // Which is what makes the bars legitimately sum past 100%.
        expect(selections / poll.tally.respondentCount).toBeGreaterThan(1);
      });

      it("has a poll with no votes at all", async () => {
        const poll = await view(FIXTURES.noVotes);
        expect(poll.tally.respondentCount).toBe(0);
        expect(poll.tally.lastVoteAt).toBeNull();
      });

      it("separates a scheduled close from an actual one", async () => {
        const open = await view(FIXTURES.singleOpen);
        expect(open.poll.closesAt).not.toBeNull();
        expect(open.poll.closedAt).toBeNull();
        expect(open.poll.isOpen).toBe(true);

        const closed = await view(FIXTURES.closedByHand);
        expect(closed.poll.isOpen).toBe(false);
        expect(closed.poll.closesAt).toBeNull();
        expect(closed.poll.closedAt).not.toBeNull();
      });
    });

    describe("a hidden tally", () => {
      it("is not SELECTED, not merely not returned", async () => {
        /*
         * The rule the discriminated `Tally` exists to enforce. `getTally` is
         * callable by anyone holding the poll id, which the vote page gives the
         * browser so it can vote at all.
         */
        const { pollId } = await idsFor(FIXTURES.singleOpen);
        const tally = await getTally(pollId, "a-browser-that-has-not-voted");
        if (!tally.ok) throw new Error("expected ok");

        expect(tally.data.resultsVisible).toBe(false);
        for (const option of tally.data.options) {
          expect(option).not.toHaveProperty("voteCount");
        }
        expect(JSON.stringify(tally.data)).not.toContain("voteCount");
      });

      it("opens once this voter has voted", async () => {
        const { pollId, options } = await idsFor(FIXTURES.singleOpen);
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });

        const tally = await getTally(pollId, voter);
        if (!tally.ok) throw new Error("expected ok");
        expect(withCounts(tally.data).options[0]).toHaveProperty("voteCount");
      });

      it("closes again if they take their only vote back", async () => {
        const { pollId, options } = await idsFor(FIXTURES.multiShown);
        await prisma.poll.update({
          where: { id: pollId },
          data: { showResultsBeforeVote: false },
        });

        const on = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        expect(on.ok && on.data.resultsVisible).toBe(true);

        const off = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        expect(off.ok && off.data.resultsVisible).toBe(false);
      });
    });

    describe("voting", () => {
      it("adds a vote and counts the person", async () => {
        const { pollId, options } = await idsFor(FIXTURES.singleOpen);
        const result = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        if (!result.ok) throw new Error(`expected ok, got ${result.error}`);

        expect(withCounts(result.data).options[0]!.voteCount).toBe(16);
        expect(result.data.respondentCount).toBe(39);
        expect(result.data.mySelection).toEqual([options[0]]);
      });

      it("moves a single-answer vote without changing the total", async () => {
        const { pollId, options } = await idsFor(FIXTURES.singleOpen);
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        const moved = await castVote({
          pollId,
          optionId: options[1]!,
          voterToken: voter,
          ipHash,
        });
        if (!moved.ok) throw new Error("expected ok");

        const counted = withCounts(moved.data);
        const total = counted.options.reduce((sum, o) => sum + o.voteCount, 0);
        // One vote in, one vote moved: 38 + 1, and the move adds nothing.
        expect(total).toBe(39);
        expect(counted.options[0]!.voteCount).toBe(15);
        expect(counted.options[1]!.voteCount).toBe(12);
        expect(moved.data.mySelection).toEqual([options[1]]);
        // Still one more person, not two.
        expect(moved.data.respondentCount).toBe(39);
      });

      it("treats a repeat vote on the same option as a no-op", async () => {
        /*
         * The property A7 rests on: setting a selection is safe to repeat. A
         * toggle here would mean a retry after a lost response destroys the
         * vote.
         */
        const { pollId, options } = await idsFor(FIXTURES.singleOpen);
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        const again = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        if (!again.ok) throw new Error("expected ok");

        expect(again.data.mySelection).toEqual([options[0]]);
        expect(withCounts(again.data).options[0]!.voteCount).toBe(16);
        expect(again.data.respondentCount).toBe(39);
      });

      it("deselects on a pick-any poll and decrements", async () => {
        const { pollId, options } = await idsFor(FIXTURES.multiShown);
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        const off = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        if (!off.ok) throw new Error("expected ok");

        expect(off.data.mySelection).toEqual([]);
        expect(withCounts(off.data).options[0]!.voteCount).toBe(14);
        // Their last selection went, so they stop counting as a respondent.
        expect(off.data.respondentCount).toBe(34);
      });

      it("holds several answers at once on a pick-any poll", async () => {
        const { pollId, options } = await idsFor(FIXTURES.multiShown);
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: voter,
          ipHash,
        });
        const second = await castVote({
          pollId,
          optionId: options[2]!,
          voterToken: voter,
          ipHash,
        });
        if (!second.ok) throw new Error("expected ok");

        expect(second.data.mySelection).toHaveLength(2);
        // One new person, two selections.
        expect(second.data.respondentCount).toBe(35);
      });

      it("refuses a closed poll", async () => {
        const { pollId, options } = await idsFor(FIXTURES.closedByHand);
        expect(
          await castVote({
            pollId,
            optionId: options[0]!,
            voterToken: voter,
            ipHash,
          }),
        ).toEqual({ ok: false, error: "poll-closed" });
      });

      it("refuses an option that belongs to another poll", async () => {
        const mine = await idsFor(FIXTURES.singleOpen);
        const other = await idsFor(FIXTURES.multiShown);
        expect(
          await castVote({
            pollId: mine.pollId,
            optionId: other.options[0]!,
            voterToken: voter,
            ipHash,
          }),
        ).toEqual({ ok: false, error: "unknown-option" });
      });

      it("refuses an unknown poll", async () => {
        const { options } = await idsFor(FIXTURES.singleOpen);
        expect(
          await castVote({
            pollId: "00000000-0000-4000-8000-000000000000",
            optionId: options[0]!,
            voterToken: voter,
            ipHash,
          }),
        ).toEqual({ ok: false, error: "unknown-poll" });
      });

      it("reports rate-limited, which only exists now the limiter does", async () => {
        /*
         * `rate-limited` was deliberately absent from `ServiceError` through
         * Phase A because nothing could produce it. This is the first test that
         * can.
         */
        const { pollId, options } = await idsFor(FIXTURES.singleOpen);
        await prisma.voteAttempt.createMany({
          data: Array.from({ length: 301 }, () => ({
            pollId,
            ipHash: "flood",
          })),
        });

        expect(
          await castVote({
            pollId,
            optionId: options[0]!,
            voterToken: voter,
            ipHash: "flood",
          }),
        ).toEqual({ ok: false, error: "rate-limited" });

        // Another address is unaffected: the key is (ip_hash, poll_id).
        const other = await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: "someone-else",
          ipHash: "clean",
        });
        expect(other.ok).toBe(true);
      });

      it("keeps the counter and the vote rows in step", async () => {
        /*
         * The invariant the whole design exists for, driven through the real
         * path: `sum(vote_count)` equals `count(votes)` after a mix of inserts
         * and a repeat.
         */
        const { pollId, options } = await idsFor(FIXTURES.multiShown);
        for (const [i, option] of options.entries()) {
          await castVote({
            pollId,
            optionId: option,
            voterToken: `mix-${i}`,
            ipHash: `ip-${i}`,
          });
        }
        await castVote({
          pollId,
          optionId: options[0]!,
          voterToken: "mix-0",
          ipHash: "ip-0",
        });

        const [sum, count] = await Promise.all([
          prisma.option.aggregate({
            where: { pollId },
            _sum: { voteCount: true },
          }),
          prisma.vote.count({ where: { pollId } }),
        ]);
        expect(sum._sum.voteCount).toBe(count);
      });
    });

    describe("creating", () => {
      it("returns a slug and the token, and the token never comes back on a read", async () => {
        const made = await createPoll({
          question: "Probe: tea or coffee?",
          options: [{ label: "Tea" }, { label: "Coffee" }],
          allowMultiple: false,
          showResultsBeforeVote: false,
          closesAt: undefined,
        });
        try {
          expect(made.slug).toMatch(/^[0-9A-Za-z]{8}$/);
          expect(made.creatorToken).toMatch(/^[0-9a-f-]{36}$/);

          const read = await view(made.slug);
          expect(Object.keys(read.poll)).not.toContain("creatorToken");
          expect(JSON.stringify(read)).not.toContain(made.creatorToken);

          /*
           * A tally row exists before anyone votes, so a subscriber has a row
           * to receive updates for and a reader has a zero to render rather
           * than an absence to interpret.
           */
          const tally = await prisma.pollTally.findUnique({
            where: { pollId: read.poll.id },
          });
          expect(tally?.respondentCount).toBe(0);
        } finally {
          await prisma.poll.deleteMany({ where: { slug: made.slug } });
        }
      });
    });

    describe("managing", () => {
      it("gives the creator the counts even on a poll that hides them", async () => {
        const result = await getManageView({
          slug: FIXTURES.singleOpen,
          creatorToken: FIXTURE_CREATOR_TOKENS[FIXTURES.singleOpen],
        });
        if (!result.ok) throw new Error("expected ok");

        expect(result.data.options[0]!.voteCount).toBe(15);
        expect(result.data.respondentCount).toBe(38);
        expect(result.data.poll.showResultsBeforeVote).toBe(false);
      });

      it("never returns the creator token", async () => {
        const result = await getManageView({
          slug: FIXTURES.singleOpen,
          creatorToken: FIXTURE_CREATOR_TOKENS[FIXTURES.singleOpen],
        });
        if (!result.ok) throw new Error("expected ok");
        expect(JSON.stringify(result.data)).not.toContain(
          FIXTURE_CREATOR_TOKENS[FIXTURES.singleOpen],
        );
      });

      it("refuses a mismatched token on every creator path", async () => {
        const wrong = FIXTURE_CREATOR_TOKENS[FIXTURES.multiShown];
        const slug = FIXTURES.singleOpen;

        expect(await getManageView({ slug, creatorToken: wrong })).toEqual({
          ok: false,
          error: "forbidden",
        });
        expect(
          await setPollOpen({ slug, creatorToken: wrong, isOpen: false }),
        ).toEqual({ ok: false, error: "forbidden" });
        expect(await deletePoll({ slug, creatorToken: wrong })).toEqual({
          ok: false,
          error: "forbidden",
        });

        // And the poll is untouched.
        expect((await view(slug)).poll.isOpen).toBe(true);
      });

      it("closes and reopens, clearing a close time that has passed", async () => {
        const slug = FIXTURES.singleOpen;
        const token = FIXTURE_CREATOR_TOKENS[slug];
        await prisma.poll.update({
          where: { slug },
          data: { closesAt: new Date("2020-01-01T00:00:00Z") },
        });

        const closed = await setPollOpen({
          slug,
          creatorToken: token,
          isOpen: false,
        });
        expect(closed.ok && closed.data.isOpen).toBe(false);
        expect(closed.ok && closed.data.closedAt).not.toBeNull();

        /*
         * Reopening clears the spent close time. Without that,
         * `isEffectivelyOpen` reads it and shuts the poll again immediately —
         * so Reopen appears to do nothing.
         */
        const reopened = await setPollOpen({
          slug,
          creatorToken: token,
          isOpen: true,
        });
        expect(reopened.ok && reopened.data.isOpen).toBe(true);
        expect(reopened.ok && reopened.data.closesAt).toBeNull();
        expect(reopened.ok && reopened.data.closedAt).toBeNull();
      });

      it("deletes, and the cascade takes everything with it", async () => {
        const slug = FIXTURES.singleOpen;
        const { pollId } = await idsFor(slug);
        await prisma.voteAttempt.create({ data: { pollId, ipHash: "probe" } });

        expect(
          await deletePoll({
            slug,
            creatorToken: FIXTURE_CREATOR_TOKENS[slug],
          }),
        ).toEqual({ ok: true, data: null });

        // The slug stops resolving, which is what makes the page 404.
        expect(await getPollView(slug, voter)).toBeNull();

        const [options, votes, attempts, tally] = await Promise.all([
          prisma.option.count({ where: { pollId } }),
          prisma.vote.count({ where: { pollId } }),
          prisma.voteAttempt.count({ where: { pollId } }),
          prisma.pollTally.count({ where: { pollId } }),
        ]);
        expect({ options, votes, attempts, tally }).toEqual({
          options: 0,
          votes: 0,
          attempts: 0,
          tally: 0,
        });
      });

      it("says unknown-poll for a deleted poll rather than forbidden", async () => {
        const slug = FIXTURES.noVotes;
        const token = FIXTURE_CREATOR_TOKENS[slug];
        await deletePoll({ slug, creatorToken: token });

        // `forbidden` would tell its own creator the poll still exists.
        expect(await getManageView({ slug, creatorToken: token })).toEqual({
          ok: false,
          error: "unknown-poll",
        });
      });
    });
  },
);

describe.skipIf(!writeTestsEnabled())("a closed poll's results", () => {
  beforeEach(seedFixtures);
  afterAll(clearFixtures);

  it("are public, even on a poll that hid them while it was open", async () => {
    /*
     * The failure this closes: `closedByHand` has 30 votes and hides results
     * before voting, so a visitor who never voted was handed a tally with no
     * counts — and the vote card then told them "Voting closed before anyone
     * answered." about thirty people.
     *
     * The setting exists to stop a tally anchoring a vote. Once voting is over
     * there is no vote to anchor, and the capability list is explicit: cannot
     * vote on a closed poll, but can still read its results.
     */
    const poll = await getPollView(FIXTURES.closedByHand, "never-voted-here");
    if (poll === null) throw new Error("fixture missing");

    expect(poll.poll.isOpen).toBe(false);
    expect(poll.tally.respondentCount).toBe(30);
    expect(poll.tally.resultsVisible).toBe(true);
    expect(withCounts(poll.tally).options[0]!.voteCount).toBe(21);
  });

  it("stay hidden while it is still open", async () => {
    // The rule is only lifted by the close, not weakened generally.
    const poll = await getPollView(FIXTURES.singleOpen, "never-voted-here");
    if (poll === null) throw new Error("fixture missing");
    expect(poll.tally.resultsVisible).toBe(false);
  });

  it("open up when a scheduled close has passed", async () => {
    /*
     * `isEffectivelyOpen`, not the stored flag: a poll whose `closes_at` has
     * gone by is closed on the wire even though `is_open` is still true.
     */
    await prisma.poll.update({
      where: { slug: FIXTURES.singleOpen },
      data: { closesAt: new Date("2020-01-01T00:00:00Z") },
    });
    const poll = await getPollView(FIXTURES.singleOpen, "never-voted-here");
    if (poll === null) throw new Error("fixture missing");

    expect(poll.poll.isOpen).toBe(false);
    expect(poll.tally.resultsVisible).toBe(true);
  });
});
