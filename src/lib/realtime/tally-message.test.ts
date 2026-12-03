/*
 * The broadcast's effect on a tally. No component, no socket — the rule is
 * pure, so it is tested as a rule.
 *
 * Every test here names the bug it catches. Two of them are the reason the
 * file exists: the topic is public, so a message is attacker-controlled input
 * and the hidden-results setting has to survive one; and two writers share
 * this value, so ordering them is not optional.
 */

import { describe, expect, it } from "vitest";
import {
  applyRefetch,
  applyTallyMessage,
  tallyMessageSchema,
  withLocalSelection,
  type Applied,
} from "@/lib/realtime/tally-message";
import type { Option, Tally } from "@/lib/schemas/poll";

const POLL = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";

/** The version every fixture tally sits at, so a message can be either side. */
const AT = 10;

const option = (id: string, position: number, voteCount: number): Option => ({
  id,
  label: `Answer ${position}`,
  position,
  voteCount,
});

const visible = (
  over: Partial<Extract<Tally, { resultsVisible: true }>> = {},
): Tally => ({
  resultsVisible: true,
  options: [option(A, 1, 4), option(B, 2, 7)],
  respondentCount: 11,
  mySelection: [A],
  lastVoteAt: new Date("2026-12-01T10:00:00Z"),
  version: AT,
  ...over,
});

const hidden = (): Tally => ({
  resultsVisible: false,
  options: [
    { id: A, label: "Answer 1", position: 1 },
    { id: B, label: "Answer 2", position: 2 },
  ],
  respondentCount: 11,
  mySelection: [],
  lastVoteAt: new Date("2026-12-01T10:00:00Z"),
  version: AT,
});

/** Newer than the fixtures by default, so a test opts in to being stale. */
const message = (over: Record<string, unknown> = {}) => ({
  pollId: POLL,
  version: AT + 1,
  respondentCount: 12,
  options: [
    { id: A, voteCount: 5 },
    { id: B, voteCount: 7 },
  ],
  lastVoteAt: "2026-12-01T11:00:00.000Z",
  at: "2026-12-01T11:00:00.000Z",
  ...over,
});

/**
 * Asserts the message was applied and narrows to it.
 *
 * The union is what makes this necessary, and that is the point: before B5 a
 * caller could read `.tally` off a result that should have been discarded.
 */
const applied = (result: Applied) => {
  expect(result.applied).toBe(true);
  if (!result.applied) throw new Error("unreachable");
  return result;
};

describe("a tally this viewer may not see", () => {
  it("gains no counts even from a message that carries them", () => {
    /*
     * THE BUG. The topic is public — `private => false` — so anyone holding the
     * publishable key can PUBLISH to `poll:<id>`, not merely subscribe. Our own
     * trigger never sends counts for a hidden-results poll, so a message that
     * does is either a stranger's or a future bug, and either way applying it
     * would reveal the running total the setting exists to withhold.
     */
    const { tally } = applied(applyTallyMessage(hidden(), message()));

    expect(tally.resultsVisible).toBe(false);
    // Not "the counts are not rendered" — they are not in the object at all.
    expect(JSON.stringify(tally)).not.toContain("voteCount");
    for (const o of tally.options) expect(o).not.toHaveProperty("voteCount");
  });

  it("still tracks the public fields, which is why it subscribes at all", () => {
    // A non-voter watching a hidden poll sees "Answered: N people" move. Had
    // the hidden branch returned `current` untouched, their page would have sat
    // frozen through a poll that was visibly filling up.
    const { tally, needsRefetch } = applied(
      applyTallyMessage(hidden(), message()),
    );

    expect(tally.respondentCount).toBe(12);
    expect(tally.lastVoteAt).toEqual(new Date("2026-12-01T11:00:00.000Z"));
    // And it costs no round trip: the only thing withheld is the thing they
    // have not earned, so there is nothing to go and ask for.
    expect(needsRefetch).toBe(false);
  });
});

describe("a tally this viewer may see", () => {
  it("patches counts by id, keeping labels the message never carried", () => {
    // The payload carries `id` and `voteCount` only. Rebuilding the option list
    // from it — rather than patching onto what is on screen — would blank every
    // label and lose every position, which is a wholly empty ballot.
    const { tally } = applied(applyTallyMessage(visible(), message()));

    expect(tally.resultsVisible && tally.options).toEqual([
      option(A, 1, 5),
      option(B, 2, 7),
    ]);
  });

  it("leaves an option the message omits alone", () => {
    const { tally } = applied(
      applyTallyMessage(
        visible(),
        message({ options: [{ id: A, voteCount: 9 }] }),
      ),
    );

    expect(tally.resultsVisible && tally.options).toEqual([
      option(A, 1, 9),
      option(B, 2, 7),
    ]);
  });

  it("asks for a refetch when the message withheld the numbers", () => {
    /*
     * A hidden-results poll where this viewer HAS voted: they are entitled to
     * the counts, and the trigger could not put them on a public topic. Without
     * this flag their bars would freeze at their page-load values for the rest
     * of the poll, while the respondent count beside them kept moving — the
     * most confusing possible half-update.
     */
    const { tally, needsRefetch } = applied(
      applyTallyMessage(visible(), message({ options: null })),
    );

    expect(needsRefetch).toBe(true);
    // And nothing is invented in the meantime: the old counts stand until the
    // refetch lands, rather than being zeroed to show "something changed".
    expect(tally.resultsVisible && tally.options).toEqual([
      option(A, 1, 4),
      option(B, 2, 7),
    ]);
  });
});

describe("ordering two writers by version", () => {
  it("discards a message no newer than the screen", () => {
    /*
     * THE BUG B5 EXISTS FOR, in its simplest form. Both writers send FULL
     * snapshots, so whichever ARRIVES last wins — which is not the same as
     * whichever IS newer. A message held up behind a faster one would walk the
     * counts backwards, and on a projected counter a count going down reads as
     * the lost update this project promises cannot happen.
     */
    const stale = applyTallyMessage(visible(), message({ version: AT - 1 }));

    expect(stale.applied).toBe(false);
    expect(stale.applied === false && stale.reason).toBe("not-newer");
  });

  it("discards the duplicate that every single vote produces", () => {
    /*
     * Not an edge case — the NORMAL case. One vote fires both the `options` and
     * the `poll_tallies` trigger, and since B5 deferred them to commit both
     * carry the same final snapshot at the same version. Equal has to be
     * discarded, not just older, or every vote re-renders the bars twice.
     */
    const result = applyTallyMessage(visible(), message({ version: AT }));
    expect(result.applied).toBe(false);
  });

  it("carries the message's version forward when it does apply", () => {
    // Without this the screen's version never advances, so the NEXT duplicate
    // is applied instead of discarded and the ordering does nothing at all.
    const { tally } = applied(
      applyTallyMessage(visible(), message({ version: AT + 5 })),
    );
    expect(tally.version).toBe(AT + 5);
  });
});

describe("what a message is never allowed to decide", () => {
  it("cannot flip resultsVisible in either direction", () => {
    /*
     * `resultsVisible` is per VIEWER — the server's answer to "has this person
     * earned the numbers" — while a broadcast is the same bytes for everyone on
     * the topic. A message that could set it would let one subscriber's state
     * decide another's entitlement.
     */
    expect(
      applied(applyTallyMessage(hidden(), message())).tally.resultsVisible,
    ).toBe(false);
    expect(
      applied(applyTallyMessage(visible(), message({ options: null }))).tally
        .resultsVisible,
    ).toBe(true);
  });

  it("cannot change whose selection this is", () => {
    // `mySelection` comes from this browser's cookie. A broadcast carries no
    // identity, so taking one from it would show a voter someone else's answer
    // as their own.
    const { tally } = applied(applyTallyMessage(visible(), message()));
    expect(tally.mySelection).toEqual([A]);
  });
});

describe("the payload schema", () => {
  it("refuses a negative count rather than rendering a negative bar", () => {
    // `options.vote_count` has `CHECK (vote_count >= 0)` behind it, so a
    // negative never came from our trigger. Width is derived from this number.
    const result = tallyMessageSchema.safeParse(
      message({ options: [{ id: A, voteCount: -1 }] }),
    );
    expect(result.success).toBe(false);
  });

  it("refuses a message with no poll id, which could patch any poll", () => {
    expect(
      tallyMessageSchema.safeParse(message({ pollId: "nope" })).success,
    ).toBe(false);
  });

  it("refuses a message with no version, which could not be ordered", () => {
    const withoutVersion: Record<string, unknown> = message();
    delete withoutVersion.version;
    expect(tallyMessageSchema.safeParse(withoutVersion).success).toBe(false);
  });

  it("accepts a withheld tally, because null is a real answer here", () => {
    // `null` means "this poll hides its results" and must not be confused with
    // a missing field. An `options: z.array(...)` without `.nullable()` would
    // have rejected every message from a hidden-results poll.
    expect(
      tallyMessageSchema.safeParse(message({ options: null })).success,
    ).toBe(true);
  });
});

describe("the timestamp", () => {
  it("becomes null rather than an Invalid Date", () => {
    // The detail row renders this. `new Date("banana")` is a Date, passes a
    // null check, and prints "Invalid Date" on the page.
    const { tally } = applied(
      applyTallyMessage(visible(), message({ lastVoteAt: "banana" })),
    );
    expect(tally.lastVoteAt).toBeNull();
  });

  it("is read as UTC, not as local time", () => {
    /*
     * The trigger formats with a literal Z. Without it, Postgres' default
     * rendering would be parsed as local time and the "Last vote" row would be
     * wrong by the viewer's offset — invisible to anyone developing in UTC.
     */
    const { tally } = applied(
      applyTallyMessage(
        visible(),
        message({ lastVoteAt: "2026-12-01T11:00:00.000Z" }),
      ),
    );
    expect(tally.lastVoteAt?.toISOString()).toBe("2026-12-01T11:00:00.000Z");
  });
});

describe("the refetch's selection", () => {
  it("keeps the local one, so a vote in flight is not undone", () => {
    /*
     * THE BUG, and it was mine: the refetch applied `result.data` whole.
     *
     * A7 lets a tap commit optimistically while the request is in flight. So
     * on a hidden-results poll, this sequence flickers:
     *   1. the voter is on A, and taps B — the screen moves to B at once
     *   2. someone else's vote arrives as a broadcast with no counts
     *   3. the refetch fires and the server, not yet having seen the tap,
     *      answers "selection: A"
     *   4. applying that whole answer puts the radio back on A
     *   5. the vote's own response lands and moves it to B again
     * Two writers, one value, and only one of them had a sequence number.
     */
    const server = visible({
      options: [option(A, 1, 9), option(B, 2, 7)],
      respondentCount: 16,
      mySelection: [A],
    });

    const merged = withLocalSelection(server, [B]);

    // The counts are the server's — that is what the round trip was for.
    expect(merged.resultsVisible && merged.options).toEqual([
      option(A, 1, 9),
      option(B, 2, 7),
    ]);
    expect(merged.respondentCount).toBe(16);
    // The selection is this browser's, which is the newer intent.
    expect(merged.mySelection).toEqual([B]);
  });

  it("carries the discriminant through, so a hidden tally stays hidden", () => {
    // A spread over a union that lost `resultsVisible` would widen the type and
    // put this back where the rest of the file started.
    const merged = withLocalSelection(hidden(), [A]);
    expect(merged.resultsVisible).toBe(false);
    expect(JSON.stringify(merged)).not.toContain("voteCount");
  });
});

describe("a refetch that lost a race with a broadcast", () => {
  it("is refused rather than setting the version backwards", () => {
    /*
     * THE HOLE THE REFETCH'S OWN SEQUENCER DOES NOT COVER. It orders refetches
     * against each other and knows nothing about broadcasts:
     *
     *   1. a message at v11 lands with no counts; a refetch goes out
     *   2. another vote's message at v12 lands and is applied
     *   3. the refetch answers with the world at v11
     *
     * Applying step 3 is worse than showing stale counts — it puts `version`
     * BACK to 11, so the v12 message that already landed is the newest the
     * screen will accept, and the next real message at 12 is discarded as
     * not-newer. The bars then sit wrong until v13.
     *
     * Safe to refuse: if step 2's message also withheld counts, it issued its
     * own refetch, which supersedes this one.
     */
    const onScreen = visible({ version: 12 });
    const late = visible({ version: 11, respondentCount: 1 });

    expect(applyRefetch(onScreen, late, [B])).toBeNull();
  });

  it("applies an equal version, which is the ordinary case", () => {
    // The refetch was triggered BY the message the screen is sitting at, so
    // equal is what success looks like. Refusing it would make the refetch
    // never work at all.
    const onScreen = visible({ version: 12 });
    const answer = visible({
      version: 12,
      options: [option(A, 1, 9), option(B, 2, 7)],
    });

    const merged = applyRefetch(onScreen, answer, [B]);

    expect(merged?.resultsVisible && merged.options).toEqual([
      option(A, 1, 9),
      option(B, 2, 7),
    ]);
    // And it still keeps the local selection, which is the other half.
    expect(merged?.mySelection).toEqual([B]);
  });
});
