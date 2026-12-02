/**
 * @vitest-environment jsdom
 */

/*
 * The gate, which is the whole reason this screen is client-rendered.
 *
 * What is under test is which SCREEN each answer produces — and in particular
 * that a browser holding no token is told so and shown no controls, rather than
 * shown controls that fail on click.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManageView } from "@/lib/schemas/poll";

const getManageView = vi.fn();
const setPollOpen = vi.fn();
const deletePoll = vi.fn();
vi.mock("@/lib/actions/poll", () => ({
  getManageView,
  setPollOpen,
  deletePoll,
}));

/* The QR renders an inline SVG; jsdom does not need to draw it to answer these. */
vi.mock("react-qr-code", () => ({ default: () => <svg /> }));

const { ManagePanel } = await import("@/components/manage-panel");
const { rememberCreatorToken, creatorTokenFor } = await import("@/lib/creator");

const TOKEN = "11111111-1111-4111-8111-111111111111";
const SLUG = "q7Hk2mPa";

const view = (over: Partial<ManageView> = {}): ManageView => ({
  poll: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: SLUG,
    question: "Where should we eat on Friday?",
    isOpen: true,
    allowMultiple: false,
    showResultsBeforeVote: false,
    closesAt: null,
    closedAt: null,
    createdAt: new Date("2026-11-12T08:30:00Z"),
  },
  options: [
    { id: "o-1", label: "Noodle bar", position: 1, voteCount: 15 },
    { id: "o-2", label: "Taco truck", position: 2, voteCount: 11 },
  ],
  respondentCount: 26,
  lastVoteAt: new Date("2026-11-12T09:41:00Z"),
  ...over,
});

beforeEach(() => {
  getManageView.mockReset();
  setPollOpen.mockReset();
  deletePoll.mockReset();
  window.localStorage.clear();
  window.history.replaceState({}, "", `/p/${SLUG}/manage`);
});
afterEach(cleanup);

describe("a browser that holds no token", () => {
  it("states the refusal and draws no controls at all", async () => {
    render(<ManagePanel slug={SLUG} />);

    expect(
      await screen.findByText("This poll is managed from another browser"),
    ).toBeDefined();

    /*
     * Not present, rather than present and disabled. The page knows before it
     * draws them, so a disabled Delete would be an invitation already refused.
     */
    expect(screen.queryByRole("button", { name: /Close voting/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete poll/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Copy the manage link/ }),
    ).toBeNull();

    // And it never asked, because there was nothing to ask with.
    expect(getManageView).not.toHaveBeenCalled();
  });
});

describe("a manage link opened on a second device", () => {
  it("uses the key from the link and keeps it for next time", async () => {
    getManageView.mockResolvedValue({ ok: true, data: view() });
    window.history.replaceState({}, "", `/p/${SLUG}/manage?key=${TOKEN}`);

    render(<ManagePanel slug={SLUG} />);

    await waitFor(() =>
      expect(getManageView).toHaveBeenCalledWith({
        slug: SLUG,
        creatorToken: TOKEN,
      }),
    );
    /*
     * Persisted, so this device stays able to manage the poll without the link.
     * "Use it and forget it" is just as easy to write by accident.
     */
    expect(creatorTokenFor(SLUG)).toBe(TOKEN);
  });
});

describe("the creator's own browser", () => {
  beforeEach(() => {
    rememberCreatorToken(SLUG, TOKEN);
  });

  it("shows the counts even though the poll hides them from voters", async () => {
    getManageView.mockResolvedValue({ ok: true, data: view() });
    render(<ManagePanel slug={SLUG} />);

    expect(await screen.findByText("26 votes")).toBeDefined();
    expect(screen.getByText(/15 votes/)).toBeDefined();
    // The setting is reported as what it is, not applied to this screen.
    expect(screen.getByText("Hidden")).toBeDefined();
  });

  it("puts delete behind a second deliberate act", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    deletePoll.mockResolvedValue({ ok: true, data: null });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Delete poll" }),
    );
    // The first press asks; it does not delete.
    expect(deletePoll).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Yes, delete the poll" }),
    );
    await waitFor(() =>
      expect(deletePoll).toHaveBeenCalledWith({
        slug: SLUG,
        creatorToken: TOKEN,
      }),
    );
    expect(await screen.findByText("Poll deleted")).toBeDefined();
  });

  it("lets the confirmation be backed out of", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Delete poll" }),
    );
    await user.click(screen.getByRole("button", { name: "Keep it" }));

    expect(deletePoll).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete poll" })).toBeDefined();
  });

  it("takes the server's row after closing, rather than guessing it", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    setPollOpen.mockResolvedValue({
      ok: true,
      data: {
        ...view().poll,
        isOpen: false,
        closedAt: new Date("2026-11-12T10:00:00Z"),
      },
    });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Close voting" }),
    );

    expect(await screen.findByText("Voting has closed")).toBeDefined();
    expect(screen.getByRole("button", { name: "Reopen voting" })).toBeDefined();
  });

  it("says so when an action cannot be sent", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    setPollOpen.mockRejectedValue(new Error("network"));
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Close voting" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "didn’t send",
    );
  });
});

describe("answers that are not a refusal", () => {
  beforeEach(() => {
    rememberCreatorToken(SLUG, TOKEN);
  });

  it("tells the creator a deleted poll is gone, not that they lack permission", async () => {
    getManageView.mockResolvedValue({ ok: false, error: "unknown-poll" });
    render(<ManagePanel slug={SLUG} />);

    expect(await screen.findByText("This poll is gone")).toBeDefined();
    expect(
      screen.queryByText("This poll is managed from another browser"),
    ).toBeNull();
  });

  it("separates a transport failure from a refusal", async () => {
    getManageView.mockRejectedValue(new Error("network"));
    render(<ManagePanel slug={SLUG} />);

    expect(
      await screen.findByText("That didn’t load. Try again."),
    ).toBeDefined();
    expect(
      screen.queryByText("This poll is managed from another browser"),
    ).toBeNull();
  });
});

describe("a manage link that is not the real one", () => {
  it("does not overwrite the token this browser already holds", async () => {
    rememberCreatorToken(SLUG, TOKEN);
    getManageView.mockResolvedValue({ ok: false, error: "forbidden" });
    const stranger = "99999999-9999-4999-8999-999999999999";
    window.history.replaceState({}, "", `/p/${SLUG}/manage?key=${stranger}`);

    render(<ManagePanel slug={SLUG} />);
    await screen.findByText("This poll is managed from another browser");

    /*
     * The griefing this closes: storing the link's key on arrival meant
     * anyone could send the creator a link to their OWN poll and cost them the
     * ability to manage it, with the refusal screen as the only symptom.
     */
    expect(creatorTokenFor(SLUG)).toBe(TOKEN);
  });

  it("falls back to stored storage when the link's key is empty", async () => {
    rememberCreatorToken(SLUG, TOKEN);
    getManageView.mockResolvedValue({ ok: true, data: view() });
    // A truncated manage link: `?key=` with nothing after it.
    window.history.replaceState({}, "", `/p/${SLUG}/manage?key=`);

    render(<ManagePanel slug={SLUG} />);

    await waitFor(() =>
      expect(getManageView).toHaveBeenCalledWith({
        slug: SLUG,
        creatorToken: TOKEN,
      }),
    );
  });
});

describe("what the creator is told when an action refuses", () => {
  beforeEach(() => {
    rememberCreatorToken(SLUG, TOKEN);
  });

  it("does not tell them to retry a refusal that cannot succeed", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    setPollOpen.mockResolvedValue({ ok: false, error: "forbidden" });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Close voting" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("no longer holds the key");
    expect(alert.textContent).not.toContain("Try again");
  });

  it("names a poll that is already gone", async () => {
    const user = userEvent.setup();
    getManageView.mockResolvedValue({ ok: true, data: view() });
    deletePoll.mockResolvedValue({ ok: false, error: "unknown-poll" });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Delete poll" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Yes, delete the poll" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "no longer exists",
    );
  });
});

describe("after the poll is deleted", () => {
  it("forgets the token, which can never manage anything again", async () => {
    const user = userEvent.setup();
    rememberCreatorToken(SLUG, TOKEN);
    getManageView.mockResolvedValue({ ok: true, data: view() });
    deletePoll.mockResolvedValue({ ok: true, data: null });
    render(<ManagePanel slug={SLUG} />);

    await user.click(
      await screen.findByRole("button", { name: "Delete poll" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Yes, delete the poll" }),
    );
    await screen.findByText("Poll deleted");

    // The slug will never resolve again, so the stored secret is dead weight.
    expect(creatorTokenFor(SLUG)).toBeNull();
  });
});

describe("the embed snippet", () => {
  it("escapes the ampersand, not just the quote", async () => {
    rememberCreatorToken(SLUG, TOKEN);
    getManageView.mockResolvedValue({
      ok: true,
      data: view({
        poll: { ...view().poll, question: 'Tea &amp; "biscuits"?' },
      }),
    });
    render(<ManagePanel slug={SLUG} />);

    const snippet = await screen.findByText(/<iframe/);
    /*
     * Escaping only the quote left `&amp;` to be re-interpreted when the
     * snippet was pasted into a page, so the title read something the creator
     * never wrote.
     */
    expect(snippet.textContent).toContain(
      "Tea &amp;amp; &quot;biscuits&quot;?",
    );
  });
});

describe("the copy buttons", () => {
  it("does not rename the focused control when something is copied", async () => {
    const user = userEvent.setup();
    rememberCreatorToken(SLUG, TOKEN);
    getManageView.mockResolvedValue({ ok: true, data: view() });
    render(<ManagePanel slug={SLUG} />);

    const button = await screen.findByRole("button", {
      name: "Copy the manage link",
    });
    await user.click(button);

    /*
     * The live region announcing "Manage link copied" lives OUTSIDE the
     * button. Nested inside, it joined the button's accessible name — so
     * pressing Copy renamed the focused control and renamed it back two
     * seconds later, which a screen reader reports as a different control.
     */
    expect(screen.getByRole("button", { name: "Copy the manage link" })).toBe(
      button,
    );
    expect(screen.getByText("Manage link copied")).toBeDefined();
  });
});
