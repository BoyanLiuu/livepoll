/*
 * What the creator paths do when the row vanishes between authorizing and
 * writing — two manage tabs, one deleting while the other closes.
 *
 * PRISMA IS MOCKED, deliberately. The first version of this lived in the
 * Postgres suite and tried to interleave a real delete with a real call; it
 * passed whether or not the fix was there, which makes it a test of nothing.
 * The behaviour under test is a mapping — P2025 becomes `unknown-poll` instead
 * of a rejection — and a mapping is deterministic only when the error is
 * supplied rather than raced for.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

/** Prisma's "an operation failed because it depends on one or more records that were required but not found". */
const missingRow = Object.assign(new Error("record not found"), {
  code: "P2025",
});

const poll = {
  findUnique: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
};
vi.mock("@/lib/db/client", () => ({ prisma: { poll } }));

const { deletePoll, setPollOpen } = await import("@/lib/services/poll");

const SLUG = "q7Hk2mPa";
const TOKEN = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  poll.findUnique.mockReset();
  poll.update.mockReset();
  poll.delete.mockReset();
  // The authorize read succeeds: at that moment the poll was still there.
  poll.findUnique.mockResolvedValue({
    id: "some-id",
    creatorToken: TOKEN,
    closesAt: null,
  });
});

describe("a poll deleted between the check and the write", () => {
  it("reports unknown-poll from deletePoll rather than rejecting", async () => {
    poll.delete.mockRejectedValue(missingRow);

    /*
     * The failure this closes: the action rejected, so the manage screen said
     * "That didn't send. Try again." about the one operation with no undo —
     * which had in fact already happened.
     */
    expect(await deletePoll({ slug: SLUG, creatorToken: TOKEN })).toEqual({
      ok: false,
      error: "unknown-poll",
    });
  });

  it("reports unknown-poll from setPollOpen rather than rejecting", async () => {
    poll.update.mockRejectedValue(missingRow);

    expect(
      await setPollOpen({ slug: SLUG, creatorToken: TOKEN, isOpen: false }),
    ).toEqual({ ok: false, error: "unknown-poll" });
  });

  it("still lets any other database error through", async () => {
    /*
     * A connection failure is not a missing row. Swallowing everything here
     * would turn an outage into "this poll no longer exists", which is a lie
     * the creator cannot recover from.
     */
    poll.delete.mockRejectedValue(
      Object.assign(new Error("connection refused"), { code: "P1001" }),
    );
    await expect(
      deletePoll({ slug: SLUG, creatorToken: TOKEN }),
    ).rejects.toThrow(/connection refused/);
  });
});
