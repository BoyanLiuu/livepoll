/**
 * @vitest-environment jsdom
 */

/*
 * The form's three failure paths, which are the ones no schema test can reach:
 * a Server Action that REJECTS rather than returning, a field error with no
 * field to land on, and an error left standing on a row that is now fine.
 *
 * `createPoll` is mocked. The real one is a Server Action, so calling it from a
 * test would need a running server — and what is under test here is what this
 * component does with each answer, not what the server decides.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createPoll = vi.fn();
const push = vi.fn();

vi.mock("@/lib/actions/poll", () => ({ createPoll }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/creator", () => ({ rememberCreatorToken: vi.fn() }));

const { PollForm } = await import("@/components/poll-form");

/** A filled-in form, so submit gets past client validation every time. */
const fillIn = async (
  user: ReturnType<typeof userEvent.setup>,
  answers: string[] = ["Noodles", "Tacos"],
) => {
  await user.type(screen.getByLabelText("Your question"), "Where to eat?");
  for (const [index, answer] of answers.entries()) {
    await user.type(screen.getByLabelText(`Answer ${index + 1}`), answer);
  }
};

const submit = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Make the poll" }));

beforeEach(() => {
  createPoll.mockReset();
  push.mockReset();
});

afterEach(cleanup);

describe("when the action does not come back", () => {
  it("says so instead of failing silently", async () => {
    const user = userEvent.setup();
    // What a Server Action does offline, or on a 500: it REJECTS.
    createPoll.mockRejectedValue(new Error("Failed to fetch"));
    render(<PollForm />);

    await fillIn(user);
    await submit(user);

    expect(
      await screen.findByText("That didn’t send. Try again."),
    ).toBeTruthy();
    // And the button is usable again, so a retry is possible.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Make the poll" }),
      ).not.toHaveProperty("disabled", true),
    );
  });
});

describe("a server error with no field to land on", () => {
  it("shows a message keyed `_`, which has no input of its own", async () => {
    const user = userEvent.setup();
    createPoll.mockResolvedValue({
      ok: false,
      error: "invalid",
      fieldErrors: { _: ["Something was wrong with that."] },
    });
    render(<PollForm />);

    await fillIn(user);
    await submit(user);

    expect(
      await screen.findByText("Something was wrong with that."),
    ).toBeTruthy();
  });

  it("shows an array-level `options` message, which no row renders", async () => {
    const user = userEvent.setup();
    createPoll.mockResolvedValue({
      ok: false,
      error: "invalid",
      fieldErrors: { options: ["A poll needs at least two answers."] },
    });
    render(<PollForm />);

    await fillIn(user);
    await submit(user);

    expect(
      await screen.findByText("A poll needs at least two answers."),
    ).toBeTruthy();
  });

  it("still puts a real field's error on that field", async () => {
    const user = userEvent.setup();
    createPoll.mockResolvedValue({
      ok: false,
      error: "invalid",
      fieldErrors: { question: ["Ask it differently."] },
    });
    render(<PollForm />);

    await fillIn(user);
    await submit(user);

    await waitFor(() =>
      expect(screen.getByLabelText("Your question")).toHaveProperty(
        "ariaInvalid",
        "true",
      ),
    );
    expect(screen.getByText("Ask it differently.")).toBeTruthy();
  });
});

describe("a duplicate answer, once the earlier row is fixed", () => {
  it("stops marking the later row, which never got the news otherwise", async () => {
    const user = userEvent.setup();
    render(<PollForm />);

    const first = screen.getByLabelText("Answer 1");
    const second = screen.getByLabelText("Answer 2");

    await user.type(first, "Tacos");
    await user.type(second, "tacos");
    await user.tab(); // blur row 2: the duplicate lands on it, not on row 1

    expect(
      await screen.findByText("“tacos” is already an answer."),
    ).toBeTruthy();
    expect(second).toHaveProperty("ariaInvalid", "true");

    /*
     * Fix the EARLIER row. react-hook-form writes back only the blurred
     * field's error, so without the re-check row 2 stays red for a duplicate
     * of a string that no longer exists.
     */
    await user.clear(first);
    await user.type(first, "Noodles");
    await user.tab();

    await waitFor(() =>
      expect(screen.queryByText("“tacos” is already an answer.")).toBeNull(),
    );
    expect(second).toHaveProperty("ariaInvalid", "false");
  });

  it("leaves a row's own error alone when it is still wrong", async () => {
    const user = userEvent.setup();
    render(<PollForm />);

    const first = screen.getByLabelText("Answer 1");
    const second = screen.getByLabelText("Answer 2");

    // Row 2 is empty and stays empty; row 1 gets typed into and blurred.
    await user.click(second);
    await user.tab();
    expect(await screen.findByText("Fill this in, or remove it.")).toBeTruthy();

    await user.type(first, "Noodles");
    await user.tab();

    // The re-check re-validates; it does not clear a fault that is still there.
    expect(screen.getByText("Fill this in, or remove it.")).toBeTruthy();
  });
});
