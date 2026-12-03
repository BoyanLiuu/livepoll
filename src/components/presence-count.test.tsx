/**
 * @vitest-environment jsdom
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PresenceCount } from "@/components/presence-count";

afterEach(cleanup);

describe("the viewer count", () => {
  it("says nothing at all when it does not know yet", () => {
    /*
     * THE BUG. Zero cannot mean "nobody": presence arrives after the channel
     * subscribes, and once it has, this browser is always in the count. So zero
     * only ever means "the answer has not come back" — and rendering the
     * singular copy for it would show "Only you have this open" for a moment on
     * every single page load, including on a poll twenty people are watching.
     */
    const { container } = render(<PresenceCount viewers={0} />);
    expect(container.innerHTML).toBe("");
  });

  it("does not say '1 have this open'", () => {
    // The singular is a different sentence, not the same sentence with a 1 in
    // it. The prototype's copy, and it is better English and kinder to read.
    render(<PresenceCount viewers={1} />);
    expect(screen.getByText("Only you have this open")).toBeTruthy();
  });

  it("counts everyone else", () => {
    render(<PresenceCount viewers={12} />);
    expect(screen.getByText("12 have this open")).toBeTruthy();
  });
});
