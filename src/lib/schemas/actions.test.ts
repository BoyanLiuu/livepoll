/*
 * The action argument schemas. These are the boundary: a Server Action's
 * arguments arrive with their TypeScript types erased and a same-origin caller
 * composes the payload freely, so what these reject is the whole protection.
 */

import { describe, expect, it } from "vitest";
import {
  castVoteArgsSchema,
  deletePollArgsSchema,
  getTallyArgsSchema,
  setPollOpenArgsSchema,
} from "@/lib/schemas/poll";

const UUID = "11111111-1111-4111-8111-111111111111";
const SLUG = "q7Hk2mPa";

describe("action argument schemas", () => {
  it("accepts what the app actually sends", () => {
    expect(
      castVoteArgsSchema.safeParse({ pollId: UUID, optionId: UUID }).success,
    ).toBe(true);
    expect(
      setPollOpenArgsSchema.safeParse({
        slug: SLUG,
        creatorToken: UUID,
        isOpen: false,
      }).success,
    ).toBe(true);
    expect(
      deletePollArgsSchema.safeParse({ slug: SLUG, creatorToken: UUID })
        .success,
    ).toBe(true);
    expect(getTallyArgsSchema.safeParse({ pollId: UUID }).success).toBe(true);
  });

  it("rejects an id that is not a uuid, which Postgres answers with 22P02", () => {
    for (const bad of ["not-a-uuid", "", "p1", UUID.slice(0, -1)]) {
      expect(
        castVoteArgsSchema.safeParse({ pollId: bad, optionId: UUID }).success,
      ).toBe(false);
      expect(
        castVoteArgsSchema.safeParse({ pollId: UUID, optionId: bad }).success,
      ).toBe(false);
    }
  });

  it("rejects a non-string id, which Prisma answers with a thrown validation error", () => {
    for (const bad of [{}, [], 42, null, undefined, true]) {
      expect(
        castVoteArgsSchema.safeParse({ pollId: bad, optionId: UUID }).success,
      ).toBe(false);
    }
  });

  it("rejects a truthy non-boolean isOpen, which would write a string into a boolean field", () => {
    for (const bad of ["yes", "false", 1, 0, {}]) {
      expect(
        setPollOpenArgsSchema.safeParse({
          slug: SLUG,
          creatorToken: UUID,
          isOpen: bad,
        }).success,
      ).toBe(false);
    }
  });

  it("rejects a slug that is not eight base62 characters", () => {
    for (const bad of [
      "short",
      "waytoolongaslug",
      "has-dash",
      "q7Hk2mP!",
      "",
    ]) {
      expect(
        deletePollArgsSchema.safeParse({ slug: bad, creatorToken: UUID })
          .success,
      ).toBe(false);
    }
  });

  it("rejects a creator token that is not a uuid", () => {
    // A truncated manage link is the reachable one. The action turns this into
    // `forbidden` rather than `invalid` — see `actions/poll.test.ts`.
    for (const bad of [UUID.slice(0, -1), `${UUID}1`, "not-a-token", ""]) {
      expect(
        deletePollArgsSchema.safeParse({ slug: SLUG, creatorToken: bad })
          .success,
      ).toBe(false);
    }
  });
});
