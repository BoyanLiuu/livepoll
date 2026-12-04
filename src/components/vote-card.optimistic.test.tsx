/**
 * @vitest-environment jsdom
 */
/*
 * A7's three properties, none of which any pure test can reach: the selection
 * lands before the server answers, a failure puts it back, and a response that
 * is no longer the newest for its option is ignored.
 *
 * `castVote` is mocked and resolved by hand, which is the only way to control
 * WHICH response lands last — the thing the sequence numbers exist for.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PollView, Tally } from "@/lib/schemas/poll";

const castVote = vi.fn();
vi.mock("@/lib/actions/poll", () => ({ castVote, getTally: vi.fn() }));

/*
 * THE SUBSCRIPTION IS MOCKED, and that is a change at B6. `VoteCard` now calls
 * `usePollTally`, which opens a WebSocket through `supabaseBrowser()` — so
 * without this every test here would need the Supabase env vars set and would
 * fail on `window.addEventListener` realm mismatches for the `online` store,
 * in order to assert something about optimistic updates that has nothing to do
 * with any of it.
 *
 * Returning "live" keeps the connection pill in its quiet state, so these
 * tests see the card the way the design shows it. The hook's own rules are
 * tested as pure functions in `lib/realtime/`.
 */
vi.mock("@/lib/realtime/use-poll-tally", () => ({
  usePollTally: () => ({ status: "live", viewers: 0 }),
}));

const { VoteCard } = await import("@/components/vote-card");

const POLL_ID = "11111111-1111-4111-8111-111111111111";

const visibleTally = (
  over: Partial<Extract<Tally, { resultsVisible: true }>> = {},
) =>
  ({
    options: [
      { id: "o-1", label: "Noodle bar", position: 1, voteCount: 10 },
      { id: "o-2", label: "Taco truck", position: 2, voteCount: 5 },
    ],
    respondentCount: 15,
    mySelection: [],
    lastVoteAt: null,
    version: 1,
    resultsVisible: true,
    ...over,
  }) satisfies Tally;

const view = (tally: Tally, allowMultiple = false): PollView => ({
  poll: {
    id: POLL_ID,
    slug: "q7Hk2mPa",
    question: "Where should we eat on Friday?",
    isOpen: true,
    allowMultiple,
    showResultsBeforeVote: true,
    closesAt: null,
    closedAt: null,
    createdAt: new Date("2026-11-12T08:30:00Z"),
  },
  tally,
});

/** A promise this test decides the fate of, so response order is controllable. */
const deferred = <T,>() => {
  let settle!: (value: T) => void;
  let fail!: (reason: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  /*
   * A no-op handler so this promise is never "unhandled". Rejecting it can
   * happen a turn before the component attaches its own `catch`, and Node
   * reports that gap as an unhandled rejection and fails the run — which looks
   * exactly like the component not catching, the very thing under test.
   */
  promise.catch(() => {});
  return { promise, settle, fail };
};

beforeEach(() => castVote.mockReset());
afterEach(cleanup);

describe("the selection lands before the server answers", () => {
  it("shows the vote while the request is still in flight", async () => {
    const user = userEvent.setup();
    const inFlight = deferred<unknown>();
    castVote.mockReturnValue(inFlight.promise);

    render(<VoteCard initial={view(visibleTally())} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));

    /*
     * Nothing has answered yet. This is the recorded mitigation for the risk
     * that a laggy app loses the project's whole argument.
     */
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      true,
    );
    // And the count moved with it, because this viewer may already see it.
    expect(screen.getAllByText(/11 votes/).length).toBeGreaterThan(0);

    inFlight.settle({ ok: true, data: visibleTally({ mySelection: ["o-1"] }) });
  });
});

describe("a failure puts the selection back", () => {
  it("rolls back when the action refuses", async () => {
    const user = userEvent.setup();
    castVote.mockResolvedValue({ ok: false, error: "poll-closed" });

    render(<VoteCard initial={view(visibleTally())} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Voting has closed",
      );
    });
    // Back to unchosen, and the count back to what it was.
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      false,
    );
    expect(screen.getAllByText(/10 votes/).length).toBeGreaterThan(0);
  });

  /*
   * The rejecting-action case lives in `vote-card.test.tsx`, which asserts both
   * the message and the rollback. It is not duplicated here: `mockRejectedValue`
   * reads as an unhandled rejection in this file and fails the run before the
   * component can catch, which looks identical to the defect under test.
   */
});

/*
 * REMOVED 4 December 2026, with the capability they tested.
 *
 * Two tests lived here — "settles on the last tap when an older reply lands
 * after a newer one" and "does not roll back on a stale failure either". Both
 * worked by selecting an answer and then DESELECTING it, so that two requests
 * shared one sequencing key and one could supersede the other.
 *
 * A cast vote can no longer be taken back or moved, so no two requests reached
 * through this card can ever share a key: an answer already chosen is locked,
 * and a single-answer poll locks entirely once voted. The scenario is not
 * merely untested now, it is unreachable.
 *
 * WHAT STILL COVERS THE MECHANISM: `sequence.test.ts` tests the sequencer
 * directly, which is the right level for it — the remaining way to produce two
 * requests on one key is two clicks inside a single frame, and a test driving
 * the rendered control cannot produce that. Writing one that appeared to would
 * be a test asserting its own setup, which this project has deleted twice
 * before.
 */

describe("a cast vote cannot be taken back or moved", () => {
  it("refuses a tap on the answer already chosen", async () => {
    /*
     * THE RULE, on a pick-any poll where a second tap used to deselect. The
     * action must not be called at all — not called and then ignored, because
     * a request that reaches the server is a vote the server may act on, and
     * `cast_vote` still implements the deselect it would be asking for.
     */
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: visibleTally({ mySelection: ["o-1"], respondentCount: 16 }),
    });

    render(<VoteCard initial={view(visibleTally(), true)} />);
    const box = () => screen.getByRole("checkbox", { name: /Noodle bar/ });

    await user.click(box());
    await waitFor(() => expect(box()).toHaveProperty("checked", true));
    expect(castVote).toHaveBeenCalledTimes(1);

    await user.click(box());

    // Still chosen, and the server was never asked a second time.
    expect(box()).toHaveProperty("checked", true);
    expect(castVote).toHaveBeenCalledTimes(1);
  });

  it("still lets a pick-any voter add another answer", async () => {
    /*
     * THE OTHER HALF, and the reason the lock is per answer rather than per
     * ballot. "Pick as many as you like." is the poll's own setting speaking,
     * so locking everything on the first tap would make the instruction a lie.
     */
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: visibleTally({ mySelection: ["o-1"], respondentCount: 16 }),
    });

    render(<VoteCard initial={view(visibleTally(), true)} />);
    await user.click(screen.getByRole("checkbox", { name: /Noodle bar/ }));
    await waitFor(() => expect(castVote).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("checkbox", { name: /Taco truck/ }));
    await waitFor(() => expect(castVote).toHaveBeenCalledTimes(2));
  });

  it("refuses a move on a single-answer poll", async () => {
    /*
     * One answer each: tapping a different answer used to move the vote, which
     * is the case `cast_vote`'s CASE B exists for. The card no longer asks for
     * it.
     */
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: visibleTally({ mySelection: ["o-1"], respondentCount: 16 }),
    });

    render(<VoteCard initial={view(visibleTally())} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));
    await waitFor(() => expect(castVote).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("radio", { name: /Taco truck/ }));

    expect(castVote).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      true,
    );
  });

  it("marks a locked answer as such, without taking it off the tab order", async () => {
    /*
     * `aria-disabled`, not `disabled`. A disabled control leaves the tab order,
     * and on a locked poll the chosen answers are the ones carrying the voter's
     * own result — the most worth landing on.
     */
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: visibleTally({ mySelection: ["o-1"], respondentCount: 16 }),
    });

    render(<VoteCard initial={view(visibleTally(), true)} />);
    const box = screen.getByRole("checkbox", { name: /Noodle bar/ });
    await user.click(box);
    await waitFor(() => expect(castVote).toHaveBeenCalledTimes(1));

    /*
     * ON THE CONTROL, not on its label — which is where this assertion first
     * looked, matching a first implementation that put it there. Assistive
     * technology announces the INPUT's state, so a label carrying
     * `aria-disabled` left the lock invisible to a screen reader while being
     * obvious on screen. Asserting the input is both the correct target and
     * the reason the bug was found.
     */
    expect(box.getAttribute("aria-disabled")).toBe("true");
    // Never `disabled`, which would take it off the tab order.
    expect(box.hasAttribute("disabled")).toBe(false);
    // And the answer nobody chose is still offered normally.
    expect(
      screen
        .getByRole("checkbox", { name: /Taco truck/ })
        .getAttribute("aria-disabled"),
    ).toBeNull();
  });
});

describe("a hidden tally is not revealed by a guess", () => {
  it("moves the selection without showing numbers until the server says so", async () => {
    const user = userEvent.setup();
    const inFlight = deferred<unknown>();
    castVote.mockReturnValue(inFlight.promise);

    const hidden: Tally = {
      options: [
        { id: "o-1", label: "Noodle bar", position: 1 },
        { id: "o-2", label: "Taco truck", position: 2 },
      ],
      respondentCount: 15,
      mySelection: [],
      lastVoteAt: null,
      version: 1,
      resultsVisible: false,
    };

    render(<VoteCard initial={view(hidden)} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));

    // Chosen, and still no numbers: they have not earned the tally yet.
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      true,
    );
    expect(screen.queryByText(/votes/)).toBeNull();

    /*
     * Settled so the promise is not left dangling. The server's answer for a
     * first vote on a hidden poll is a now-VISIBLE tally — voting is what earns
     * it — so this is the shape the component would really receive.
     */
    inFlight.settle({
      ok: true,
      data: visibleTally({
        mySelection: ["o-1"],
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 11 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 5 },
        ],
      }),
    });
  });
});

describe("two answers in flight at once", () => {
  /*
   * "ignores a late reply for the answer the voter moved away from" was here
   * and went with the move it described: a tap on a second answer no longer
   * moves a single-answer vote, it is refused. The test below keeps the part
   * that still happens — two answers of a PICK-ANY poll in flight at once,
   * where one fails and must not erase the other.
   */
  it("does not erase a confirmed vote when another answer fails", async () => {
    const user = userEvent.setup();
    const failing = deferred<unknown>();
    const confirming = deferred<unknown>();
    castVote
      .mockReturnValueOnce(failing.promise)
      .mockReturnValueOnce(confirming.promise);

    // Pick-any, so both answers can be held at once and each is its own toggle.
    render(<VoteCard initial={view(visibleTally(), true)} />);
    await user.click(screen.getByRole("checkbox", { name: /Noodle bar/ }));
    await user.click(screen.getByRole("checkbox", { name: /Taco truck/ }));

    confirming.settle({
      ok: true,
      data: visibleTally({
        mySelection: ["o-1", "o-2"],
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 11 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 6 },
        ],
      }),
    });
    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: /Taco truck/ }),
      ).toHaveProperty("checked", true),
    );

    // The first answer now fails. Rolling the whole tally back to the snapshot
    // taken before it would discard the confirmed second vote with it.
    failing.settle({ ok: false, error: "unknown-option" });

    await waitFor(() =>
      /*
       * `unknown-option` has its own words since B3 gave every `ServiceError`
       * one. What this test is about is the rollback below, not the copy — so
       * it asserts an alert appeared and names the error it was given.
       */
      expect(screen.getByRole("alert").textContent).toContain(
        "no longer on this poll",
      ),
    );
    expect(screen.getByRole("checkbox", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      false,
    );
    expect(screen.getByRole("checkbox", { name: /Taco truck/ })).toHaveProperty(
      "checked",
      true,
    );
  });

  it("keeps saying it is sending while a second vote is still in flight", async () => {
    const user = userEvent.setup();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    castVote
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    render(<VoteCard initial={view(visibleTally(), true)} />);
    await user.click(screen.getByRole("checkbox", { name: /Noodle bar/ }));
    await user.click(screen.getByRole("checkbox", { name: /Taco truck/ }));

    first.settle({
      ok: true,
      data: visibleTally({
        mySelection: ["o-1"],
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 11 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 5 },
        ],
      }),
    });

    /*
     * One pending id meant the first reply cleared the pending state for both,
     * so the region announced a recorded vote and `aria-busy` went false while
     * the second was still sending.
     */
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Sending your vote…"),
    );

    second.settle({
      ok: true,
      data: visibleTally({
        mySelection: ["o-1", "o-2"],
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 11 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 6 },
        ],
      }),
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Vote recorded."),
    );
  });
});
