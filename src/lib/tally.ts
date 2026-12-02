/*
 * What a bar is a fraction of, and how it reads as text.
 *
 * Kept out of the components because it is the one piece of arithmetic in the
 * app that is easy to get plausibly wrong, and because both the vote card and
 * the results use it.
 */

import type { Option } from "@/lib/schemas/poll";

export type Share = {
  /** `vote_count / respondent_count`, unrounded. 0 when nobody has voted. */
  exact: number;
  /** The same, rounded for display. */
  whole: number;
};

/**
 * An option's share of the people who answered — **not** of the selections
 * cast.
 *
 * Both totals are defensible once a poll accepts several answers, and the
 * difference is what the reader is told: "7 in 10 people chose this" against
 * "this was 23% of all picks". The first is the number someone wants, so the
 * denominator is people.
 *
 * The consequence is deliberate: in a multi-answer poll the bars sum past 100%,
 * because people picked more than one thing. That is what Reddit and X do, and
 * it is correct rather than a rounding artefact.
 *
 * Full width is 100% of respondents. Scaling the leader to full width and the
 * rest against it was rejected: an option with 40% of the vote drawn as a full
 * bar tells the reader it won outright.
 */
export const shareOf = (option: Option, respondentCount: number): Share => {
  // No respondents means empty bars and no percentages, not a division by zero.
  if (respondentCount <= 0) return { exact: 0, whole: 0 };
  const exact = (option.voteCount / respondentCount) * 100;
  return { exact, whole: Math.round(exact) };
};

/**
 * A share as text.
 *
 * A real vote that rounds below one per cent reads `<1%`, never `0%` — because
 * `0%` beside a count of 1 says the vote was not counted, which is the one
 * thing the number is there to deny.
 */
export const shareText = ({ exact, whole }: Share): string =>
  exact > 0 && whole < 1 ? "<1%" : `${whole}%`;

/** "1 vote" / "12 votes". The count is text because a bar width is not. */
export const voteText = (count: number): string =>
  `${count} ${count === 1 ? "vote" : "votes"}`;

/**
 * "09:36 UTC", the comp's format for the Last vote row.
 *
 * UTC and hand-built, not `toLocaleTimeString`. This renders on the server and
 * again on the client, and a locale- or zone-aware formatter gives two answers
 * for one `Date` — which is a hydration mismatch in the one row whose whole job
 * is to agree with itself. Absolute rather than "2 minutes ago" for the same
 * reason, and because a countdown would need a timer to stay true.
 */
export const utcTimeText = (at: Date): string =>
  `${String(at.getUTCHours()).padStart(2, "0")}:${String(
    at.getUTCMinutes(),
  ).padStart(2, "0")} UTC`;
