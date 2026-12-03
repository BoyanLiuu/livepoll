/**
 * @vitest-environment jsdom
 */

/*
 * The connection pill. Mostly copy, which is the part worth pinning: the words
 * answer "are my votes being lost?", and getting that answer wrong is worse
 * than showing nothing.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ConnectionPill, type PillState } from "@/components/connection-pill";

afterEach(cleanup);

describe("what each state says", () => {
  it("names the state in words, not only in colour", () => {
    // A coloured dot alone is unreadable to a screen reader and to anyone who
    // does not already know the convention. Every icon here is aria-hidden, so
    // the word is the only accessible name the state has.
    const cases: [PillState, string][] = [
      ["connecting", "Connecting"],
      ["live", "Live"],
      ["reconnecting", "Reconnecting"],
      ["offline", "Offline"],
      ["closed", "Closed"],
    ];

    for (const [state, word] of cases) {
      const { unmount } = render(<ConnectionPill state={state} />);
      expect(screen.getByText(word)).toBeTruthy();
      unmount();
    }
  });

  it("tells a reconnecting voter their votes still go through", () => {
    /*
     * THE COPY THAT MATTERS MOST, and it is true for a reason worth knowing: a
     * vote is a Server Action over HTTP and has nothing to do with the
     * WebSocket, so only the live updates pause. Without this line a voter
     * watching "Reconnecting" reasonably concludes their vote was lost and
     * taps again — which the service is idempotent about, but the anxiety is
     * real and avoidable.
     */
    render(<ConnectionPill state="reconnecting" />);
    expect(screen.getByText(/Votes still go through/)).toBeTruthy();
  });

  it("tells an offline voter the numbers are stale, not wrong", () => {
    render(<ConnectionPill state="offline" />);
    expect(screen.getByText(/from the last update/)).toBeTruthy();
  });

  it("says nothing extra when there is nothing to explain", () => {
    // `Live` and `Closed` carry no note. An explanatory paragraph under a
    // healthy connection is a permanent apology for nothing.
    for (const state of ["live", "closed"] as const) {
      const { container, unmount } = render(<ConnectionPill state={state} />);
      expect(container.querySelectorAll("p")).toHaveLength(0);
      unmount();
    }
  });
});

describe("what it deliberately is not", () => {
  it("is not a live region", () => {
    /*
     * §10: the live region announces vote state, not the passing numbers. A
     * connection flapping on bad wifi would otherwise interrupt a screen
     * reader continuously — and it is exactly bad wifi that makes this pill
     * change. Readable on demand is the right mode for a status that may move
     * every few seconds.
     */
    const { container } = render(<ConnectionPill state="reconnecting" />);
    expect(container.querySelector("[aria-live]")).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("hides its icon from assistive technology", () => {
    // The icon duplicates the word beside it. Announced, it would read the
    // state twice.
    const { container } = render(<ConnectionPill state="live" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
  });
});
