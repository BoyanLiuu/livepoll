/*
 * The poll's closing state as a line of text.
 *
 * The time formatter it builds on, `utcTimeText`, already lives in `tally.ts`
 * with the reasoning for UTC. Imported rather than copied — the two belong
 * together and consolidating them is a tidy-up for whenever something else
 * needs a date.
 */

import { utcTimeText } from "@/lib/tally";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "12 Nov 2026, 09:41 UTC" */
export const whenText = (at: Date): string =>
  `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}, ${utcTimeText(at)}`;

/**
 * Whether voting is open, and until when.
 *
 * Absolute rather than a countdown, by decision: a countdown is a second live
 * mechanism to keep honest on a page whose one live mechanism is the thing
 * being proved, and it buys nothing a timestamp does not say.
 *
 * The creator reads a different last line — "Open until you close it" — which
 * is why `who` exists rather than two near-identical helpers.
 */
export const closeLine = (
  poll: { isOpen: boolean; closesAt: Date | null; closedAt: Date | null },
  who: "voter" | "creator" = "voter",
): string => {
  if (!poll.isOpen) {
    /*
     * Closed by hand leaves a `closedAt`. Closed by reaching its scheduled time
     * leaves none — nothing was running to write one — so the time it was set
     * to reach is the only moment it can report. That difference is how the two
     * kinds of closing are told apart everywhere.
     */
    if (poll.closedAt !== null) return `Closed ${whenText(poll.closedAt)}`;
    if (poll.closesAt !== null) return `Closed ${whenText(poll.closesAt)}`;
    return "Closed";
  }
  if (poll.closesAt !== null) return `Closes ${whenText(poll.closesAt)}`;
  return who === "creator"
    ? "Open until you close it"
    : "Open until its maker closes it";
};
