/*
 * The action layer, which is where a request's identity is derived. These are
 * the two things the service cannot be asked about: which cookie counts as a
 * voter, and which parse failure counts as a refusal rather than bad input.
 *
 * `next/headers` is mocked because `cookies()` needs a request. The jar is a
 * real map with Next's accessor shape, not a stub returning fixed values — the
 * bug these cover lives in how an EMPTY value reads back, so a jar that cannot
 * hold one would not be a jar of anything.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
/** The attributes the last `set` was given, which is what the embed changes. */
const setWith = new Map<string, Record<string, unknown>>();
/** Request headers, so `Sec-Fetch-Site` can be varied per test. */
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

const { castVote, deletePoll, getTally, setPollOpen } =
  await import("@/lib/actions/poll");
const { FIXTURE_CREATOR_TOKENS, resetStore, store } =
  await import("@/lib/services/_store");

const SINGLE_OPEN = "q7Hk2mPa";

const fixture = (slug: string) => {
  for (const poll of store.polls.values()) if (poll.slug === slug) return poll;
  throw new Error(`no fixture poll for ${slug}`);
};

const firstOptionOf = (pollId: string) => {
  const option = [...store.options.values()]
    .filter((candidate) => candidate.pollId === pollId)
    .sort((a, b) => a.position - b.position)[0];
  if (option === undefined) throw new Error("fixture poll has no options");
  return option;
};

beforeEach(() => {
  resetStore();
  jar.clear();
  setWith.clear();
  requestHeaders.clear();
});

describe("the voter cookie", () => {
  it("mints a token on a first vote and reads the same one back", async () => {
    const poll = fixture(SINGLE_OPEN);
    const option = firstOptionOf(poll.id);

    const vote = await castVote({ pollId: poll.id, optionId: option.id });
    expect(vote.ok).toBe(true);
    expect(jar.get("voter_token")).toMatch(/^[0-9a-f-]{36}$/);

    const tally = await getTally({ pollId: poll.id });
    expect(tally.ok && tally.data.mySelection).toEqual([option.id]);
  });

  it("does not let an empty cookie become an identity other browsers share", async () => {
    const poll = fixture(SINGLE_OPEN);
    const option = firstOptionOf(poll.id);

    /*
     * `Cookie: voter_token=`. `jar.get()` answers `{ value: "" }`, so a
     * presence check on the key alone would hand `""` back as this request's
     * identity instead of minting one.
     */
    jar.set("voter_token", "");
    const vote = await castVote({ pollId: poll.id, optionId: option.id });
    expect(vote.ok).toBe(true);
    expect(jar.get("voter_token")).not.toBe("");

    // A different browser, arriving with no cookie at all.
    jar.clear();
    const tally = await getTally({ pollId: poll.id });

    /*
     * The failure this pins: the vote above lands under `""`, every cookie-less
     * browser reads `""`, and each is shown a stranger's selection plus a tally
     * that `showResultsBeforeVote: false` says they have not earned.
     */
    expect(tally.ok && tally.data.mySelection).toEqual([]);
    expect(tally.ok && tally.data.resultsVisible).toBe(false);
  });
});

describe("a creator token that cannot be a token", () => {
  it("refuses rather than reporting bad input, so the manage view has a screen for it", async () => {
    // The reachable case: a manage link copied one character short.
    const truncated = FIXTURE_CREATOR_TOKENS[SINGLE_OPEN].slice(0, -1);

    const closed = await setPollOpen({
      slug: SINGLE_OPEN,
      creatorToken: truncated,
      isOpen: false,
    });
    expect(closed).toEqual({ ok: false, error: "forbidden" });

    const deleted = await deletePoll({
      slug: SINGLE_OPEN,
      creatorToken: truncated,
    });
    expect(deleted).toEqual({ ok: false, error: "forbidden" });

    // And it is a refusal, not a silent one: the poll is still open and there.
    expect(fixture(SINGLE_OPEN).isOpen).toBe(true);
  });

  it("answers the same way as a well-formed token that does not match", async () => {
    const stranger = await setPollOpen({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS.Lm3vR8tc,
      isOpen: false,
    });
    expect(stranger).toEqual({ ok: false, error: "forbidden" });
  });

  it("still reports invalid when something other than the token is wrong", async () => {
    const result = await setPollOpen({
      slug: SINGLE_OPEN,
      creatorToken: FIXTURE_CREATOR_TOKENS[SINGLE_OPEN],
      // @ts-expect-error the types are erased over the wire; that is the point.
      isOpen: "yes",
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toBe("invalid");
  });
});

describe("a tally nobody has earned sight of", () => {
  it("carries no counts, rather than counts a renderer is asked not to show", async () => {
    const poll = fixture(SINGLE_OPEN);
    expect(poll.showResultsBeforeVote).toBe(false);

    // No cookie: this caller has not voted.
    const tally = await getTally({ pollId: poll.id });
    if (!tally.ok) throw new Error("expected ok");
    expect(tally.data.resultsVisible).toBe(false);

    /*
     * The failure this pins: `getTally` is callable by anyone holding the poll
     * id, which the vote page hands the browser so it can vote at all. With
     * `voteCount` in the payload beside `resultsVisible: false`, the running
     * total the hidden-results setting exists to withhold was one call — or one
     * look at the page source — away.
     */
    for (const option of tally.data.options) {
      expect(option).not.toHaveProperty("voteCount");
    }
    expect(JSON.stringify(tally.data)).not.toContain("voteCount");
  });

  it("carries them once this voter has voted", async () => {
    const poll = fixture(SINGLE_OPEN);
    const option = firstOptionOf(poll.id);
    await castVote({ pollId: poll.id, optionId: option.id });

    const tally = await getTally({ pollId: poll.id });
    if (!tally.ok || !tally.data.resultsVisible) {
      throw new Error("expected a visible tally");
    }
    expect(tally.data.options[0]).toHaveProperty("voteCount");
  });
});

describe("the cookie an embedded reader gets", () => {
  const voteOnce = async () => {
    const poll = fixture(SINGLE_OPEN);
    const option = firstOptionOf(poll.id);
    await castVote({ pollId: poll.id, optionId: option.id });
    return setWith.get("voter_token");
  };

  it("is SameSite=None and Partitioned when the vote came from the embed", async () => {
    /*
     * The referer a Server Action POST carries when the document that
     * initiated it is our embed page. `Lax` is never sent by a document in a
     * third-party frame, so minting it here would leave every embedded reader
     * with no identity at all — no selection shown back, and a reload
     * permitting another vote.
     */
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
     * THE BUG THIS PINS, and the reason the first attempt shipped broken.
     * `Sec-Fetch-Site` compares the INITIATOR'S origin with the target's, not
     * the ancestor chain — and the embed document is served from our own
     * origin, so a vote from inside a frame on someone's blog is
     * `same-origin`, exactly like a vote from our own page. Keying on it left
     * the embed branch unreachable on the only path that needed it, and a test
     * that set that header by hand passed anyway.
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
    /*
     * The safe way to be wrong. Losing the referer costs an embed reader their
     * identity; the other default would make every first-party cookie
     * cross-site for everyone.
     */
    expect(await voteOnce()).toMatchObject({ sameSite: "lax" });

    jar.clear();
    setWith.clear();
    requestHeaders.set("referer", "not-a-url");
    expect(await voteOnce()).toMatchObject({ sameSite: "lax" });
  });
});
