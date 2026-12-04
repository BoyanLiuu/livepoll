"use client";

/*
 * The ballot. One component, two interaction models, because `allowMultiple` is
 * a per-poll setting:
 *
 *   single-answer -> a radiogroup of radios. Mutually exclusive, which is true.
 *   multi-answer  -> native checkboxes.
 *
 * A radio group announced for a poll that accepts several answers tells a
 * screen reader user the opposite of what the poll does, so the semantics
 * switch with the setting rather than being chosen once.
 *
 * Native inputs throughout, never styled divs with `tabindex`. Arrow-key
 * behaviour inside a radio group, focus, and disabled semantics come free and
 * are tedious to rebuild correctly.
 *
 * EVERY TAP COMMITS. There is no confirm step and no Send button: one click per
 * answer, and on a multi-answer poll tapping a chosen answer takes it back.
 * Optimistic updates and motion are A7 — here the control waits for the server
 * and then shows what it said.
 *
 * ONE LIST, as the approved comp has it: a row holds the answer, and gains its
 * count, percentage and bar once this viewer may see the tally. A second list
 * of results underneath printed every answer and every count twice.
 */

import { useRef, useState } from "react";
import { castVote } from "@/lib/actions/poll";
import { ConnectionPill } from "@/components/connection-pill";
import { PresenceCount } from "@/components/presence-count";
import { ResultBars, ShareBar, ShareText } from "@/components/result-bars";
import type { PollView, ServiceError, Tally } from "@/lib/schemas/poll";
import { closeLine } from "@/lib/format";
import { applyTap } from "@/lib/optimistic";
import { usePollTally } from "@/lib/realtime/use-poll-tally";
import { applyVoteResponse } from "@/lib/realtime/vote-response";
import { createSequencer } from "@/lib/sequence";
import { shareOf, utcTimeText } from "@/lib/tally";

const GENERIC_FAILURE = "That vote didn’t send. Try again.";

/*
 * The sequencing key for a poll that takes one answer. Any value that is not an
 * option id does: what matters is that every tap on such a poll shares ONE
 * counter, because every tap writes the same single selection.
 */
const SINGLE_SELECTION = "the-one-selection";

/**
 * What a refused vote says.
 *
 * A SWITCH, not a ternary with a generic fallback. `rate-limited` arrived with
 * B3 and the fallback swallowed it silently — typecheck was perfectly happy,
 * and a throttled voter was told to "Try again", which is advice for the one
 * case where retrying is the thing being refused. Listing every error means the
 * next one added here is a compile error instead of wrong copy.
 */
const failureTextFor = (error: ServiceError | "invalid"): string => {
  switch (error) {
    case "poll-closed":
      return "Voting has closed, so that vote wasn’t counted.";
    case "rate-limited":
      /*
       * Sized above a full room sharing one address, so reaching it means
       * something automated — or a very large room on one wifi. Either way the
       * honest instruction is to wait, not to press again.
       */
      return "Too many votes from this network just now. Wait a moment.";
    case "unknown-poll":
      return "This poll no longer exists. It may have been deleted.";
    case "unknown-option":
      return "That answer is no longer on this poll. Reload the page.";
    case "forbidden":
    case "invalid":
      return GENERIC_FAILURE;
    default:
      /*
       * Unreachable at compile time, and not at runtime: a deployed bundle can
       * be a version behind a service that has learned a new `ServiceError`,
       * and without this that case returned `undefined` and rendered an EMPTY
       * alert — a red box with nothing in it. The assignment keeps the
       * exhaustiveness check, so adding a member is still a compile error here.
       */
      error satisfies never;
      return GENERIC_FAILURE;
  }
};

/** The design's copy, which says what to do and what happens next. */
const howLine = ({
  isOpen,
  allowMultiple,
  showResultsBeforeVote,
  voted,
}: {
  isOpen: boolean;
  allowMultiple: boolean;
  showResultsBeforeVote: boolean;
  voted: boolean;
}): string => {
  if (!isOpen) return "Voting has closed. These are the final numbers.";

  /*
   * TWO VOTED LINES, because the rule of 4 December 2026 differs by poll type
   * and the old single line was wrong for both halves of it.
   *
   * It read "Your vote is in. The numbers move as other people vote." — which
   * on a pick-any poll stopped inviting the picks that are still allowed, and
   * on a single-answer poll said nothing about the vote now being final. A
   * voter who discovers they cannot change their mind by trying has been told
   * too late.
   */
  if (voted && allowMultiple) {
    return "Your vote is in. You can add another answer, but not take one back.";
  }
  if (voted) {
    return "Your vote is in, and it can’t be changed. The numbers move as other people vote.";
  }

  /*
   * The prototype says "Pick as many as you like, then send them." — written
   * when multi-answer polls had a Send button. They commit per tap now, so the
   * instruction to send is gone and the rest stands.
   */
  if (allowMultiple) return "Pick as many as you like.";
  return showResultsBeforeVote
    ? "Pick one."
    : "Pick one. The results show once you’ve voted.";
};

export const VoteCard = ({ initial }: { initial: PollView }) => {
  /*
   * Seeded once from the server's render, then owned here. Not synced back from
   * the prop with an effect: the server pass is the starting point, and two
   * things move it afterwards — this voter's own tap, and a broadcast from
   * someone else's.
   *
   * THIS `useState` IS THE CACHE, and `ARCHITECTURE.md` §5 calling it "the
   * TanStack Query cache" was aspirational: the library was never installed,
   * because the tally is one value owned by one component with one writer per
   * source. Adding a query client at B4 to satisfy a sentence would buy a
   * provider, a hydration boundary and a second thing claiming this state.
   * Recorded in `decisions.md` rather than left as a silent divergence.
   */
  const [tally, setTally] = useState<Tally>(initial.tally);
  /*
   * One sequencer per mounted card, in a ref so a re-render does not hand out
   * fresh counters and make every in-flight response look like the newest.
   */
  const sequencer = useRef(createSequencer());
  /*
   * A SET, not one id. Taps are no longer serialised, so several can be in
   * flight at once — and with a single id the first reply cleared the pending
   * state for all of them, dropping `aria-busy` and announcing "Vote recorded."
   * while another vote was still sending.
   */
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [failure, setFailure] = useState<string | null>(null);

  const { poll } = initial;
  const voted = tally.mySelection.length > 0;
  const busy = pending.size > 0;

  /*
   * A VOTE CANNOT BE TAKEN BACK OR MOVED, decided 4 December 2026. UI-level by
   * choice: `cast_vote` still implements the deselect and the move, so B7's
   * second concurrency assertion — that 50 parallel CHANGES leave the total
   * untouched — still tests something the database really does. The honest
   * limit of that: this is a promise the screen keeps, not a rule the server
   * enforces, so a crafted Server Action call could still change a vote.
   *
   * TWO RULES, AND THE SECOND IS WHERE THE JUDGEMENT IS:
   *
   *   An answer already chosen is locked. That is the deselect, gone.
   *
   *   On a SINGLE-ANSWER poll, having voted locks every answer — tapping a
   *   different one would be a move.
   *
   *   On a PICK-ANY poll, the answers NOT chosen stay open, so more can still
   *   be added. Locking the whole ballot on the first tap would make "Pick as
   *   many as you like." a lie, and that instruction is the poll's own setting
   *   speaking. So selections here are additive: you may add, never remove.
   */
  const isLocked = (optionId: string): boolean =>
    tally.mySelection.includes(optionId) ||
    /*
     * `pending.size` as well as `voted`, and A7 removed exactly this gate for
     * good reasons that no longer apply. It refused a second tap while one was
     * in flight, which was wrong when the point was rapid toggling; with
     * toggling gone, a single-answer poll can only ever have one request, so
     * the gate is now what the rule means rather than something fighting it.
     *
     * It also narrows the one hole in the lock: two clicks inside a single
     * frame both read the same `tally` from their render's closure, so both can
     * pass the `voted` check. A7's per-option sequencer is still behind this to
     * drop whichever reply is superseded — its original scenario is gone, but
     * an accidental double-tap is not.
     */
    (!poll.allowMultiple && (voted || pending.size > 0));

  /*
   * THE BALLOT STAYS ON SCREEN, LOCKED — it is not replaced by `ResultBars`.
   *
   * Replacing it was the first attempt and it was wrong twice over. `voted`
   * comes from the OPTIMISTIC tally, so a tap swapped the card before the
   * server had answered — and on a results-hidden poll `resultsVisible` is
   * still false at that moment, so the card fell through to its closed-poll
   * empty state and read "Voting closed before anyone answered." on a poll that
   * was open and had just been voted in.
   *
   * Keeping the rows is also the better design, independently: they already
   * carry the count, the percentage and the bar, and they mark which answer is
   * yours. A locked row says "this is your answer and it is settled"; a
   * separate results list says only "here are the numbers".
   */

  /*
   * Other people's votes. Disabled on a closed poll: nothing can change it, so
   * a socket would hold a connection open against a shared project budget to
   * receive nothing.
   *
   * The status is deliberately unrendered for now — the connection indicator
   * is its own scope item, and a half-built one is worse than none.
   */
  const { status: connection, viewers } = usePollTally({
    pollId: poll.id,
    tally,
    setTally,
    enabled: poll.isOpen,
  });

  const endPending = (optionId: string) =>
    setPending((current) => {
      const next = new Set(current);
      next.delete(optionId);
      return next;
    });

  const tap = async (optionId: string) => {
    /*
     * NO `busy` GATE. A6 refused a second tap while one was in flight, which
     * made sense when the selection only moved on the server's reply. It is
     * wrong now: the selection has already moved, so there is nothing to wait
     * for — and refusing the second tap makes rapid toggling impossible, which
     * is the exact case the sequence numbers below exist to survive.
     */
    if (!poll.isOpen) return;
    /*
     * Cheap and first. The inputs are controlled, so a tap that gets here and
     * returns leaves the checkbox exactly as it was — no visual toggle that
     * then snaps back, which is what `disabled` would avoid at the cost of
     * moving focus off the control the person just used.
     */
    if (isLocked(optionId)) return;
    setFailure(null);
    setPending((current) => new Set(current).add(optionId));

    /*
     * THE KEY IS THE POLL WHEN ONLY ONE ANSWER IS ALLOWED, and the option only
     * when several are.
     *
     * Per-option numbering assumed taps on different answers cannot race
     * because they touch different rows. That holds for a pick-any poll, where
     * each answer is its own independent toggle. It is false for one-answer-
     * each, where a tap on B *moves* the vote off A: both taps write the same
     * single selection, so A's late reply was still "current" for key A and
     * overwrote the whole tally — flipping the UI back to the answer the voter
     * had just moved away from, which is the exact failure the sequencing is
     * here to prevent.
     */
    const key = poll.allowMultiple ? optionId : SINGLE_SELECTION;
    const issued = sequencer.current.issue(key);
    /*
     * Captured before the optimistic write, so a rollback restores what was on
     * screen rather than re-deriving it from state that has since moved on.
     */
    const before = tally;

    /*
     * ROLLS BACK ONLY THIS TAP, not the whole tally.
     *
     * Restoring the `before` snapshot wholesale discarded anything that landed
     * after it — on a pick-any poll a failure on one answer erased a later,
     * server-confirmed vote on another. For those, re-applying the tap is its
     * own inverse: it is a toggle, so it undoes this answer and leaves every
     * other alone.
     *
     * One-answer-each has no inverse to apply, because the tap replaced a
     * selection rather than toggling one — so there the snapshot is the only
     * answer available, and it is the right one: every older request is
     * superseded under the shared key above, so nothing else can have moved
     * state since.
     */
    const rollBack = () =>
      setTally((current) =>
        poll.allowMultiple
          ? applyTap(current, { optionId, allowMultiple: true })
          : before,
      );

    /*
     * THE SELECTION LANDS NOW. The recorded risk this answers is that a laggy
     * app loses the project's whole argument, so the voter's own action is
     * instant regardless of the round trip. The counts move with it only once
     * the tally is already visible — `applyTap` has no numbers to touch
     * otherwise, which is the compiler enforcing "do not reveal what they have
     * not earned".
     */
    setTally((current) =>
      applyTap(current, { optionId, allowMultiple: poll.allowMultiple }),
    );

    /*
     * CAUGHT, NOT LEFT TO REJECT. The action returns a value for everything it
     * decided; a transport failure — offline, a 500, a deploy mid-flight —
     * rejects instead. Unhandled, that leaves the control stuck in its pending
     * state with nothing saying why.
     */
    let result;
    try {
      result = await castVote({ pollId: poll.id, optionId });
    } catch {
      endPending(optionId);
      if (sequencer.current.isCurrent(key, issued)) {
        rollBack();
        setFailure(GENERIC_FAILURE);
      }
      return;
    }

    endPending(optionId);

    /*
     * A superseded response is dropped entirely — neither applied nor rolled
     * back. The voter has tapped again since, so the screen already reflects a
     * later intent than this reply knows about. Sequence numbers discard stale
     * RESPONSES; being safe against duplicate REQUESTS is the service's job.
     */
    if (!sequencer.current.isCurrent(key, issued)) return;

    if (!result.ok) {
      rollBack();
      setFailure(failureTextFor(result.error));
      return;
    }

    /*
     * NOT `setTally(result.data)`, which is what A7 wrote and what B4 left in
     * place. The response is authoritative about this voter's SELECTION and
     * about `resultsVisible`; it is not authoritative about the counts, which
     * a broadcast may already have moved past it. `applyVoteResponse` orders
     * the two by `version` — see the file for the race.
     */
    setTally((current) => applyVoteResponse(current, result.data));
  };

  const groupLabel = "poll-question";

  /*
   * Narrowed ONCE, here, rather than inside the map. The union's discriminant
   * cannot be read through a callback, so the alternative is either two copies
   * of the row markup or a lookup per row that undoes the typing's whole point.
   * A row either has its numbers or it has none.
   */
  const rows = tally.resultsVisible
    ? tally.options.map((option) => ({
        option,
        voteCount: option.voteCount,
        share: shareOf(option, tally.respondentCount),
      }))
    : tally.options.map((option) => ({
        option,
        voteCount: null,
        share: null,
      }));

  return (
    <div className="flex flex-col gap-4 rounded-card bg-card p-5 text-card-ink shadow-card">
      <h1 id={groupLabel} className="font-display text-xl" tabIndex={-1}>
        {poll.question}
      </h1>

      <p className="text-sm text-card-muted">
        {howLine({
          isOpen: poll.isOpen,
          allowMultiple: poll.allowMultiple,
          showResultsBeforeVote: poll.showResultsBeforeVote,
          voted,
        })}
      </p>

      {/*
        CLOSED BEATS EVERY CONNECTION STATE. A closed poll holds no
        subscription, so the hook reports `offline` — and showing "Offline"
        would blame the network for a poll that simply ended. The prototype
        makes the same choice in `paintConn`.
      */}
      {/*
        The pill and the viewer count on one row, as the prototype has them —
        `.side__state` holds both. They answer adjacent questions: whether the
        numbers are moving, and how many people are watching them move.
      */}
      <div className="flex flex-wrap items-center gap-3">
        <ConnectionPill state={poll.isOpen ? connection : "closed"} />
        <PresenceCount viewers={viewers} />
      </div>

      {poll.isOpen ? (
        <ol
          className="flex flex-col gap-2"
          /*
           * The question is the group's label. A radiogroup needs the role and
           * the label on the same element; a multi-answer list is just a list
           * of checkboxes and must NOT claim to be a radio group.
           */
          {...(poll.allowMultiple
            ? { "aria-label": "Answers" }
            : { role: "radiogroup", "aria-labelledby": groupLabel })}
          /*
           * While a vote is in flight. Not `disabled` on the inputs: disabling
           * the control a person just activated moves focus to the body, and
           * nothing puts it back — inside a radiogroup that costs a keyboard
           * voter their place in the group entirely. A second tap during the
           * wait is now ALLOWED and meaningful — the selection has already
           * moved, so rapid toggling is the case the sequence numbers survive
           * rather than something to prevent. `aria-busy` reports the request;
           * it does not gate it.
           */
          aria-busy={busy}
        >
          {rows.map(({ option, voteCount, share }) => {
            const mine = tally.mySelection.includes(option.id);
            const locked = isLocked(option.id);

            return (
              /*
               * `role="none"` under a radiogroup. A radiogroup's owned elements
               * must be radios, and an `li` in between exposes `listitem`,
               * which is an invalid parent/child pairing that can cost the
               * group its semantics. A checkbox list is a real list, so it
               * keeps them.
               */
              <li
                key={option.id}
                role={poll.allowMultiple ? undefined : "none"}
              >
                <label
                  className={`flex flex-col gap-1 rounded-control border border-card-rule px-3 py-2 ${
                    locked ? "cursor-default" : "cursor-pointer hover:bg-card-2"
                  } ${mine ? "border-accent-2 bg-accent/10" : ""} ${
                    pending.has(option.id) ? "opacity-60" : ""
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type={poll.allowMultiple ? "checkbox" : "radio"}
                      name="answer"
                      value={option.id}
                      checked={mine}
                      onChange={() => void tap(option.id)}
                      /*
                       * `aria-disabled` ON THE INPUT, not on the label, and the
                       * first version had it on the label — where assistive
                       * technology never reads it, because it announces the
                       * CONTROL's state. The lock was invisible to a screen
                       * reader while being obvious on screen.
                       *
                       * And `aria-disabled`, never `disabled`: a disabled
                       * control leaves the tab order, which on a locked
                       * pick-any poll would make the chosen answers — the ones
                       * carrying this voter's own result — unreachable by
                       * keyboard. This says "nothing to do here" without
                       * taking it away. Verified that arrow keys inside a
                       * locked radiogroup move focus without moving the
                       * selection.
                       */
                      aria-disabled={locked || undefined}
                      className="size-4 accent-accent-2"
                    />
                    <span className="flex-1 text-sm">{option.label}</span>
                    {/*
                      The numbers appear beside the answer only once this viewer
                      may see the tally — and when they may not, the counts are
                      not in this payload at all. Results default to hidden so a
                      running total cannot anchor a first vote.
                    */}
                    {share !== null && voteCount !== null && (
                      <ShareText voteCount={voteCount} share={share} />
                    )}
                  </div>

                  {share !== null && <ShareBar share={share} mine={mine} />}
                </label>
              </li>
            );
          })}
        </ol>
      ) : tally.resultsVisible && tally.respondentCount > 0 ? (
        /*
         * A closed poll is read-only, not disabled controls: there is nothing
         * to interact with, so it renders as results.
         */
        <ResultBars
          options={tally.options}
          respondentCount={tally.respondentCount}
          mySelection={tally.mySelection}
        />
      ) : (
        /*
         * Closed with nothing in it. Bars reading "0 votes · 0%" would be a
         * row of claims about an empty poll; §10 says no respondents means no
         * percentages.
         */
        <p className="text-sm text-card-muted">
          Voting closed before anyone answered.
        </p>
      )}

      {/*
        State transitions only — pending, recorded, failed. The tally is NOT
        announced: this page updates when anyone votes, so a polite region
        reading every change would read numbers aloud continuously.

        Silent while a failure is showing. "Vote recorded." beside an alert
        saying the vote did not send is two answers to one question, and the
        earlier vote it refers to is not the one the person just tried.
      */}
      <p role="status" aria-live="polite" className="min-h-4 text-xs">
        {failure !== null
          ? ""
          : busy
            ? "Sending your vote…"
            : voted
              ? "Vote recorded."
              : ""}
      </p>

      {failure !== null && (
        <p role="alert" className="text-xs text-error">
          {failure}
        </p>
      )}

      {/*
        The detail rows. The comp's side panel carries more of these — Voting,
        Copy the link — and arrives with the landing content at A8.
      */}
      {/*
        Shown for a closed poll even with nothing in it: "Voting / Closed …" is
        the one line that says what happened to it, and gating the block on
        there being votes hid exactly that case.
      */}
      {(!poll.isOpen ||
        tally.respondentCount > 0 ||
        tally.lastVoteAt !== null) && (
        <dl className="flex flex-col gap-1 border-t border-card-rule pt-4 text-xs text-card-muted">
          <div className="flex justify-between gap-3">
            <dt>Voting</dt>
            <dd>{closeLine(poll)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Answered</dt>
            <dd>
              {tally.respondentCount}{" "}
              {tally.respondentCount === 1 ? "person" : "people"}
            </dd>
          </div>
          {tally.lastVoteAt !== null && (
            <div className="flex justify-between gap-3">
              <dt>Last vote</dt>
              <dd>{utcTimeText(tally.lastVoteAt)}</dd>
            </div>
          )}
        </dl>
      )}

      {/*
        `!voted` as well: on a results-hidden poll the optimistic tap moves the
        selection and deliberately leaves every number alone, so
        `respondentCount` is still 0 while the voter is looking at their own
        answer. "No votes yet" there calls them a liar.
      */}
      {poll.isOpen && tally.respondentCount === 0 && !voted && (
        <p className="text-sm text-card-muted">
          No votes yet. Yours can be the first.
        </p>
      )}
    </div>
  );
};
