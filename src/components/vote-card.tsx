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

import { useState } from "react";
import { castVote } from "@/lib/actions/poll";
import { ResultBars, ShareBar, ShareText } from "@/components/result-bars";
import type { PollView, Tally } from "@/lib/schemas/poll";
import { shareOf, utcTimeText } from "@/lib/tally";

const GENERIC_FAILURE = "That vote didn’t send. Try again.";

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
  if (voted) return "Your vote is in. The numbers move as other people vote.";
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
   * the prop with an effect: the server pass is the starting point, and a vote
   * is the only thing that moves it until the subscription arrives at B4.
   */
  const [tally, setTally] = useState<Tally>(initial.tally);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const { poll } = initial;
  const voted = tally.mySelection.length > 0;
  const busy = pending !== null;

  const tap = async (optionId: string) => {
    if (!poll.isOpen || busy) return;
    setFailure(null);
    setPending(optionId);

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
      setPending(null);
      setFailure(GENERIC_FAILURE);
      return;
    }

    setPending(null);
    if (!result.ok) {
      setFailure(
        result.error === "poll-closed"
          ? "Voting has closed, so that vote wasn’t counted."
          : GENERIC_FAILURE,
      );
      return;
    }
    setTally(result.data);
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

      <p className="text-sm text-muted-ink">
        {howLine({
          isOpen: poll.isOpen,
          allowMultiple: poll.allowMultiple,
          showResultsBeforeVote: poll.showResultsBeforeVote,
          voted,
        })}
      </p>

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
           * voter their place in the group entirely. `tap` already refuses a
           * second vote while one is pending, and `checked` is controlled, so a
           * click during the wait changes nothing.
           */
          aria-busy={busy}
        >
          {rows.map(({ option, voteCount, share }) => {
            const mine = tally.mySelection.includes(option.id);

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
                  className={`flex cursor-pointer flex-col gap-1 rounded-control border border-rule px-3 py-2 hover:bg-paper-3/10 ${
                    mine ? "border-accent-2 bg-accent/10" : ""
                  } ${pending === option.id ? "opacity-60" : ""}`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type={poll.allowMultiple ? "checkbox" : "radio"}
                      name="answer"
                      value={option.id}
                      checked={mine}
                      onChange={() => void tap(option.id)}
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
        <p className="text-sm text-muted-ink">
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
      {(tally.respondentCount > 0 || tally.lastVoteAt !== null) && (
        <dl className="flex flex-col gap-1 border-t border-rule pt-4 text-xs text-muted-ink">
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

      {poll.isOpen && tally.respondentCount === 0 && (
        <p className="text-sm text-muted-ink">
          No votes yet. Yours can be the first.
        </p>
      )}
    </div>
  );
};
