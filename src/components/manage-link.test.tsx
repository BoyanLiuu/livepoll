/**
 * @vitest-environment jsdom
 */

/*
 * Who is offered the way into the manage screen. Without this link the whole
 * manage view was reachable only by typing a URL nothing advertised, which is
 * the milestone gate — every screen in the design reachable — failing quietly.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const { ManageLink } = await import("@/components/manage-link");
const { rememberCreatorToken } = await import("@/lib/creator");

const SLUG = "q7Hk2mPa";
const TOKEN = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(cleanup);

describe("the manage link on a poll page", () => {
  it("offers the creator a way back into their own poll", () => {
    rememberCreatorToken(SLUG, TOKEN);
    render(<ManageLink slug={SLUG} />);

    const link = screen.getByRole("link", { name: "Manage it" });
    expect(link).toHaveProperty(
      "href",
      expect.stringContaining(`/p/${SLUG}/manage`),
    );
  });

  it("shows a voter nothing at all", () => {
    render(<ManageLink slug={SLUG} />);
    /*
     * Not a disabled control and not a teaser: a voter holding only the link
     * has nothing to manage, so the page says nothing about managing.
     */
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/Manage/)).toBeNull();
  });

  it("does not offer it for a different poll's token", () => {
    rememberCreatorToken("Lm3vR8tc", TOKEN);
    render(<ManageLink slug={SLUG} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the token out of the link", () => {
    rememberCreatorToken(SLUG, TOKEN);
    render(<ManageLink slug={SLUG} />);

    /*
     * This browser already holds the token, so the URL does not need to carry
     * it — and a link in the page would put it in the markup of a page every
     * voter loads if this component were ever rendered unconditionally.
     */
    const link = screen.getByRole("link", { name: "Manage it" });
    expect(link.getAttribute("href")).not.toContain(TOKEN);
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });
});
