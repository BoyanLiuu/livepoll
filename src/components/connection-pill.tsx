/*
 * Live / Reconnecting / Offline / Closed, ported from the approved prototype
 * (`hallmark/app.js`'s `CONN` and `ICON`, `app.css`'s `.conn--*`).
 *
 * THE WORDS AND THE NOTES ARE THE PROTOTYPE'S, not mine. They are the part
 * worth copying exactly, because they answer the question the state raises —
 * "are my votes being lost?" — and they answer it correctly:
 *
 *   Reconnecting: "Votes still go through". True, and the reassurance a voter
 *   needs: a vote is a Server Action over HTTP, which has nothing to do with
 *   the WebSocket. Only the live UPDATES pause.
 *
 *   Offline: "These numbers are from the last update". Says the tally is stale
 *   rather than wrong, and that it will catch up.
 *
 * CLOSED IS NOT A CONNECTION STATE and is handled here anyway, as the
 * prototype does: a closed poll has no subscription, so reporting "Offline"
 * would blame the network for a poll that simply ended.
 */

import type { RealtimeStatus } from "@/lib/realtime/use-poll-tally";

export type PillState = RealtimeStatus | "closed";

const COPY: Record<PillState, { word: string; note: string }> = {
  connecting: { word: "Connecting", note: "" },
  live: { word: "Live", note: "" },
  reconnecting: {
    word: "Reconnecting",
    note:
      "Live updates are paused while the link comes back. Votes still go " +
      "through, and the numbers refresh once it does.",
  },
  offline: {
    word: "Offline",
    note:
      "You’re offline. These numbers are from the last update; they catch up " +
      "when you’re back.",
  },
  closed: { word: "Closed", note: "" },
};

/*
 * CARD TOKENS, NOT PAGE TOKENS, and the prototype's values cannot be copied
 * literally here. `.conn--live` is `background: var(--color-ink)` on a palette
 * where ink is dark — but this app's page is dark, so `--ink` is oklch(99%),
 * nearly white, while `--card-ink` is oklch(24%). Translating the rule
 * verbatim gives a near-white pill on a cream card: invisible. This is the
 * exact mistake A1 made with `--muted-ink` and a review caught as "UX is
 * broken", so the family is used deliberately rather than by name-matching.
 *
 * `connecting` wears the reconnecting face: the same situation from the
 * reader's side — no live updates yet — and giving the first second of every
 * page load its own appearance would be a flicker nobody can read.
 */
const TONE: Record<PillState, string> = {
  connecting: "border border-card-rule text-card-muted",
  // The one filled state, so "Live" is the thing the eye lands on.
  live: "bg-card-ink text-card",
  reconnecting: "border border-card-rule text-card-ink",
  offline: "border border-card-rule bg-card-2 text-card-muted",
  closed: "bg-card-2 text-card-ink",
};

const Icon = ({ state }: { state: PillState }) => {
  if (state === "offline") {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
        <path
          d="M3.1 12.9a7 7 0 0 1 0-9.8M12.9 3.1a7 7 0 0 1 0 9.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.6"
        />
        <circle cx="8" cy="8" r="1.6" fill="currentColor" />
        <path
          d="M2.5 13.5l11-11"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (state === "closed") {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
        <rect
          x="3.5"
          y="7"
          width="9"
          height="6.5"
          rx="1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path
          d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (state === "live") {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
        <path
          d="M5.2 10.8a4 4 0 0 1 0-5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.1 12.9a7 7 0 0 1 0-9.8M12.9 3.1a7 7 0 0 1 0 9.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <circle cx="8" cy="8" r="1.6" fill="currentColor" />
      </svg>
    );
  }

  /*
   * The spinner. `motion-safe:` only — a thing rotating forever is the clearest
   * case there is for honouring `prefers-reduced-motion`, and the word beside
   * it already says what is happening.
   */
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-4 shrink-0 motion-safe:animate-spin"
    >
      <path
        d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.3h-2.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * The pill, and the one line of explanation when there is something to explain.
 *
 * NOT A LIVE REGION. The tally already has a `role="status"` for vote state,
 * and §10 is explicit that the live region announces vote state and not the
 * passing numbers — a connection flapping on bad wifi would otherwise talk
 * over a screen reader continuously. The pill is readable on demand, which is
 * what a status that may change every few seconds should be.
 */
export const ConnectionPill = ({ state }: { state: PillState }) => {
  const { word, note } = COPY[state];

  return (
    <div className="flex flex-col gap-1">
      <span
        className={`inline-flex min-h-[30px] w-fit items-center gap-1.5 rounded-pill px-3 text-sm font-bold ${TONE[state]}`}
      >
        <Icon state={state} />
        <span>{word}</span>
      </span>
      {note !== "" && (
        <p className="max-w-[36ch] text-xs font-bold text-card-ink">{note}</p>
      )}
    </div>
  );
};
