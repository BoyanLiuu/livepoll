/*
 * Livepoll auto-height, the optional host-side half.
 *
 *   <iframe src="https://livepoll.example/embed/q7Hk2mPa" ...></iframe>
 *   <script src="https://livepoll.example/embed.js" async></script>
 *
 * Without it the frame keeps the snippet's fixed height and scrolls. With it
 * the frame follows its content, which is what long labels and translations
 * need.
 *
 * THIS FILE RUNS ON SOMEBODY ELSE'S PAGE. That is the whole reason it is
 * written the way it is:
 *
 *   - No module, no build step, no dependencies. It has to work when pasted
 *     into WordPress, Webflow, Blogger or hand-written HTML, which is the
 *     audience the iframe was chosen for in the first place.
 *   - Modern syntax, deliberately. An earlier version was written ES5-style
 *     "for compatibility", which was theatre: the embed side needs
 *     `ResizeObserver`, so a browser too old for `const` cannot do auto-height
 *     at all and this script has nothing to offer it. Pretending otherwise
 *     bought nothing and cost consistency with the rest of the project.
 *   - It touches nothing but the height of iframes pointing at our own origin.
 *     One global as a guard, no prototype changes, no styles, no listeners on
 *     anything but `message`.
 *   - It trusts no message it has not verified three ways. A page carrying this
 *     script may also carry adverts, analytics and other embeds, any of which
 *     can post messages.
 */
(() => {
  "use strict";

  /*
   * One instance per page. A publisher who pastes two snippets pastes two
   * script tags, and two listeners would each resize every frame — harmless but
   * twice the work, and it makes anything traced in a console twice as
   * confusing as it is.
   */
  if (window.__livepollEmbedHeight) return;
  window.__livepollEmbedHeight = true;

  const MESSAGE = "livepoll:height";

  /*
   * OUR ORIGIN, DERIVED FROM THIS SCRIPT'S OWN URL rather than hardcoded. The
   * script is served from the same origin as the embed, so wherever it was
   * loaded from is exactly the origin entitled to resize its own frames. A
   * hardcoded value would be wrong on every preview deployment and on
   * localhost, and the usual fix for that — skipping the check in development —
   * is how an origin check stops being a check.
   */
  const tag = document.currentScript;
  if (!tag || !tag.src) return;
  const ORIGIN = new URL(tag.src, window.location.href).origin;

  /*
   * Bounds, because an unbounded height is a way to destroy the host's page.
   * A compromised or buggy embed posting 10,000,000 would leave the publisher
   * with an unusable article and no idea why, and a zero would silently hide
   * the poll they chose to put there. 80 is below any real card; 4000 is above
   * a ten-option poll with wrapped labels.
   */
  const MIN = 80;
  const MAX = 4000;

  /** Every iframe on this page that points at our `/embed/` path. */
  const ourFrames = () =>
    Array.prototype.filter.call(
      document.getElementsByTagName("iframe"),
      (frame) => {
        const src = frame.getAttribute("src");
        if (!src) return false;
        try {
          const url = new URL(src, window.location.href);
          return url.origin === ORIGIN && url.pathname.startsWith("/embed/");
        } catch {
          // A `src` that is not a URL at all. Not ours.
          return false;
        }
      },
    );

  window.addEventListener("message", (event) => {
    /*
     * CHECK 1 — THE ORIGIN. Anyone can post a message to this page; only our
     * origin is allowed to be heard. Without this, any script on the host page
     * or in any other frame could resize our embed to nothing and hide a poll,
     * or to the maximum and wreck the layout the publisher built.
     */
    if (event.origin !== ORIGIN) return;

    /*
     * CHECK 2 — THE SHAPE. `event.data` is whatever the sender chose: a string,
     * null, a Window. Reading `.type` off `null` THROWS, and a throw in a
     * `message` listener on someone else's page is both an error in their
     * console blamed on us and the end of auto-height for that session.
     */
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type !== MESSAGE) return;
    if (typeof data.height !== "number" || !Number.isFinite(data.height)) {
      return;
    }

    /*
     * CHECK 3 — THE SOURCE, and this is the one that actually matters on a page
     * with two polls on it.
     *
     * Checks 1 and 2 only establish that SOME frame of ours sent a plausible
     * height. They cannot say WHICH, so acting on them alone would resize every
     * one of our frames to the height of whichever last spoke — two polls of
     * different lengths would fight, each snapping to the other's height on
     * every message, forever. `contentWindow` identity is the only thing that
     * binds a message to the frame that sent it, which is also why the payload
     * deliberately carries no slug to match on instead.
     */
    const frame = ourFrames().find(
      (candidate) => candidate.contentWindow === event.source,
    );
    if (!frame) return;

    frame.style.height = `${Math.min(MAX, Math.max(MIN, Math.ceil(data.height)))}px`;
  });
})();
