/*
 * The one schema, and the shapes the app passes around.
 *
 * `createPollSchema` validates the create form in the browser AND the
 * `createPoll` Server Action on the server. Two callers, one definition: a
 * browser path with its own copy of the rules drifts from the server's, and the
 * server's is the one that matters. A Server Action has no URL anyone wrote but
 * is still reachable, so the client-side check is UX and never enforcement.
 *
 * The read shapes live here too rather than in a file of their own, because the
 * recorded project layout has no types module and this is the one file both
 * directions already share. Split it when it stops being one screenful.
 */

import { z } from "zod";

/** From the approved prototype's `LIMITS`, which the renders were built against. */
export const QUESTION_MAX = 200;
export const OPTION_LABEL_MAX = 80;
export const OPTIONS_MIN = 2;
export const OPTIONS_MAX = 10;

/*
 * Options are objects rather than bare strings because React Hook Form's
 * `useFieldArray` needs a stable key per row, and it cannot give one to a
 * primitive. The shape is therefore decided by the form, and the action accepts
 * the same thing rather than a second format nobody validates.
 */
const optionSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, "Fill this in, or remove it.")
    .max(
      OPTION_LABEL_MAX,
      `Keep an answer under ${OPTION_LABEL_MAX} characters.`,
    ),
});

/*
 * An untouched `datetime-local` input submits "", and `z.coerce.date()` turns
 * that into an Invalid Date rather than nothing. Map the empty cases to
 * undefined first, so "no closing time" stays a real option.
 */
const closesAtSchema = z.preprocess(
  (value) => (value === "" || value === null ? undefined : value),
  z.coerce.date().optional(),
);

const createPollObject = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Write the question people will answer.")
    .max(QUESTION_MAX, `Keep the question under ${QUESTION_MAX} characters.`),

  options: z
    .array(optionSchema)
    .min(OPTIONS_MIN, "A poll needs at least two answers.")
    .max(OPTIONS_MAX, `That's ${OPTIONS_MAX}, the most a poll can have.`),

  allowMultiple: z.boolean().default(false),

  /*
   * Hidden by default on purpose: showing the tally before someone votes
   * anchors them toward whatever is already winning.
   */
  showResultsBeforeVote: z.boolean().default(false),

  /*
   * A past closing time would create a poll that is born closed — a state with
   * no screen behind it. Checked against the clock at validation time, which
   * means a time a second or two away can pass in the browser and fail on the
   * server moments later. Left as is: a poll closing immediately is pathological,
   * and a grace window would be a rule nobody asked for.
   */
  closesAt: closesAtSchema.refine(
    (value) => value === undefined || value.getTime() > Date.now(),
    { message: "Pick a time after now, or leave it empty." },
  ),
});

/*
 * Two answers that read the same are rejected, case-insensitively — the
 * prototype has the copy for it, and a poll offering "Tacos" twice splits the
 * votes for one thing between two bars and reports neither correctly.
 *
 * As a `superRefine` rather than a field rule, because the fault is a relation
 * between rows: the issue is attached to the LATER row, which is the one the
 * person just typed, so the form marks what they can fix rather than the
 * answer they wrote first.
 */
export const createPollSchema = createPollObject.superRefine((value, ctx) => {
  const seen = new Map<string, number>();
  value.options.forEach((option, index) => {
    const key = option.label.trim().toLowerCase();
    if (key === "") return;
    if (seen.has(key)) {
      ctx.addIssue({
        code: "custom",
        path: ["options", index, "label"],
        message: `“${option.label.trim()}” is already an answer.`,
      });
      return;
    }
    seen.set(key, index);
  });
});

/** What the form holds while it is being filled in: booleans may be absent. */
export type CreatePollValues = z.input<typeof createPollSchema>;
/** What the action receives once parsed: defaults applied, strings trimmed. */
export type CreatePoll = z.output<typeof createPollSchema>;

/**
 * `createPoll`'s return. The token is here because `localStorage` can only be
 * written by the browser, so this response is the one and only time
 * `creator_token` crosses to the client — never on a read.
 */
export type CreatePollResult = {
  slug: string;
  creatorToken: string;
};

/**
 * Why a service call refused. Returned rather than thrown, because these cross
 * the Server Action boundary and have to serialize — and because each one is a
 * state the UI has to render, not an exception to swallow.
 *
 * `rate-limited` arrived with B3, when `cast_vote` became the vote path and
 * could return it. It was deliberately absent through Phase A — there is no
 * value in a case nothing can produce — and adding it here is what forces every
 * screen to decide what it says, rather than letting it fall through to a
 * generic failure that tells a voter to retry something the limiter will refuse
 * again.
 */
export type ServiceError =
  | "unknown-poll"
  | "unknown-option"
  | "poll-closed"
  | "forbidden"
  | "rate-limited";

export type Result<T> =
  { ok: true; data: T } | { ok: false; error: ServiceError };

/*
 * The arguments every Server Action is handed, as schemas.
 *
 * An action's arguments arrive over the wire with their TypeScript types
 * ERASED, and a same-origin caller composes the payload freely — Next's
 * Origin/Host check stops cross-site forgery, not `isOpen: "yes"` or
 * `pollId: {}`. Unchecked, those reach Postgres at B3 and raise `22P02`, which
 * makes the action *throw* where every screen is built to read a returned
 * `ActionResult`. The whole reason this layer returns errors instead of
 * throwing them would be lost for exactly the inputs nobody checked.
 *
 * Checked here, at the boundary, and not in the service — whose contract is
 * plain arguments in, and which B7's load tests call directly.
 */
export const pollIdSchema = z.uuid();
export const slugSchema = z
  .string()
  .regex(/^[0-9A-Za-z]{8}$/, "Not a poll id.");

export const castVoteArgsSchema = z.object({
  pollId: pollIdSchema,
  optionId: pollIdSchema,
});

export const setPollOpenArgsSchema = z.object({
  slug: slugSchema,
  creatorToken: z.uuid(),
  isOpen: z.boolean(),
});

export const deletePollArgsSchema = z.object({
  slug: slugSchema,
  creatorToken: z.uuid(),
});

export const getTallyArgsSchema = z.object({ pollId: pollIdSchema });

/*
 * The same pair as `deletePoll`, named separately rather than aliased: this one
 * authorizes a READ, and a later change to either should not silently move the
 * other. They are two sentences that happen to agree today.
 */
export const getManageViewArgsSchema = z.object({
  slug: slugSchema,
  creatorToken: z.uuid(),
});

/** A poll as anything but the creator may see it: no `creator_token`. */
export type Poll = {
  id: string;
  slug: string;
  question: string;
  isOpen: boolean;
  allowMultiple: boolean;
  showResultsBeforeVote: boolean;
  /** The time it is scheduled to close itself, if the creator set one. */
  closesAt: Date | null;
  /**
   * When it actually closed. Set when the creator closes it, nulled on reopen —
   * the design never shows a previous closing time on an open poll, so keeping
   * one would store a value nothing reads.
   */
  closedAt: Date | null;
  createdAt: Date;
};

/**
 * An answer as it appears on a ballot: no count.
 *
 * Separate from `Option` because a tally this viewer may not see must not be
 * SENT to them, not merely left unrendered. Hiding a count in the component
 * still puts it in the page source and in the action's response, where anyone
 * curious reads the running total the hidden-results setting exists to withhold
 * — and `getTally` is callable by anyone holding the poll id.
 */
export type BallotOption = {
  id: string;
  label: string;
  position: number;
};

export type Option = BallotOption & {
  voteCount: number;
};

/**
 * The numbers that move. What a vote returns and what a reconnect refetches.
 *
 * `lastVoteAt` and `resultsVisible` are here because the reconnect refetch is
 * the *only* thing that refreshes them. §5: the channel carries `options` rows
 * and nothing else, so anything derived from another table sits at its
 * page-load value — and a refetch that returned counts without these would
 * leave the two fields stale through the one moment designed to catch them up.
 * `resultsVisible` is the server's to decide, not a component's, for the same
 * reason it is on `PollView`.
 */
type TallyCommon = {
  /**
   * People, not selections. The denominator a percentage is taken against, so
   * a multi-answer poll's bars can legitimately sum past 100%. Public either
   * way: it says how busy the poll is, not which answer is winning, and §5
   * publishes it through `poll_tallies` for the anon key to read.
   */
  respondentCount: number;
  /** Option ids currently chosen by this voter. Empty when they have not voted. */
  mySelection: string[];
  /** Null until someone votes. Drives the "Last vote" row. */
  lastVoteAt: Date | null;
  /**
   * `poll_tallies.version`, bumped by `cast_vote` on every mutating path.
   *
   * HOW TWO WRITERS ARE ORDERED (B5). The counts on screen have two sources —
   * this voter's own `castVote` response and a broadcast from somebody else's
   * vote — and both are full snapshots. Last-to-ARRIVE is not the same as
   * newest, so a response computed before another voter's commit can land
   * after that voter's broadcast and walk the counts backwards. Monotonic, so
   * the older payload is simply discarded.
   *
   * Not a timestamp: two transactions' `now()` interleave, and
   * `max(votes.created_at)` is not monotonic at all — a move leaves it alone
   * and a deselect can move it backwards.
   */
  version: number;
};

/**
 * DISCRIMINATED ON `resultsVisible`, so a hidden tally cannot carry counts.
 *
 * `resultsVisible` is the server's to decide — `showResultsBeforeVote`, or this
 * voter has already voted — and it used to be advice a renderer could ignore,
 * with every `voteCount` sitting in the payload beside it. A renderer cannot
 * leak what it was never given, which is the only version of this rule that
 * holds for a payload a person can read directly.
 */
export type Tally =
  | (TallyCommon & { resultsVisible: true; options: Option[] })
  | (TallyCommon & { resultsVisible: false; options: BallotOption[] });

/**
 * Everything the vote page needs, resolved per request because the tally is
 * private to the viewer.
 *
 * The numbers are NESTED rather than spread beside the poll, so the one value a
 * vote replaces is one value — and so the union above keeps its discriminant
 * instead of being flattened into fields a caller can read independently.
 */
export type PollView = {
  poll: Poll;
  tally: Tally;
};

/**
 * What the manage screen needs. Not a `PollView`: the shapes differ in the one
 * way that matters.
 *
 * **The counts are always here.** `show_results_before_vote` governs what a
 * VOTER sees before voting — it is there so a running total cannot anchor a
 * first vote. The creator set it, owns the poll, and is reading the screen whose
 * entire purpose is watching the numbers, so applying it to them would withhold
 * a poll's results from the one person entitled to them. Reaching this type at
 * all requires a matching `creator_token`, which is the whole permission model.
 *
 * There is no `mySelection`. A creator may well have voted, and the design does
 * not mark their own answer here — this screen is about the poll, not about
 * their place in it.
 */
export type ManageView = {
  poll: Poll;
  options: Option[];
  respondentCount: number;
  lastVoteAt: Date | null;
};
