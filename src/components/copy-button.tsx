"use client";

/*
 * Copy something to the clipboard and say so.
 *
 * Three things on the manage screen are copied — the poll link, the manage
 * link, and the embed snippet — so this exists once rather than three times.
 */

import { useEffect, useRef, useState } from "react";

export const CopyButton = ({
  value,
  label,
  copiedLabel = "Copied",
  tone = "quiet",
}: {
  value: string;
  label: string;
  /** For when "Copied" alone would not say copied WHAT. */
  copiedLabel?: string;
  tone?: "loud" | "quiet";
}) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /*
   * Cleared on unmount. Without this the timer fires against a component that
   * is gone — harmless in React 19, but it also means a creator who deletes the
   * poll leaves a pending state update behind for no reason.
   */
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      /*
       * Swallowed, and deliberately not reported as a failure. `writeText`
       * rejects without a user gesture, in an insecure context, and when
       * permission is refused — in every one of those the value is still on
       * screen to select by hand, so an error message would add alarm without
       * adding a way forward.
       */
      return;
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        className={
          tone === "loud"
            ? "rounded-pill bg-accent px-4 py-1.5 text-sm font-medium text-accent-ink hover:bg-accent-2"
            : "rounded-pill border border-rule px-3 py-1 text-sm hover:bg-paper-2"
        }
      >
        {label}
      </button>

      {/*
        OUTSIDE the button, which is the whole point. A live region nested
        inside it joins the button's accessible name, so pressing Copy renamed
        the focused control to "Copy the link Link copied" and renamed it back
        two seconds later — the exact thing a comment here used to claim this
        arrangement avoided, while the markup did it.
      */}
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? copiedLabel : ""}
      </span>
    </>
  );
};
