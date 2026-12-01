/*
 * Who a creator is, in the browser. The other half of identity, split from
 * `voter.ts` because only the browser can read `localStorage` and only the
 * server can read a cookie.
 *
 * `creator_token` proves possession, not identity — with no auth there is
 * nobody to be, only a secret held or not. Holding it is the entire permission
 * model for close, reopen and delete.
 */

"use client";

import { z } from "zod";

/*
 * Versioned. The shape stored here is a map of slug to token, and the next
 * shape — say a token plus the date it was created — cannot be told apart from
 * this one by reading it. Bumping the suffix makes the old data simply absent
 * rather than silently misread, which is the right default for a value whose
 * only loss is the ability to manage a poll from this browser.
 */
const KEY = "livepoll.creatorTokens.v1";

/*
 * A MAP KEYED BY SLUG, not a single value. One browser creates many polls, so a
 * single key would mean the second create overwrites the first's token and
 * silently orphans that poll — no error, and the creator simply stops being the
 * creator.
 *
 * It is a LOOKUP ONLY. Nothing in the UI enumerates it. That makes it
 * incidentally a list of every poll this browser created, which is one screen
 * away from the saved poll history that scope rules out, so the restraint is
 * deliberate: per-browser rather than per-person, it needs its own empty state,
 * and it needs a rule for polls since deleted.
 */
type TokenMap = Record<string, string>;

/*
 * Parsed, not cast. This is the one input the app reads back from a place a
 * person can edit by hand, and a cast would assert a shape nothing checked.
 * `z.record` rejects an array and a null as well as the obvious rubbish, which
 * matters: an array of strings parses to `{"0":"a"}`, so without that the slug
 * "0" would resolve to a token nobody stored.
 *
 * Values are `unknown` rather than `z.string()` so one bad entry does not
 * discard the whole map — the good tokens beside it still manage their polls.
 */
const storedMapSchema = z.record(z.string(), z.unknown());

const read = (): TokenMap => {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return {};
    const parsed = storedMapSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return {};
    return Object.fromEntries(
      Object.entries(parsed.data).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    // Private-mode quota errors and malformed JSON both mean "no tokens".
    return {};
  }
};

/**
 * The token for one poll.
 *
 * - a string: this browser holds it
 * - `null`: storage was readable and holds no token for this slug
 * - `undefined`: **storage is not reachable yet**, so nothing is known
 *
 * The third case is not pedantry. `window` does not exist during the server
 * pass of a client component, so a manage page that treated "no token" as the
 * answer would render "managed from another browser" to the real creator and
 * then disagree with itself on hydration. Callers must wait for `undefined` to
 * resolve rather than act on it.
 */
export const creatorTokenFor = (slug: string): string | null | undefined => {
  if (typeof window === "undefined") return undefined;
  const tokens = read();
  /*
   * `hasOwn`, not a plain index. `Object.fromEntries` inherits from
   * `Object.prototype`, and the slug is a route parameter — so
   * `/p/constructor/manage` would otherwise return the `Object` function, which
   * passes a truthiness gate and cannot be serialized into a Server Action.
   */
  return Object.hasOwn(tokens, slug) ? tokens[slug] : null;
};

/**
 * Remembers a token. Called after `createPoll` returns — the one and only time
 * the token crosses from the server — and again when a manage link is opened on
 * a second device, so that device stays able to manage the poll without the
 * link.
 */
export const rememberCreatorToken = (slug: string, token: string): void => {
  try {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ ...read(), [slug]: token }),
    );
  } catch {
    /*
     * Storage can be unavailable or full. Swallowed on purpose: the poll was
     * created and the slug is in hand, so failing the whole action here would
     * be worse than losing the ability to manage it. The UI tells the creator
     * to save the manage link for exactly this case.
     */
  }
};

/** Forgets a token. For a deleted poll, whose slug will never resolve again. */
export const forgetCreatorToken = (slug: string): void => {
  try {
    const remaining = read();
    delete remaining[slug];
    window.localStorage.setItem(KEY, JSON.stringify(remaining));
  } catch {
    // Nothing to do: the poll is gone either way.
  }
};
