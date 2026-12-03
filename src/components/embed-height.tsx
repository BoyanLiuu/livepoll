"use client";

/*
 * The embed's half of opt-in auto-height: measure this document and tell the
 * host how tall it is.
 *
 * OPT-IN ON THE HOST'S SIDE, NOT OURS. This component always posts; nothing
 * happens unless the publisher also included `embed.js`, because a `message`
 * nobody listens for is inert. That asymmetry is deliberate — the alternative
 * is the embed needing to know whether the host opted in, which it cannot find
 * out without the host telling it, which is the thing we are trying to avoid
 * needing.
 *
 * SCROLLING STAYS THE FALLBACK. Without the host script the frame keeps the
 * fixed height from the snippet and scrolls, which is why `scrolling="no"` is
 * nowhere near this feature.
 *
 * WHY `targetOrigin: "*"`, which is normally the wrong answer. We cannot know
 * the host's origin: a framed document is not told who framed it, and
 * `document.referrer` is unreliable under the referrer policies a publisher may
 * set. So the choice is `"*"` or no feature. It is acceptable here only because
 * of what the payload is — one integer, the height of a public poll card,
 * carrying nothing about the voter, their selection, or the tally. Anything
 * sensitive would make this unacceptable, so the payload must stay this boring.
 */

import { useEffect, useRef } from "react";

/** Namespaced, so a host page listening for its own messages ignores ours. */
const HEIGHT_MESSAGE = "livepoll:height";

/*
 * MEASURES ITS OWN PARENT, via a hidden marker rather than a selector or a
 * shared attribute name. Three things ruled the alternatives out:
 *
 *   - A selector (`document.querySelector("main")`) couples this to markup it
 *     does not own, and the failure is silent: no element, no auto-height.
 *   - A SHARED CONSTANT FOR THE ATTRIBUTE NAME CANNOT WORK AT ALL, and this is
 *     the one worth remembering. Exporting `EMBED_ROOT_ATTRIBUTE` from this
 *     `"use client"` module and importing it into the embed page — a Server
 *     Component — gets you a CLIENT REFERENCE STUB, not a string: React
 *     replaces non-component exports of client modules with a function that
 *     throws when called. As a computed JSX key it stringified that function
 *     into an attribute name, React rejected it as invalid, and dropped it with
 *     nothing but a line in the dev server's log. Typecheck passed, the
 *     production build passed, and the deployed feature was simply dead.
 *   - A literal attribute in both files works, and drifts the first time either
 *     is renamed.
 *
 * `parentElement` has none of those failure modes: the thing measured is
 * definitionally the element this component was placed inside.
 */

export const EmbedHeight = () => {
  const marker = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    /*
     * NOT FRAMED, NOTHING TO TELL. Someone who opened `/embed/<slug>` directly
     * has `window.parent === window`, and posting to ourselves would be a
     * message our own host script might then act on.
     */
    if (window.parent === window) return;

    /*
     * THE CONTENT, NOT THE DOCUMENT, and this is the correctness of the whole
     * feature.
     *
     * The obvious measurement is `document.documentElement.scrollHeight`, and
     * it makes auto-height a ONE-WAY RATCHET. Measured against the live
     * deployment: with the frame at 597px the document reported 597 and the
     * content was 598; with the host then holding the frame at 1200px the
     * document reported 1200 while the content was still 598. `scrollHeight`
     * tracks the viewport — which IS the frame — so once anything grows the
     * frame, the measurement can never come back down.
     *
     * That is not hypothetical here. The connection pill's "Live updates are
     * paused…" note and a vote-failure alert both appear and then disappear, so
     * a voter whose wifi hiccuped once would be left with a permanently
     * oversized frame on somebody's blog post.
     *
     * The wrapper's own box is content-driven and does not depend on the
     * frame's height, so growing and shrinking both work and there is no
     * feedback loop.
     */
    const root = marker.current?.parentElement;
    if (!root) return;

    let live = true;
    /*
     * The last height sent, so an observer that fires on sub-pixel reflow does
     * not become a message loop. One pixel of hysteresis: a bar animating its
     * width can nudge the measurement by a fraction without the frame needing
     * to move at all, and Motion animates on every vote.
     */
    let sent = 0;

    const report = () => {
      if (!live) return;
      // `Math.ceil` because a fractional height rounds DOWN into a one-pixel
      // scrollbar.
      const height = Math.ceil(root.getBoundingClientRect().height);
      if (Math.abs(height - sent) <= 1) return;
      sent = height;
      window.parent.postMessage({ type: HEIGHT_MESSAGE, height }, "*");
    };

    /*
     * NO SLUG IN THE PAYLOAD, deliberately. A host page carrying two embeds
     * needs to know which frame a message came from — and `event.source` answers
     * that definitively, where a slug would merely look like it did. Shipping a
     * slug would invite a host script to match on it and skip the real check,
     * so the only available way to bind a message to a frame is the right one.
     */
    const observer = new ResizeObserver(report);
    observer.observe(root);

    /*
     * Fonts land after first paint and change the measurement, usually by a
     * line. `ResizeObserver` catches that on its own, and this covers the
     * narrower case where the swap does not change the observed box.
     */
    document.fonts?.ready.then(report).catch(() => {
      /* No `document.fonts`, or it rejected. The observer already reported. */
    });

    report();
    return () => {
      // `live` as well as disconnecting: the `fonts.ready` callback above can
      // resolve after unmount, and posting a height for a card that is gone is
      // a message the host would act on.
      live = false;
      observer.disconnect();
    };
  }, []);

  /*
   * `hidden`, so it is `display: none` and contributes nothing to the box it is
   * measuring — a marker that changed the measurement would be a feedback loop.
   */
  return <span ref={marker} hidden />;
};
