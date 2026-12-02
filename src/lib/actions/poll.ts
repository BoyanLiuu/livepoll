/*
 * The four mutations and one read, as Server Actions. Thin on purpose:
 * validate, derive identity, delegate.
 *
 * There are no Route Handlers in this app. A Route Handler is for HTTP that
 * something outside the app calls, and nothing does.
 *
 * AN ACTION HAS NO URL ANYONE WROTE AND IS STILL REACHABLE. Next compiles each
 * one into a generated endpoint and the client posts to it, with the argument
 * types erased on the way. So every input is re-validated here against a schema
 * — all five, not just the one with a form behind it. The form's copy of the
 * check is a convenience; this one is the enforcement.
 */

"use server";

import {
  castVoteArgsSchema,
  createPollSchema,
  deletePollArgsSchema,
  getManageViewArgsSchema,
  getTallyArgsSchema,
  setPollOpenArgsSchema,
  type CreatePollResult,
  type CreatePollValues,
  type ManageView,
  type Poll,
  type ServiceError,
  type Tally,
} from "@/lib/schemas/poll";
import * as service from "@/lib/services/poll";
import {
  ipHashForRateLimit,
  readVoterToken,
  requireVoterToken,
} from "@/lib/voter";

/**
 * What can go wrong at this layer: everything the service can refuse, plus
 * input that did not survive re-validation.
 *
 * Returned rather than thrown. These cross the action boundary, so they have to
 * serialize — and each one is a state a screen has to render, not an exception
 * to swallow.
 */
export type ActionError = ServiceError | "invalid";

/**
 * `fieldErrors` is only present on `"invalid"`, and carries the per-field copy
 * A2 wrote. The reachable path is not a tampering client: `closesAt` is
 * validated against the clock, so a closing time a second or two away passes in
 * the browser and fails here moments later. Without the messages that creator
 * gets an unlabelled failure on a form that validated clean.
 */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError; fieldErrors?: Record<string, string[]> };

const invalid = (error: {
  issues: { path: PropertyKey[]; message: string }[];
}): { ok: false; error: "invalid"; fieldErrors: Record<string, string[]> } => {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    // "options.1.label" rather than "options", so a form can mark the right row.
    const key = issue.path.map(String).join(".") || "_";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return { ok: false, error: "invalid", fieldErrors };
};

/*
 * A MALFORMED CREATOR TOKEN IS A WRONG TOKEN, NOT BAD INPUT. The reachable path
 * is a mistyped or truncated manage link, and the truthful answer is the one a
 * well-formed token that does not match the row already gets: `forbidden`,
 * which the manage view has a refusal screen for. Returning `invalid` instead
 * hands that screen an error it has no copy for, plus `fieldErrors` for a field
 * it does not render.
 *
 * The uuid check itself stays. `creator_token` is a `uuid` column at B3, so
 * comparing a non-uuid against it raises `22P02` and the action throws where
 * every caller is built to read a returned result.
 *
 * Only when EVERY issue is on the token. A bad `slug` or `isOpen` alongside it
 * is a caller sending nonsense, and that is `invalid` on its own merits.
 */
const forbiddenIfOnlyTheToken = (error: {
  issues: { path: PropertyKey[]; message: string }[];
}): {
  ok: false;
  error: ActionError;
  fieldErrors?: Record<string, string[]>;
} =>
  error.issues.every((issue) => issue.path[0] === "creatorToken")
    ? { ok: false, error: "forbidden" }
    : invalid(error);

export const createPoll = async (
  input: CreatePollValues,
): Promise<ActionResult<CreatePollResult>> => {
  const parsed = createPollSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  /*
   * Returns rather than redirecting. A server-side `redirect()` would discard
   * this response, and with it the creator token — which only the browser can
   * write to `localStorage`. The caller stores the token and then navigates.
   *
   * THE CALLER MUST NOT RENDER THIS. The token is in it, and this is the one
   * and only time it crosses. Put it straight into `rememberCreatorToken`;
   * anything that reaches markup lands in page source.
   */
  return { ok: true, data: await service.createPoll(parsed.data) };
};

export const castVote = async (args: {
  pollId: string;
  optionId: string;
}): Promise<ActionResult<Tally>> => {
  const parsed = castVoteArgsSchema.safeParse(args);
  if (!parsed.success) return invalid(parsed.error);

  /*
   * Minted here if this browser has none. It cannot be minted during a render —
   * Next will not set a cookie then — so a voter's first vote is also the
   * moment they acquire an identity.
   *
   * The token is NOT an argument, so no caller can name whose selection comes
   * back. It is read from the cookie, and that cookie is not an integrity
   * control: `httpOnly` restricts page scripts, not an HTTP client writing its
   * own `Cookie` header, and the value is unsigned with no server record of
   * what was minted. So a script can present any token it likes.
   *
   * That is inside the accepted envelope rather than a hole: dedup is soft by
   * decision, clearing the cookie defeats it anyway, and a scripted flood is
   * answered by `cast_vote`'s `(ip_hash, poll_id)` limit at B2 rather than by
   * this cookie. Signing the token would make the server honour only what it
   * issued, and was declined — see `decisions.md` — because presenting NO
   * cookie is exactly as cheap as forging one, so the signature would buy
   * nothing the limiter does not already have to cover.
   */
  const voterToken = await requireVoterToken();

  return service.castVote({
    pollId: parsed.data.pollId,
    optionId: parsed.data.optionId,
    voterToken,
    ipHash: await ipHashForRateLimit(),
  });
};

/*
 * `creatorToken` arrives from the client, because that is where it lives. It is
 * untrusted input like any other field: the service compares it against the
 * stored row, and possession of the secret is the whole permission model.
 */
export const setPollOpen = async (args: {
  slug: string;
  creatorToken: string;
  isOpen: boolean;
}): Promise<ActionResult<Poll>> => {
  const parsed = setPollOpenArgsSchema.safeParse(args);
  if (!parsed.success) return forbiddenIfOnlyTheToken(parsed.error);
  return service.setPollOpen(parsed.data);
};

export const deletePoll = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<ActionResult<null>> => {
  const parsed = deletePollArgsSchema.safeParse(args);
  if (!parsed.success) return forbiddenIfOnlyTheToken(parsed.error);
  return service.deletePoll(parsed.data);
};

/**
 * The manage screen's data. **The one read that is an action rather than a
 * server render**, and the exception is forced: `/p/[slug]/manage` is
 * client-rendered because its authorizing secret is in `localStorage`, so the
 * page cannot be gated where it is produced and the client has to ask.
 *
 * A malformed token answers `forbidden` like the mutations, so the screen has
 * one refusal state rather than two that mean the same thing.
 */
export const getManageView = async (args: {
  slug: string;
  creatorToken: string;
}): Promise<ActionResult<ManageView>> => {
  const parsed = getManageViewArgsSchema.safeParse(args);
  if (!parsed.success) return forbiddenIfOnlyTheToken(parsed.error);
  return service.getManageView(parsed.data);
};

/**
 * The reconnect refetch. §6 refetches the whole tally on `SUBSCRIBED` rather
 * than trusting state accumulated across a dropped connection, and that runs in
 * the browser — so with no Route Handlers, an action is the only way for a
 * client to reach the service. Nothing calls this until B6; the signature is
 * here because A3 onward are final and because §7's interface table was missing
 * a read for the tally entirely.
 */
export const getTally = async (args: {
  pollId: string;
}): Promise<ActionResult<Tally>> => {
  const parsed = getTallyArgsSchema.safeParse(args);
  if (!parsed.success) return invalid(parsed.error);

  /*
   * Reads the cookie without minting one. A refetch is not a vote, and a
   * browser that has not voted has no selection to refresh.
   */
  return service.getTally(parsed.data.pollId, (await readVoterToken()) ?? "");
};
