"use client";

/*
 * A REAL QR code, not a drawing of one — the same `react-qr-code` the manage
 * view uses, so the landing page shows what a creator actually gets.
 *
 * It encodes this app's own address. A poll's QR carries that poll's link, and
 * the landing page has no poll; encoding a made-up one would put a code on
 * screen that scans to nowhere.
 */

import { useSyncExternalStore } from "react";
import QRCode from "react-qr-code";

/* The origin does not change under this component, so there is nothing to watch. */
const noSubscription = () => () => {};

export const QrSample = () => {
  /*
   * `useSyncExternalStore`, not an effect and not a lazy `useState`. The server
   * has no `window`, so its snapshot is the empty string and the HTML carries
   * no code; a lazy initializer would answer with the origin on the client's
   * first render and mismatch the markup it was hydrating, and an effect means
   * a `setState` in an effect body for a value that never changes.
   */
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );

  return (
    /*
     * The frame keeps its size whether or not the code is in it yet, so the row
     * does not shift when the code arrives.
     */
    <div
      aria-hidden
      className="grid size-40 place-items-center rounded-card bg-card p-3"
    >
      {origin === "" ? null : <QRCode value={origin} size={136} />}
    </div>
  );
};
