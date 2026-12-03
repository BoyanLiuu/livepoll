/**
 * @vitest-environment jsdom
 */

/*
 * `public/embed.js`, the optional host-side script.
 *
 * THE MOST EXPOSED CODE IN THIS PROJECT, and the reason it is tested hardest:
 * it runs on a stranger's page, alongside whatever adverts, analytics and other
 * embeds that page carries, any of which can post a message. Every test below
 * names what goes wrong on the publisher's page if the check it covers is
 * missing.
 *
 * The real file is read from disk and evaluated rather than imported: it is a
 * plain script served to third parties, not a module, and testing a copy of it
 * would be testing a copy.
 */

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

const SCRIPT = readFileSync("public/embed.js", "utf8");

const OURS = "https://livepoll.example";
const THEIRS = "https://someone-else.example";

type Framed = { frame: HTMLIFrameElement; window: Window };

/** Puts an iframe on the page and returns it with its content window. */
const addFrame = (src: string): Framed => {
  const frame = document.createElement("iframe");
  frame.setAttribute("src", src);
  document.body.append(frame);
  const contentWindow = frame.contentWindow;
  if (contentWindow === null) throw new Error("jsdom gave no contentWindow");
  return { frame, window: contentWindow };
};

/**
 * Runs the real script with `document.currentScript` pointing at our origin,
 * which is how it derives the origin it will trust.
 */
const runScript = () => {
  const tag = document.createElement("script");
  tag.src = `${OURS}/embed.js`;
  document.head.append(tag);
  Object.defineProperty(document, "currentScript", {
    value: tag,
    configurable: true,
  });

  new Function(SCRIPT)();

  Object.defineProperty(document, "currentScript", {
    value: null,
    configurable: true,
  });
};

const VALID = { type: "livepoll:height", height: 500 };

/*
 * `"data" in over`, NOT `over.data ?? VALID`. The nullish fallback replaced an
 * explicitly-passed `null` with the valid default, so the test for a null
 * payload was quietly posting a good message and asserting it did nothing —
 * it failed, which is the only reason the helper's bug was ever noticed.
 */
const post = (over: {
  origin?: string;
  data?: unknown;
  source?: Window | null;
}) => {
  window.dispatchEvent(
    new MessageEvent("message", {
      origin: over.origin ?? OURS,
      data: "data" in over ? over.data : VALID,
      source: over.source ?? null,
    }),
  );
};

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  // The script guards against running twice per page; each test is a new page.
  delete (window as unknown as Record<string, unknown>).__livepollEmbedHeight;
});

describe("the height it accepts", () => {
  it("resizes the frame the message came from", () => {
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    post({ source: inner, data: { type: "livepoll:height", height: 512 } });

    expect(frame.style.height).toBe("512px");
  });

  it("clamps a height that would destroy the page", () => {
    /*
     * A buggy or compromised embed posting ten million leaves the publisher
     * with an unusable article and no idea why — and a zero would silently
     * hide the poll they chose to put there. Neither is recoverable from the
     * host's side, because the next message overwrites whatever they fix.
     */
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    post({ source: inner, data: { type: "livepoll:height", height: 1e7 } });
    expect(frame.style.height).toBe("4000px");

    post({ source: inner, data: { type: "livepoll:height", height: 0 } });
    expect(frame.style.height).toBe("80px");
  });
});

describe("what it refuses", () => {
  it("ignores a message from any other origin", () => {
    /*
     * THE FIRST CHECK. Anyone can post to the host page. Without this, any
     * script on it could resize our poll to nothing and hide it, or to the
     * maximum and wreck the layout the publisher built.
     */
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    post({ origin: THEIRS, source: inner });

    expect(frame.style.height).toBe("");
  });

  it("does not resize a frame the message did not come from", () => {
    /*
     * THE CHECK THAT MATTERS ON A PAGE WITH TWO POLLS, and the one that is
     * easiest to leave out because everything works with a single embed.
     *
     * Origin and shape together only establish that SOME frame of ours sent a
     * plausible height — they cannot say which. Acting on that alone makes two
     * polls of different lengths fight, each snapping to the other's height on
     * every message, forever.
     */
    const a = addFrame(`${OURS}/embed/q7Hk2mPa`);
    const b = addFrame(`${OURS}/embed/Zp5wN2qe`);
    runScript();

    post({ source: a.window, data: { type: "livepoll:height", height: 300 } });

    expect(a.frame.style.height).toBe("300px");
    expect(b.frame.style.height).toBe("");
  });

  it("never touches an iframe pointing somewhere else", () => {
    // The publisher's own embeds — a video, a map — are not ours to resize.
    const mine = addFrame(`${OURS}/embed/q7Hk2mPa`);
    const theirs = addFrame(`${THEIRS}/video/123`);
    runScript();

    post({
      source: theirs.window,
      data: { type: "livepoll:height", height: 9 },
    });

    expect(theirs.frame.style.height).toBe("");
    expect(mine.frame.style.height).toBe("");
  });

  it("survives a payload that is not an object", () => {
    /*
     * `event.data` is whatever the sender chose. Reading `.type` off `null`
     * THROWS, and a throw in a `message` listener on someone else's page is
     * both an error in their console blamed on us and the end of auto-height
     * for the rest of the session.
     */
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    for (const data of [null, undefined, "livepoll:height", 42, true]) {
      expect(() => post({ source: inner, data })).not.toThrow();
    }
    expect(frame.style.height).toBe("");
  });

  it("ignores a message of some other type", () => {
    // Host pages post their own messages constantly — consent banners, ad
    // frames, analytics. None of them mean "resize the poll".
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    post({ source: inner, data: { type: "resize", height: 500 } });

    expect(frame.style.height).toBe("");
  });

  it("ignores a height that is not a usable number", () => {
    // `style.height = "NaNpx"` and `"undefinedpx"` are both silently ignored by
    // the browser, so the frame keeps whatever it had and the bug is invisible
    // until someone wonders why auto-height stopped working.
    const { frame, window: inner } = addFrame(`${OURS}/embed/q7Hk2mPa`);
    runScript();

    for (const height of ["500", Number.NaN, Infinity, null, undefined]) {
      post({ source: inner, data: { type: "livepoll:height", height } });
    }

    expect(frame.style.height).toBe("");
  });
});

describe("running twice", () => {
  it("installs only one listener per page", () => {
    /*
     * A publisher who pastes two snippets pastes two script tags. Two listeners
     * each resizing every frame is harmless but doubles the work on every
     * message, and makes anything traced in a console look twice as confusing
     * as it is.
     */
    /*
     * COUNTS LISTENER REGISTRATIONS, which is what the guard actually prevents.
     *
     * The first version of this test proxied `frame.style` and counted writes
     * to `height`. It read 9 for one message, because setting `height` on a
     * jsdom `CSSStyleDeclaration` writes several internal properties through
     * the same proxy — so the number measured jsdom's internals rather than
     * anything about this script.
     */
    addFrame(`${OURS}/embed/q7Hk2mPa`);

    const original = window.addEventListener.bind(window);
    let registrations = 0;
    window.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === "message") registrations += 1;
      return (original as (...args: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener;

    runScript();
    runScript();
    window.addEventListener = original;

    expect(registrations).toBe(1);
  });
});
