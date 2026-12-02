/*
 * These call the real service, not a mock of it. That is the point of the
 * signatures being plain arguments and plain data: the vote-case assertions
 * here are the same ones B7's integration list repeats, so they carry over.
 *
 * The file does NOT pass unchanged at B3, and an earlier header claimed it
 * would. It imports `resetStore` from the Phase-A-only store and asserts
 * fixture totals that live in that module's seed data, so B3 needs an
 * equivalent way to put Postgres into a known state before these run.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tally } from "@/lib/schemas/poll";
import {
  castVote,
  createPoll,
  deletePoll,
  getManageView,
  getPollView,
  getTally,
  setPollOpen,
} from "@/lib/services/poll";
import {
  FIXTURE_CREATOR_TOKENS,
  resetStore,
  store,
} from "@/lib/services/_store";
import * as slug from "@/lib/services/slug";

/** The fixture slugs, which the awkward states hang off. */
const SINGLE_OPEN = "q7Hk2mPa";
const CLOSED_BY_HAND = "Lm3vR8tc";
const MULTI_SHOWN = "Zp5wN2qe";
const NO_VOTES = "Hx8dK4sb";

const voter = "voter-under-test";
/** Unused by the service until B2, but part of its signature. */
const ipHash = "ip-hash-under-test";

const view = async (slug: string) => {
  const result = await getPollView(slug, voter);
  if (result === null) throw new Error(`fixture ${slug} missing`);
  /*
   * Flattened, because `PollView` nests the numbers under `tally` and these
   * assertions read them directly. `tally` is kept under its own name too, for
   * the ones that assert on the visible/hidden union rather than a value.
   */
  return { ...result.tally, poll: result.poll, tally: result.tally };
};

/**
 * Narrows a tally this viewer has earned sight of.
 *
 * Throws rather than asserting, so a caller gets the counts or the test fails
 * saying why — and so every `voteCount` read below doubles as a check that the
 * visibility gate opened when it should have.
 */
const withCounts = (tally: Tally) => {
  if (!tally.resultsVisible) throw new Error("expected a visible tally");
  return tally;
};

/** The stored row, for the tests that need a fixture the seed does not have. */
const bySlugInStore = (slug: string) => {
  for (const poll of store.polls.values()) if (poll.slug === slug) return poll;
  throw new Error(`fixture ${slug} missing`);
};

const optionsInStore = (pollId: string) =>
  [...store.options.values()]
    .filter((option) => option.pollId === pollId)
    .sort((a, b) => a.position - b.position);

beforeEach(() => {
  resetStore();
});

describe("fixtures", () => {
  it("counts the people who answered, whether or not they may see the tally", async () => {
    const poll = await view(SINGLE_OPEN);
    // One answer each, so people and selections are the same number: 38.
    expect(poll.respondentCount).toBe(38);
    /*
     * And no per-option counts, because this viewer has not voted on a poll
     * whose creator left the results hidden. `respondentCount` stays: it says
     * how busy the poll is, not which answer is winning.
     */
    expect(poll.tally.resultsVisible).toBe(false);
  });

  it("derives counts from votes, so they cannot disagree", async () => {
    const poll = await view(MULTI_SHOWN);
    const tally = withCounts(poll.tally);
    const selections = tally.options.reduce((sum, o) => sum + o.voteCount, 0);
    expect(selections).toBe(61);
    expect(poll.respondentCount).toBe(34);
    // Which is what makes the bars legitimately sum past 100%.
    expect(selections / poll.respondentCount).toBeGreaterThan(1);
  });

  it("has a poll with no votes at all", async () => {
    const poll = await view(NO_VOTES);
    expect(poll.respondentCount).toBe(0);
    expect(poll.lastVoteAt).toBeNull();
  });

  it("separates a scheduled close from an actual one", async () => {
    expect((await view(SINGLE_OPEN)).poll.closesAt).not.toBeNull();
    expect((await view(SINGLE_OPEN)).poll.closedAt).toBeNull();

    const closed = await view(CLOSED_BY_HAND);
    expect(closed.poll.isOpen).toBe(false);
    expect(closed.poll.closesAt).toBeNull();
    expect(closed.poll.closedAt).not.toBeNull();
  });
});

describe("getPollView", () => {
  it("never returns the creator token", async () => {
    const poll = await view(SINGLE_OPEN);
    expect(Object.keys(poll.poll)).not.toContain("creatorToken");
    /*
     * The token's VALUE, taken from the fixture rather than written out here —
     * so the assertion catches a leak under some other field name, which the
     * key check above cannot. An inline literal would drift from the fixture
     * and leave this passing while guarding nothing.
     */
    expect(JSON.stringify(poll)).not.toContain(
      FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    );
  });

  it("orders options by position", async () => {
    const poll = await view(MULTI_SHOWN);
    expect(poll.options.map((o) => o.position)).toEqual([1, 2, 3, 4, 5]);
  });

  it("hides results until this voter has voted", async () => {
    expect((await view(SINGLE_OPEN)).resultsVisible).toBe(false);

    const before = await view(SINGLE_OPEN);
    await castVote({
      pollId: before.poll.id,
      optionId: before.options[0].id,
      voterToken: voter,
      ipHash,
    });

    expect((await view(SINGLE_OPEN)).resultsVisible).toBe(true);
  });

  it("shows results before voting when the creator allowed it", async () => {
    expect((await view(MULTI_SHOWN)).resultsVisible).toBe(true);
  });

  it("returns null for a slug nobody owns", async () => {
    expect(await getPollView("nosuchpoll", voter)).toBeNull();
  });
});

describe("castVote", () => {
  it("records a first vote and adds one respondent", async () => {
    const before = await view(SINGLE_OPEN);
    const result = await castVote({
      pollId: before.poll.id,
      optionId: before.options[0].id,
      voterToken: voter,
      ipHash,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(withCounts(result.data).options[0].voteCount).toBe(16);
    expect(result.data.respondentCount).toBe(39);
    expect(result.data.mySelection).toEqual([before.options[0].id]);
  });

  it("moves a single-answer vote without changing the total", async () => {
    const before = await view(SINGLE_OPEN);
    const first = before.options[0].id;
    const second = before.options[1].id;

    await castVote({
      pollId: before.poll.id,
      optionId: first,
      voterToken: voter,
      ipHash,
    });
    const moved = await castVote({
      pollId: before.poll.id,
      optionId: second,
      voterToken: voter,
      ipHash,
    });

    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const total = withCounts(moved.data).options.reduce(
      (sum, o) => sum + o.voteCount,
      0,
    );
    // One vote in, one vote moved: 38 + 1, and the move adds nothing.
    expect(total).toBe(39);
    expect(withCounts(moved.data).options[0].voteCount).toBe(15);
    expect(withCounts(moved.data).options[1].voteCount).toBe(12);
    expect(moved.data.mySelection).toEqual([second]);
    // Still one person, not two.
    expect(moved.data.respondentCount).toBe(39);
  });

  it("deselects when a chosen option is tapped again", async () => {
    const before = await view(MULTI_SHOWN);
    const option = before.options[0].id;

    await castVote({
      pollId: before.poll.id,
      optionId: option,
      voterToken: voter,
      ipHash,
    });
    const off = await castVote({
      pollId: before.poll.id,
      optionId: option,
      voterToken: voter,
      ipHash,
    });

    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(off.data.mySelection).toEqual([]);
    expect(withCounts(off.data).options[0].voteCount).toBe(14);
    // Their last selection went, so they stop counting as a respondent.
    expect(off.data.respondentCount).toBe(34);
  });

  it("lets a multi-answer voter hold several options at once", async () => {
    const before = await view(MULTI_SHOWN);
    await castVote({
      pollId: before.poll.id,
      optionId: before.options[0].id,
      voterToken: voter,
      ipHash,
    });
    const second = await castVote({
      pollId: before.poll.id,
      optionId: before.options[2].id,
      voterToken: voter,
      ipHash,
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.mySelection).toHaveLength(2);
    // Two selections from one new person.
    expect(second.data.respondentCount).toBe(35);
  });

  it("refuses a closed poll", async () => {
    const closed = await view(CLOSED_BY_HAND);
    const result = await castVote({
      pollId: closed.poll.id,
      optionId: closed.options[0].id,
      voterToken: voter,
      ipHash,
    });
    expect(result).toEqual({ ok: false, error: "poll-closed" });
  });

  it("refuses an option that belongs to another poll", async () => {
    const poll = await view(SINGLE_OPEN);
    const other = await view(MULTI_SHOWN);
    const result = await castVote({
      pollId: poll.poll.id,
      optionId: other.options[0].id,
      voterToken: voter,
      ipHash,
    });
    expect(result).toEqual({ ok: false, error: "unknown-option" });
  });
});

describe("createPoll", () => {
  it("retries when the generated slug is already taken", async () => {
    const taken = (await view(SINGLE_OPEN)).poll.slug;
    const sequence = [taken, "FreshSlg"];
    const spy = vi
      .spyOn(slug, "randomSlug")
      .mockImplementation(() => sequence.shift() ?? "fallback0");

    const created = await createPoll({
      question: "Does the retry fire?",
      options: [{ label: "A" }, { label: "B" }],
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: undefined,
    });

    // Asked twice, and kept the one that was free.
    expect(spy).toHaveBeenCalledTimes(2);
    expect(created.slug).toBe("FreshSlg");
    // And the collision did not overwrite the poll that already held the slug.
    expect((await view(taken)).poll.question).toBe(
      "Where should we eat on Friday?",
    );
    spy.mockRestore();
  });

  it("returns a slug and the creator token, and the poll reads back", async () => {
    const created = await createPoll({
      question: "Tea or coffee?",
      options: [{ label: "Tea" }, { label: "Coffee" }],
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: undefined,
    });

    expect(created.slug).toHaveLength(8);
    expect(created.creatorToken).not.toBe("");

    const poll = await view(created.slug);
    expect(poll.poll.question).toBe("Tea or coffee?");
    expect(poll.poll.isOpen).toBe(true);
    expect(poll.options.map((o) => o.label)).toEqual(["Tea", "Coffee"]);
    // Form order is the stored order.
    expect(poll.options.map((o) => o.position)).toEqual([1, 2]);
  });

  it("mints slugs from the base62 alphabet only", async () => {
    const slugs = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const { slug } = await createPoll({
        question: `Poll ${i}`,
        options: [{ label: "A" }, { label: "B" }],
        allowMultiple: false,
        showResultsBeforeVote: false,
        closesAt: undefined,
      });
      expect(slug).toMatch(/^[0-9A-Za-z]{8}$/);
      slugs.add(slug);
    }
    // Not a proof of uniqueness, but a collision here would mean something is badly wrong.
    expect(slugs.size).toBe(40);
  });
});

describe("the defects the A3 review found", () => {
  it("treats a repeat tap on a single-answer poll as a no-op, not a deselect", async () => {
    const before = await view(SINGLE_OPEN);
    const option = before.options[0].id;
    const args = {
      pollId: before.poll.id,
      optionId: option,
      voterToken: voter,
      ipHash,
    };

    await castVote(args);
    const again = await castVote(args);

    expect(again.ok).toBe(true);
    if (!again.ok) return;
    /*
     * The property A7 rests on: setting a selection is safe to repeat. A toggle
     * here would mean a retry after a lost response destroys the vote.
     */
    expect(again.data.mySelection).toEqual([option]);
    expect(withCounts(again.data).options[0].voteCount).toBe(16);
    expect(again.data.respondentCount).toBe(39);
    expect(again.data.resultsVisible).toBe(true);
  });

  it("refuses a vote once the scheduled close time has passed", async () => {
    const { slug: pollSlug, creatorToken } = await createPoll({
      question: "Expired before anyone voted?",
      options: [{ label: "A" }, { label: "B" }],
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: undefined,
    });

    // Scheduled closes are write-once through the schema, so reach past it to
    // simulate a close time arriving while the poll is live.
    const stored = [...store.polls.values()].find((p) => p.slug === pollSlug);
    if (stored === undefined) throw new Error("poll missing");
    stored.closesAt = new Date(Date.now() - 1000);

    const poll = await view(pollSlug);
    // Open on the wire means open right now, not the stored flag.
    expect(poll.poll.isOpen).toBe(false);
    expect(poll.poll.closedAt).toBeNull();

    expect(
      await castVote({
        pollId: poll.poll.id,
        optionId: poll.options[0].id,
        voterToken: voter,
        ipHash,
      }),
    ).toEqual({ ok: false, error: "poll-closed" });

    // Reopening clears the spent time, or Reopen would appear to do nothing.
    const reopened = await setPollOpen({
      slug: pollSlug,
      creatorToken,
      isOpen: true,
    });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.data.isOpen).toBe(true);
    expect(reopened.data.closesAt).toBeNull();
  });

  it("does not move lastVoteAt when a vote is merely changed", async () => {
    /*
     * The clock is controlled on purpose. Cast and move land in the same
     * millisecond otherwise, which makes `createdAt` and `changedAt` identical
     * and lets the assertion pass against either definition — a test that
     * cannot fail. Five minutes apart, only `max(created_at)` holds.
     */
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
      const before = await view(NO_VOTES);
      const first = await castVote({
        pollId: before.poll.id,
        optionId: before.options[0].id,
        voterToken: voter,
        ipHash,
      });
      if (!first.ok) throw new Error("vote failed");
      const cast = first.data.lastVoteAt;
      expect(cast).toEqual(new Date("2026-12-01T10:00:00Z"));

      vi.setSystemTime(new Date("2026-12-01T10:05:00Z"));
      const moved = await castVote({
        pollId: before.poll.id,
        optionId: before.options[1].id,
        voterToken: voter,
        ipHash,
      });
      expect(moved.ok).toBe(true);
      if (!moved.ok) return;
      // max(created_at): a change patches the counts but is not a new vote.
      expect(moved.data.lastVoteAt).toEqual(cast);
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries lastVoteAt and resultsVisible on a tally, which only a refetch refreshes", async () => {
    const poll = await view(MULTI_SHOWN);
    const tally = await getTally(poll.poll.id, voter);

    expect(tally.ok).toBe(true);
    if (!tally.ok) return;
    expect(tally.data.lastVoteAt).not.toBeNull();
    expect(tally.data.resultsVisible).toBe(true);
    expect(tally.data.respondentCount).toBe(34);
    expect(tally.data.mySelection).toEqual([]);
  });

  it("hands out copies of its dates, so a caller cannot corrupt the store", async () => {
    const poll = await view(SINGLE_OPEN);
    poll.poll.createdAt.setFullYear(1999);

    const again = await view(SINGLE_OPEN);
    expect(again.poll.createdAt.getFullYear()).not.toBe(1999);
  });

  it("withholds the creator token from setPollOpen's return too", async () => {
    const created = await createPoll({
      question: "Does close leak the token?",
      options: [{ label: "A" }, { label: "B" }],
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: undefined,
    });
    const closed = await setPollOpen({
      slug: created.slug,
      creatorToken: created.creatorToken,
      isOpen: false,
    });

    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(Object.keys(closed.data)).not.toContain("creatorToken");
    expect(JSON.stringify(closed.data)).not.toContain(created.creatorToken);
  });
});

describe("setPollOpen and deletePoll", () => {
  const creatorOf = async (slug: string) => {
    const created = await createPoll({
      question: `A poll for ${slug}`,
      options: [{ label: "A" }, { label: "B" }],
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: undefined,
    });
    return created;
  };

  it("stamps closedAt on close and clears it on reopen", async () => {
    const { slug, creatorToken } = await creatorOf("close");

    const closed = await setPollOpen({ slug, creatorToken, isOpen: false });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(closed.data.isOpen).toBe(false);
    expect(closed.data.closedAt).not.toBeNull();

    const reopened = await setPollOpen({ slug, creatorToken, isOpen: true });
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.data.closedAt).toBeNull();
  });

  it("refuses a mismatched creator token", async () => {
    const { slug } = await creatorOf("forbidden");
    expect(
      await setPollOpen({ slug, creatorToken: "not-the-token", isOpen: false }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await deletePoll({ slug, creatorToken: "not-the-token" })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });

  it("cascades a delete, so the slug stops resolving", async () => {
    const { slug, creatorToken } = await creatorOf("delete");
    const poll = await view(slug);

    await castVote({
      pollId: poll.poll.id,
      optionId: poll.options[0].id,
      voterToken: voter,
      ipHash,
    });

    expect(await deletePoll({ slug, creatorToken })).toEqual({
      ok: true,
      data: null,
    });
    expect(await getPollView(slug, voter)).toBeNull();
    // Options and votes went with it, so a stale tally read cannot resurrect them.
    expect(await getTally(poll.poll.id, voter)).toEqual({
      ok: false,
      error: "unknown-poll",
    });
  });
});

describe("taking back your only vote", () => {
  it("closes the tally again on a poll that hides it", async () => {
    /*
     * Needs a poll that is BOTH multi-answer (so a deselect is possible) and
     * results-hidden, which no fixture is — deselecting is the only way to go
     * from having voted back to not having voted, and "having voted" is what
     * earns sight of the numbers. Documented in the plan's capability list, so
     * it is pinned here rather than left as a consequence nobody checked.
     */
    const poll = bySlugInStore(MULTI_SHOWN);
    poll.showResultsBeforeVote = false;
    const option = optionsInStore(poll.id)[0];

    const on = await castVote({
      pollId: poll.id,
      optionId: option.id,
      voterToken: voter,
      ipHash,
    });
    expect(on.ok && on.data.resultsVisible).toBe(true);

    const off = await castVote({
      pollId: poll.id,
      optionId: option.id,
      voterToken: voter,
      ipHash,
    });
    expect(off.ok && off.data.resultsVisible).toBe(false);
    expect(off.ok && off.data.options[0]).not.toHaveProperty("voteCount");

    // And a refetch agrees, rather than the gate depending on which call it was.
    const again = await getTally(poll.id, voter);
    expect(again.ok && again.data.resultsVisible).toBe(false);
  });
});

describe("getManageView", () => {
  it("gives the creator the counts even on a poll that hides them", async () => {
    /*
     * The rule it would be easy to get wrong by being consistent:
     * `showResultsBeforeVote` exists so a running total cannot anchor a
     * VOTER's first vote. Applying it to the creator would withhold a poll's
     * results from the person who set it and owns it, on the screen whose
     * whole purpose is watching them.
     */
    const poll = bySlugInStore(SINGLE_OPEN);
    expect(poll.showResultsBeforeVote).toBe(false);

    const result = await getManageView({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    });
    if (!result.ok) throw new Error("expected ok");

    expect(result.data.options[0].voteCount).toBe(15);
    expect(result.data.respondentCount).toBe(38);
    expect(result.data.lastVoteAt).not.toBeNull();
  });

  it("refuses a token that does not match, and says forbidden", async () => {
    const result = await getManageView({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS.Lm3vR8tc,
    });
    expect(result).toEqual({ ok: false, error: "forbidden" });
  });

  it("never returns the creator token to the caller", async () => {
    const result = await getManageView({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    });
    if (!result.ok) throw new Error("expected ok");
    /*
     * The caller already holds it, so echoing it back is not a disclosure — it
     * is a habit that puts the token into a render tree, which is how it ends
     * up in page source on some later screen.
     */
    expect(JSON.stringify(result.data)).not.toContain(
      FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    );
  });

  it("says unknown-poll for a deleted poll rather than forbidden", async () => {
    await deletePoll({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    });

    const result = await getManageView({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
    });
    // `forbidden` would tell its own creator the poll still exists somewhere.
    expect(result).toEqual({ ok: false, error: "unknown-poll" });
  });
});
