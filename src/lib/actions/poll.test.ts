/*
 * The action layer: validation, the cookie, and which refusal a parse failure
 * becomes. Not the service — that has its own suite against Postgres.
 *
 * THE SERVICE IS MOCKED, and that is a change at B3. These tests used to run
 * against the in-memory store, so they exercised both layers for free. With the
 * service on Prisma that would make every one of them need the shared database
 * to assert something which has nothing to do with it: whether `isOpen: "yes"`
 * is rejected, or which cookie attributes an embedded vote gets. The tally
 * assertions that genuinely belong to the service moved to
 * `services/poll.test.ts`.
 *
 * `next/headers` is mocked because `cookies()` and `headers()` need a request.
 * The jar is a real map with Next's accessor shape, not a stub returning fixed
 * values — the bug these cover lives in how an EMPTY value reads back, so a jar
 * that cannot hold one would not be a jar of anything.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
/** The attributes the last `set` was given, which is what the embed changes. */
const setWith = new Map<string, Record<string, unknown>>();
/** Request headers, so the referer and the address can be varied per test. */
const requestHeaders = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      jar.set(name, value);
      setWith.set(name, options ?? {});
    },
  }),
  headers: async () => ({
    get: (name: string) => requestHeaders.get(name.toLowerCase()) ?? null,
  }),
}));

const service = {
  createPoll: vi.fn(),
  getPollView: vi.fn(),
  getTally: vi.fn(),
  castVote: vi.fn(),
  getManageView: vi.fn(),
  setPollOpen: vi.fn(),
  deletePoll: vi.fn(),
};
vi.mock("@/lib/services/poll", () => service);

const { castVote, deletePoll, setPollOpen } =
  await import("@/lib/actions/poll");

const POLL = "11111111-1111-4111-8111-111111111111";
const OPTION = "22222222-2222-4222-8222-222222222222";
const TOKEN = "33333333-3333-4333-8333-333333333333";
const SLUG = "q7Hk2mPa";

beforeEach(() => {
  jar.clear();
  setWith.clear();
  requestHeaders.clear();
  for (const fn of Object.values(service)) fn.mockReset();
  service.castVote.mockResolvedValue({ ok: true, data: null });
  service.setPollOpen.mockResolvedValue({ ok: true, data: null });
  service.deletePoll.mockResolvedValue({ ok: true, data: null });
  process.env.LIVEPOLL_IP_PEPPER = "pepper-for-tests";
});

describe("the voter cookie", () => {
  it("mints a token on a first vote and hands that one to the service", async () => {
    await castVote({ pollId: POLL, optionId: OPTION });

    expect(jar.get("voter_token")).toMatch(/^[0-9a-f-]{36}$/);
    expect(service.castVote).toHaveBeenCalledWith(
      expect.objectContaining({ voterToken: jar.get("voter_token") }),
    );
  });

  it("does not let an empty cookie become an identity other browsers share", async () => {
    /*
     * `Cookie: voter_token=`. `jar.get()` answers `{ value: "" }`, so a
     * presence check on the key alone would hand `""` back as this request's
     * identity — and every cookie-less browser would then share it, seeing a
     * stranger's selection.
     */
    jar.set("voter_token", "");
    await castVote({ pollId: POLL, optionId: OPTION });

    expect(jar.get("voter_token")).not.toBe("");
    expect(service.castVote).toHaveBeenCalledWith(
      expect.objectContaining({
        voterToken: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    );
  });

  it("reuses a token it already holds", async () => {
    jar.set("voter_token", "existing-token");
    await castVote({ pollId: POLL, optionId: OPTION });
    expect(service.castVote).toHaveBeenCalledWith(
      expect.objectContaining({ voterToken: "existing-token" }),
    );
  });
});

describe("a creator token that cannot be a token", () => {
  it("refuses rather than reporting bad input, so the manage view has a screen for it", async () => {
    const truncated = TOKEN.slice(0, -1);

    expect(
      await setPollOpen({ slug: SLUG, creatorToken: truncated, isOpen: false }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await deletePoll({ slug: SLUG, creatorToken: truncated })).toEqual({
      ok: false,
      error: "forbidden",
    });

    // And it never reached the service: a malformed token is refused here.
    expect(service.setPollOpen).not.toHaveBeenCalled();
    expect(service.deletePoll).not.toHaveBeenCalled();
  });

  it("still reports invalid when something other than the token is wrong", async () => {
    const result = await setPollOpen({
      slug: SLUG,
      creatorToken: TOKEN,
      // @ts-expect-error the types are erased over the wire; that is the point.
      isOpen: "yes",
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("invalid");
  });

  it("passes a well-formed token through for the service to compare", async () => {
    await setPollOpen({ slug: SLUG, creatorToken: TOKEN, isOpen: false });
    expect(service.setPollOpen).toHaveBeenCalledWith({
      slug: SLUG,
      creatorToken: TOKEN,
      isOpen: false,
    });
  });
});

describe("the cookie an embedded reader gets", () => {
  const voteOnce = async () => {
    await castVote({ pollId: POLL, optionId: OPTION });
    return setWith.get("voter_token");
  };

  it("is SameSite=None and Partitioned when the vote came from the embed", async () => {
    requestHeaders.set("referer", "https://livepoll.example/embed/q7Hk2mPa");

    expect(await voteOnce()).toMatchObject({
      sameSite: "none",
      partitioned: true,
      secure: true,
      httpOnly: true,
    });
  });

  it("does it even though Sec-Fetch-Site says same-origin", async () => {
    /*
     * THE BUG THIS PINS. `Sec-Fetch-Site` compares the INITIATOR'S origin with
     * the target's, not the ancestor chain — and the embed document is served
     * from our own origin, so a vote from inside a frame on someone's blog is
     * `same-origin`, exactly like a vote from our own page.
     */
    requestHeaders.set("sec-fetch-site", "same-origin");
    requestHeaders.set("referer", "https://livepoll.example/embed/q7Hk2mPa");

    expect(await voteOnce()).toMatchObject({
      sameSite: "none",
      partitioned: true,
    });
  });

  it("is SameSite=Lax for a vote from our own poll page", async () => {
    requestHeaders.set("referer", "https://livepoll.example/p/q7Hk2mPa");

    const options = await voteOnce();
    expect(options).toMatchObject({ sameSite: "lax", httpOnly: true });
    // Not widened globally: `Lax` is the stronger default wherever it works.
    expect(options).not.toHaveProperty("partitioned");
  });

  it("falls back to Lax with no referer, or an unparseable one", async () => {
    expect(await voteOnce()).toMatchObject({ sameSite: "lax" });

    jar.clear();
    setWith.clear();
    requestHeaders.set("referer", "not-a-url");
    expect(await voteOnce()).toMatchObject({ sameSite: "lax" });
  });
});

describe("the hash the limiter is keyed on", () => {
  it("reaches the service as a parameter, hashed", async () => {
    /*
     * A PARAMETER rather than something the service reads from the request, so
     * B7's concurrency tests can hand each simulated voter its own — 50 votes
     * sharing one is precisely what the limiter rejects, and the alternative is
     * a test-only bypass.
     */
    requestHeaders.set("x-real-ip", "203.0.113.7");
    await castVote({ pollId: POLL, optionId: OPTION });

    const call = service.castVote.mock.calls[0]?.[0] as { ipHash: string };
    expect(call.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(call.ipHash).not.toContain("203.0.113.7");
  });
});
