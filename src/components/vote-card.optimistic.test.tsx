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

describe("a superseded response is ignored", () => {
  it("settles on the last tap when an older reply lands after a newer one", async () => {
    const user = userEvent.setup();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    castVote
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    // Pick-any, so both taps hit the SAME option: select, then deselect.
    render(<VoteCard initial={view(visibleTally(), true)} />);
    const box = () => screen.getByRole("checkbox", { name: /Noodle bar/ });

    await user.click(box());
    expect(box()).toHaveProperty("checked", true);
    await user.click(box());
    expect(box()).toHaveProperty("checked", false);

    /*
     * The newer reply lands FIRST, then the older one. Applied in arrival
     * order, the stale "you selected it" would reinstate a selection the voter
     * had already taken back.
     */
    second.settle({
      ok: true,
      data: visibleTally({ mySelection: [], respondentCount: 15 }),
    });
    await waitFor(() => expect(box()).toHaveProperty("checked", false));

    first.settle({
      ok: true,
      data: visibleTally({ mySelection: ["o-1"], respondentCount: 16 }),
    });

    // Still deselected: the superseded reply was dropped, not applied.
    await waitFor(() => expect(box()).toHaveProperty("checked", false));
    expect(screen.queryByText("16 people")).toBeNull();
  });

  it("does not roll back on a stale failure either", async () => {
    const user = userEvent.setup();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    castVote
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    render(<VoteCard initial={view(visibleTally(), true)} />);
    const box = () => screen.getByRole("checkbox", { name: /Noodle bar/ });

    await user.click(box());
    await user.click(box());

    second.settle({ ok: true, data: visibleTally({ mySelection: [] }) });
    await waitFor(() => expect(box()).toHaveProperty("checked", false));

    // The stale request fails. Rolling back here would restore a dead state.
    first.fail(new Error("offline"));
    await waitFor(() => expect(box()).toHaveProperty("checked", false));
    expect(screen.queryByRole("alert")).toBeNull();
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
  it("ignores a late reply for the answer the voter moved away from", async () => {
    const user = userEvent.setup();
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    castVote
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    // One answer each, so a tap on the second MOVES the vote off the first.
    render(<VoteCard initial={view(visibleTally())} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));
    await user.click(screen.getByRole("radio", { name: /Taco truck/ }));

    // The second reply lands first and is authoritative.
    second.settle({
      ok: true,
      data: visibleTally({
        mySelection: ["o-2"],
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 10 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 6 },
        ],
      }),
    });
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: /Taco truck/ })).toHaveProperty(
        "checked",
        true,
      ),
    );

    /*
     * Now the abandoned first request answers. Keyed per option it was still
     * "current" for its own key, so it was applied — flipping the selection
     * back to an answer the voter had already left, with no error and nothing
     * to explain it.
     */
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

    await waitFor(() =>
      expect(screen.getByRole("radio", { name: /Taco truck/ })).toHaveProperty(
        "checked",
        true,
      ),
    );
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      false,
    );
  });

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
