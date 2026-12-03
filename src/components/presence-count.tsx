/*
 * "12 have this open" — how many browsers are watching this poll right now.
 *
 * NOT THE VOTE COUNT, and the distinction is the whole point of showing it.
 * `respondentCount` says how many people answered; this says how many are
 * looking. On a projector that is the difference between "38 answered" and
 * "twelve people are still reading, do not advance the slide yet".
 *
 * The copy is the prototype's (`hallmark/app.js`, `render.presence`), including
 * the singular case — "Only you have this open" rather than "1 has this open",
 * which is both correct English and a kinder thing to read when nobody else
 * has arrived.
 */

/** Below this, there is nothing worth saying. See `viewers === 0` below. */
export const PresenceCount = ({ viewers }: { viewers: number }) => {
  /*
   * ZERO IS "NOT KNOWN YET", NOT "NOBODY". Presence arrives after the channel
   * subscribes, and once it has, this browser is always in the count — so zero
   * can only mean the answer has not come back, or the channel is not live at
   * all. Rendering nothing is right for both: "Only you have this open" shown
   * for a moment on every page load and then replaced by the real number is a
   * flicker that says something false while it lasts.
   */
  if (viewers === 0) return null;

  return (
    <span className="text-sm text-card-muted">
      {viewers === 1 ? "Only you have this open" : `${viewers} have this open`}
    </span>
  );
};
