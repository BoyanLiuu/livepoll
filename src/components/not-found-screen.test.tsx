/**
 * @vitest-environment jsdom
 */

/*
 * The 404 screen is shared by three boundaries, and one of them is inside
 * someone else's page. That is the whole reason this file exists: what works on
 * our own site is not automatically what works in a frame.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NotFoundScreen } from "@/components/not-found-screen";

afterEach(cleanup);

describe("the not-found screen", () => {
  it("breaks out of the frame, because `/` refuses to be framed", () => {
    render(<NotFoundScreen />);

    /*
     * The failure this pins: `/` is served with `frame-ancestors 'none'`, so an
     * embedded reader clicking this link got a browser CSP refusal inside the
     * frame instead of the landing page. `_top` is this window when nothing is
     * framing us, so one link serves both cases.
     */
    const link = screen.getByRole("link", { name: "Make a poll" });
    expect(link.getAttribute("target")).toBe("_top");
  });

  it("says what happened and offers the one thing left to do", () => {
    render(<NotFoundScreen />);
    /*
     * The name with a space in it. A `<br>` contributes no whitespace to a
     * computed accessible name, so without the explicit `{" "}` this heading
     * announced as "There’s no pollat this link".
     */
    expect(
      screen.getByRole("heading", { name: "There’s no poll at this link" }),
    ).toBeDefined();
    expect(screen.getByText(/Poll links care about capitals/)).toBeDefined();
  });
});
