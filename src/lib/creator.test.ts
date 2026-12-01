/*
 * The `localStorage` map, which is the one input this app reads back from a
 * place a person can edit by hand.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  creatorTokenFor,
  forgetCreatorToken,
  rememberCreatorToken,
} from "@/lib/creator";

const KEY = "livepoll.creatorTokens.v1";

const memoryStorage = () => {
  let data: Record<string, string> = {};
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
    removeItem: (k: string) => {
      delete data[k];
    },
    clear: () => {
      data = {};
    },
  };
};

beforeEach(() => {
  vi.stubGlobal("window", { localStorage: memoryStorage() });
});

describe("the creator token map", () => {
  it("keeps a second poll from orphaning the first", () => {
    rememberCreatorToken("slugAAAA", "token-a");
    rememberCreatorToken("slugBBBB", "token-b");

    // Stored under one key, the second create would have erased the first.
    expect(creatorTokenFor("slugAAAA")).toBe("token-a");
    expect(creatorTokenFor("slugBBBB")).toBe("token-b");
  });

  it("reports no token for a poll this browser did not create", () => {
    expect(creatorTokenFor("strangers")).toBeNull();
  });

  it("forgets one poll without touching the others", () => {
    rememberCreatorToken("slugAAAA", "token-a");
    rememberCreatorToken("slugBBBB", "token-b");
    forgetCreatorToken("slugAAAA");

    expect(creatorTokenFor("slugAAAA")).toBeNull();
    expect(creatorTokenFor("slugBBBB")).toBe("token-b");
  });

  it("treats hand-edited rubbish as no tokens rather than trusting it", () => {
    for (const junk of ["not json", "[]", "null", '"a string"', "42"]) {
      window.localStorage.setItem(KEY, junk);
      expect(creatorTokenFor("slugAAAA")).toBeNull();
    }

    /*
     * Pins the array guard, which asserting on one absent slug does not: an
     * array of strings parses to `{"0":"a","1":"b"}`, so without the guard
     * slug "0" would return a token that nobody stored.
     */
    window.localStorage.setItem(KEY, JSON.stringify(["stolen", "tokens"]));
    expect(creatorTokenFor("0")).toBeNull();
    expect(creatorTokenFor("1")).toBeNull();

    // A map with a non-string value keeps the entries that are strings.
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ slugAAAA: { nested: true }, slugBBBB: "token-b" }),
    );
    expect(creatorTokenFor("slugAAAA")).toBeNull();
    expect(creatorTokenFor("slugBBBB")).toBe("token-b");
  });

  it("returns null for a key inherited from Object.prototype", () => {
    rememberCreatorToken("slugAAAA", "token-a");
    /*
     * The slug is a route parameter, so `/p/constructor/manage` picks it. A
     * plain index would hand back the `Object` function: truthy, and
     * unserializable into a Server Action.
     */
    for (const inherited of [
      "constructor",
      "toString",
      "valueOf",
      "hasOwnProperty",
      "__proto__",
    ]) {
      expect(creatorTokenFor(inherited)).toBeNull();
    }
  });

  it("says nothing is known when storage is unreachable", () => {
    vi.stubGlobal("window", undefined);
    /*
     * Not null. During the server pass of a client component there is no
     * `window`, and answering "no token" there would show the real creator the
     * managed-from-another-browser screen and then contradict it on hydration.
     */
    expect(creatorTokenFor("slugAAAA")).toBeUndefined();
  });

  it("survives a throwing getItem, which is the private-mode shape", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => undefined,
      },
    });
    expect(creatorTokenFor("slugAAAA")).toBeNull();
    expect(() => rememberCreatorToken("slugAAAA", "token-a")).not.toThrow();
  });

  it("does not throw when storage refuses to write", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
    });

    // The poll exists and the slug is in hand; failing here would be worse.
    expect(() => rememberCreatorToken("slugAAAA", "token-a")).not.toThrow();
  });
});
