/*
 * The broadcast's effect on a tally. No component, no socket — the rule is
 * pure, so it is tested as a rule.
 *
 * Every test here names the bug it catches. The first one is the reason the
 * file exists: the topic is public, so a message is attacker-controlled input,
 * and the hidden-results setting has to survive one.
 */

import { describe, expect, it } from "vitest";
import {
  applyTallyMessage,
  tallyMessageSchema,
  withLocalSelection,
} from "@/lib/realtime/tally-message";
import type { Option, Tally } from "@/lib/schemas/poll";

const POLL = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const B = "33333333-3333-4333-8333-333333333333";

const option = (id: string, position: number, voteCount: number): Option => ({
  id,
  label: `Answer ${position}`,
  position,
  voteCount,
});

const visible = (): Tally => ({
  resultsVisible: true,
  options: [option(A, 1, 4), option(B, 2, 7)],
  respondentCount: 11,
  mySelection: [A],
  lastVoteAt: new Date("2026-12-01T10:00:00Z"),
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
});

const message = (over: Record<string, unknown> = {}) => ({
  pollId: POLL,
  respondentCount: 12,
  options: [
    { id: A, voteCount: 5 },
    { id: B, voteCount: 7 },
  ],
  lastVoteAt: "2026-12-01T11:00:00.000Z",
  at: "2026-12-01T11:00:00.000Z",
  ...over,
});

describe("a tally this viewer may not see", () => {
  it("gains no counts even from a message that carries them", () => {
    /*
     * THE BUG. The topic is public — `private => false` — so anyone holding the
     * publishable key can PUBLISH to `poll:<id>`, not merely subscribe. Our own
     * trigger never sends counts for a hidden-results poll, so a message that
     * does is either a stranger's or a future bug, and either way applying it
     * would reveal the running total the setting exists to withhold.
     */
    const { tally } = applyTallyMessage(hidden(), message());

    expect(tally.resultsVisible).toBe(false);
    // Not "the counts are not rendered" — they are not in the object at all.
    expect(JSON.stringify(tally)).not.toContain("voteCount");
    for (const o of tally.options) expect(o).not.toHaveProperty("voteCount");
  });

  it("still tracks the public fields, which is why it subscribes at all", () => {
    // A non-voter watching a hidden poll sees "Answered: N people" move. Had
    // the hidden branch returned `current` untouched, their page would have sat
    // frozen through a poll that was visibly filling up.
    const { tally, needsRefetch } = applyTallyMessage(hidden(), message());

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
    const { tally } = applyTallyMessage(visible(), message());

    expect(tally.resultsVisible && tally.options).toEqual([
      option(A, 1, 5),
      option(B, 2, 7),
    ]);
  });

  it("leaves an option the message omits alone", () => {
    /*
     * One vote fires two triggers — `options` and `poll_tallies` — so two
     * messages arrive for it. They are full snapshots, which is what makes that
     * harmless. A patch that treated a missing id as zero would blank half the
     * poll the moment any message was partial.
     */
    const { tally } = applyTallyMessage(
      visible(),
      message({ options: [{ id: A, voteCount: 9 }] }),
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
    const { tally, needsRefetch } = applyTallyMessage(
      visible(),
      message({ options: null }),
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

describe("what a message is never allowed to decide", () => {
  it("cannot flip resultsVisible in either direction", () => {
    /*
     * `resultsVisible` is per VIEWER — the server's answer to "has this person
     * earned the numbers" — while a broadcast is the same bytes for everyone on
     * the topic. A message that could set it would let one subscriber's state
     * decide another's entitlement.
     */
    expect(applyTallyMessage(hidden(), message()).tally.resultsVisible).toBe(
      false,
    );
    expect(
      applyTallyMessage(visible(), message({ options: null })).tally
        .resultsVisible,
    ).toBe(true);
  });

  it("cannot change whose selection this is", () => {
    // `mySelection` comes from this browser's cookie. A broadcast carries no
    // identity, so taking one from it would show a voter someone else's answer
    // as their own.
    const { tally } = applyTallyMessage(visible(), message());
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
    const { tally } = applyTallyMessage(
      visible(),
      message({ lastVoteAt: "banana" }),
    );
    expect(tally.lastVoteAt).toBeNull();
  });

  it("is read as UTC, not as local time", () => {
    /*
     * The trigger formats with a literal Z. Without it, Postgres' default
     * rendering would be parsed as local time and the "Last vote" row would be
     * wrong by the viewer's offset — invisible to anyone developing in UTC.
     */
    const { tally } = applyTallyMessage(
      visible(),
      message({ lastVoteAt: "2026-12-01T11:00:00.000Z" }),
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
    const server: Tally = {
      resultsVisible: true,
      options: [option(A, 1, 9), option(B, 2, 7)],
      respondentCount: 16,
      mySelection: [A],
      lastVoteAt: new Date("2026-12-01T11:00:00Z"),
    };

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
