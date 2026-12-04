/**
 * @vitest-environment jsdom
 */
/*
 * What the vote card does that no service test can reach: which semantics it
 * announces, what it shows before a first vote, and what happens when the
 * action rejects instead of returning.
 *
 * `castVote` is mocked — it is a Server Action, so calling the real one needs a
 * server, and what is under test is what this component does with each answer.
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

const view = (
  over: {
    poll?: Partial<PollView["poll"]>;
    tally?: Partial<Tally>;
  } = {},
): PollView => {
  const tally = {
    options: [
      { id: "o-1", label: "Noodle bar", position: 1, voteCount: 15 },
      { id: "o-2", label: "Taco truck", position: 2, voteCount: 11 },
    ],
    respondentCount: 26,
    mySelection: [],
    lastVoteAt: null,
    resultsVisible: false,
    ...over.tally,
    /*
     * Cast because a partial override cannot prove to the compiler that
     * `resultsVisible` still agrees with whether `options` carry counts. The
     * cast is confined to this factory on purpose: the production types are
     * what keep that pair honest, and a test that could not build a mismatched
     * tally could not check what the component does with one.
     */
  } as Tally;

  return {
    poll: {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "q7Hk2mPa",
      question: "Where should we eat on Friday?",
      isOpen: true,
      allowMultiple: false,
      showResultsBeforeVote: false,
      closesAt: null,
      closedAt: null,
      createdAt: new Date("2026-11-12T08:30:00Z"),
      ...over.poll,
    },
    tally,
  };
};

beforeEach(() => {
  castVote.mockReset();
});
afterEach(cleanup);

describe("the semantics follow the selection model", () => {
  it("announces a radiogroup labelled by the question for one answer each", () => {
    render(<VoteCard initial={view()} />);
    const group = screen.getByRole("radiogroup", {
      name: "Where should we eat on Friday?",
    });
    expect(group).toBeDefined();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("uses checkboxes and claims no radiogroup when several answers are allowed", () => {
    render(<VoteCard initial={view({ poll: { allowMultiple: true } })} />);
    /*
     * A radiogroup announced for a poll that accepts several answers tells a
     * screen reader user the opposite of what the poll does.
     */
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  });
});

describe("what a first-time voter is shown", () => {
  it("withholds the counts until this viewer has voted", () => {
    render(<VoteCard initial={view()} />);
    // Hidden by default, so the running total cannot anchor a first vote.
    expect(screen.queryByText(/15 votes/)).toBeNull();
    expect(
      screen.getByText("Pick one. The results show once you’ve voted."),
    ).toBeDefined();
  });

  it("shows them when the creator allowed it", () => {
    render(<VoteCard initial={view({ tally: { resultsVisible: true } })} />);
    expect(screen.getAllByText(/15 votes/).length).toBeGreaterThan(0);
  });
});

describe("when the action does not return", () => {
  it("says so rather than leaving the control pending", async () => {
    const user = userEvent.setup();
    // A transport failure: offline, a 500, a deploy mid-flight.
    castVote.mockRejectedValue(new Error("network"));

    render(<VoteCard initial={view()} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("didn’t send");
    });
    // And the inputs are usable again, not stuck disabled.
    expect(
      screen.getByRole("radio", { name: /Noodle bar/ }),
    ).not.toHaveProperty("disabled", true);
    /*
     * ROLLED BACK. The selection was shown before the server was asked, so a
     * failure has to take it away again — otherwise the screen keeps claiming a
     * vote that was never recorded.
     */
    expect(screen.getByRole("radio", { name: /Noodle bar/ })).toHaveProperty(
      "checked",
      false,
    );
  });

  it("names a closed poll rather than blaming the network", async () => {
    const user = userEvent.setup();
    castVote.mockResolvedValue({ ok: false, error: "poll-closed" });

    render(<VoteCard initial={view()} />);
    await user.click(screen.getByRole("radio", { name: /Taco truck/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Voting has closed",
      );
    });
  });
});

describe("a recorded vote", () => {
  it("takes the server's tally rather than guessing one", async () => {
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: {
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 16 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 11 },
        ],
        respondentCount: 27,
        mySelection: ["o-1"],
        lastVoteAt: new Date(),
        resultsVisible: true,
      },
    });

    render(<VoteCard initial={view()} />);
    await user.click(screen.getByRole("radio", { name: /Noodle bar/ }));

    // 27, the server's number — not the 26 this render started with.
    await waitFor(() => {
      expect(screen.getByText("27 people")).toBeDefined();
    });
    expect(castVote).toHaveBeenCalledWith({
      pollId: "11111111-1111-4111-8111-111111111111",
      optionId: "o-1",
    });
  });
});

describe("a closed poll", () => {
  it("renders results with nothing to interact with", () => {
    render(
      <VoteCard
        initial={view({
          poll: { isOpen: false },
          tally: { resultsVisible: true },
        })}
      />,
    );
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.getByText("Voting has closed. These are the final numbers."),
    ).toBeDefined();
  });
});

describe("one list, not two", () => {
  it("prints each answer and each count once", () => {
    render(<VoteCard initial={view({ tally: { resultsVisible: true } })} />);

    /*
     * A ballot list plus a separate results list rendered every answer and
     * every count twice. The approved comp has one list whose rows carry their
     * own numbers.
     */
    expect(screen.getAllByText(/15 votes/)).toHaveLength(1);
    expect(screen.getAllByText("Noodle bar")).toHaveLength(1);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("keeps the rows out of the radiogroup's owned elements", () => {
    render(<VoteCard initial={view()} />);
    /*
     * A radiogroup's owned elements must be radios. An `li` in between exposes
     * `listitem`, an invalid parent/child pairing that can cost the group its
     * semantics — so these rows are `role="none"`.
     */
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("keeps real list semantics for a checkbox poll, which is a real list", () => {
    render(<VoteCard initial={view({ poll: { allowMultiple: true } })} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("focus survives a vote", () => {
  it("does not disable the input the voter just activated", async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => {};
    castVote.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    render(<VoteCard initial={view()} />);
    const radio = screen.getByRole("radio", { name: /Noodle bar/ });
    radio.focus();
    await user.click(radio);

    /*
     * Mid-flight. `disabled` here would move focus to <body> and nothing puts
     * it back — in a radiogroup that costs a keyboard voter their place, and
     * arrow keys then do nothing at all.
     */
    expect(screen.getByRole("status").textContent).toBe("Sending your vote…");
    expect(radio).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(radio);

    release({
      ok: true,
      data: {
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 16 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 11 },
        ],
        respondentCount: 27,
        mySelection: ["o-1"],
        lastVoteAt: null,
        resultsVisible: true,
      },
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Vote recorded."),
    );
    expect(document.activeElement).toBe(radio);
  });
});

describe("the status line and the alert do not contradict each other", () => {
  it("stops saying the vote was recorded while a failure is showing", async () => {
    const user = userEvent.setup();
    castVote.mockResolvedValue({
      ok: true,
      data: {
        options: [
          { id: "o-1", label: "Noodle bar", position: 1, voteCount: 16 },
          { id: "o-2", label: "Taco truck", position: 2, voteCount: 11 },
        ],
        respondentCount: 27,
        mySelection: ["o-1"],
        lastVoteAt: null,
        resultsVisible: true,
      },
    });

    /*
     * PICK-ANY, and that is a change of 4 December 2026 rather than a detail.
     * This used to vote twice on a single-answer poll, which moved the vote —
     * and a cast vote can no longer be moved, so the second click is now
     * refused and never reaches the action. On a pick-any poll adding a second
     * answer is still allowed, so the situation the assertion is about — one
     * vote recorded, the next one failing — is reachable again.
     */
    render(<VoteCard initial={view({ poll: { allowMultiple: true } })} />);
    await user.click(screen.getByRole("checkbox", { name: /Noodle bar/ }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Vote recorded."),
    );

    // Now a second vote fails. The first one is still recorded, but saying so
    // beside "that vote didn't send" is two answers to one question.
    castVote.mockRejectedValue(new Error("network"));
    await user.click(screen.getByRole("checkbox", { name: /Taco truck/ }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("didn’t send"),
    );
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("a closed poll that nobody voted on", () => {
  it("says so rather than drawing a row of 0% bars", () => {
    render(
      <VoteCard
        initial={view({
          poll: { isOpen: false },
          tally: {
            resultsVisible: true,
            respondentCount: 0,
            options: [
              { id: "o-1", label: "Noodle bar", position: 1, voteCount: 0 },
              { id: "o-2", label: "Taco truck", position: 2, voteCount: 0 },
            ],
          },
        })}
      />,
    );

    expect(
      screen.getByText("Voting closed before anyone answered."),
    ).toBeDefined();
    // §10: no respondents means no percentages, not percentages of nothing.
    expect(screen.queryByText(/0%/)).toBeNull();
    expect(screen.queryByText(/0 votes/)).toBeNull();
  });
});

describe("what a closed poll says about itself", () => {
  it("states that it closed even when nobody answered", () => {
    render(
      <VoteCard
        initial={view({
          poll: {
            isOpen: false,
            closedAt: new Date("2026-11-10T17:00:00Z"),
          },
          tally: { resultsVisible: true, respondentCount: 0 },
        })}
      />,
    );

    /*
     * The detail block was gated on there being votes, so the one line that
     * says what happened to the poll was missing from exactly the case that
     * needs it most: a poll that closed with nothing in it.
     */
    expect(screen.getByText("Voting")).toBeDefined();
    expect(screen.getByText("Closed 10 Nov 2026, 17:00 UTC")).toBeDefined();
  });
});

describe("the no-votes line", () => {
  it("does not call a voter a liar about their own tap", () => {
    /*
     * A results-hidden poll leaves every number alone on an optimistic tap, on
     * purpose — so `respondentCount` is still 0 while the voter is looking at
     * their own selected answer.
     */
    render(
      <VoteCard
        initial={view({
          tally: {
            resultsVisible: false,
            respondentCount: 0,
            mySelection: ["o-1"],
            options: [
              { id: "o-1", label: "Noodle bar", position: 1 },
              { id: "o-2", label: "Taco truck", position: 2 },
            ],
          },
        })}
      />,
    );

    expect(screen.queryByText(/No votes yet/)).toBeNull();
  });

  it("still shows it to someone who has not voted", () => {
    render(<VoteCard initial={view({ tally: { respondentCount: 0 } })} />);
    expect(screen.getByText(/No votes yet/)).toBeDefined();
  });
});
