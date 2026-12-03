"use client";

/*
 * The subscription. One topic, `poll:<id>`, and the only thing in the app that
 * listens to anything.
 *
 * THE TRANSPORT IS BROADCAST, NOT `postgres_changes` (`decisions.md`,
 * 2026-12-02). That is why the first argument below is a topic string we chose
 * rather than a `{ schema, table, filter }` object — and it is why there is no
 * `schema: "livepoll"` here to get wrong. The old trap was real: the default is
 * `public`, so a missing schema subscribes to one this app does not own and
 * reports `SUBSCRIBED` anyway.
 *
 * WHAT THIS DOES NOT DO: refetch on reconnect. That is B6, and it is the
 * correctness fix for a dropped link — truth refetched rather than a missed
 * message replayed. `status` is returned now so B6 and the connection
 * indicator have it, and so the gap is visible rather than forgotten.
 */

import { useEffect, useRef, useState } from "react";
import { getTally } from "@/lib/actions/poll";
import {
  applyRefetch,
  applyTallyMessage,
  tallyMessageSchema,
} from "@/lib/realtime/tally-message";
import type { Tally } from "@/lib/schemas/poll";
import { createSequencer } from "@/lib/sequence";
import { supabaseBrowser } from "@/lib/supabase/client";

/** What the connection indicator renders. `live` means messages can arrive. */
export type RealtimeStatus = "connecting" | "live" | "reconnecting" | "offline";

const REFETCH_KEY = "tally-refetch";

export const usePollTally = ({
  pollId,
  tally,
  setTally,
  enabled = true,
}: {
  pollId: string;
  /** The tally on screen. Read through a ref, never subscribed to. */
  tally: Tally;
  setTally: (next: Tally) => void;
  /**
   * False for a closed poll: nothing can change, so a socket would be a
   * connection against a shared budget held open to receive nothing.
   */
  enabled?: boolean;
}): RealtimeStatus => {
  const [channelStatus, setChannelStatus] =
    useState<RealtimeStatus>("connecting");

  /*
   * REFS, NOT DEPENDENCIES, and this is the whole reason the hook takes the
   * tally rather than owning it. A message handler that closed over `tally`
   * would need `tally` in the effect's dependency list — so every patch would
   * tear down the channel and open a new one, which costs a connection, a
   * rejoin against the 100-joins/second cap, and every message in between.
   */
  const latest = useRef(tally);
  const apply = useRef(setTally);

  /*
   * Synced in an effect rather than written during render. Assigning
   * `latest.current` in the render body is the usual `useLatest` shorthand and
   * the React compiler rejects it — a ref write during render makes the
   * render impure and is unsafe once renders can be replayed. After commit is
   * soon enough: a message can only arrive from the socket, which is itself
   * set up in an effect.
   */
  useEffect(() => {
    latest.current = tally;
    apply.current = setTally;
  }, [tally, setTally]);

  /*
   * One sequencer for refetches. A refetch is a round trip, so a second
   * broadcast can land while the first's reply is still in the air — and
   * applying the older reply afterwards would put a stale tally on screen that
   * nothing would correct until the next vote. Same mechanism A7 used for
   * votes, same reason.
   */
  const sequencer = useRef(createSequencer());

  useEffect(() => {
    /*
     * No `setStatus` here. Setting state synchronously inside an effect
     * triggers a second render pass before paint, and the value is derivable:
     * a closed poll is `offline` because it has no channel, which the return
     * below says once instead of storing.
     */
    if (!enabled) return;

    const channel = supabaseBrowser()
      .channel(`poll:${pollId}`)
      .on("broadcast", { event: "tally" }, ({ payload }) => {
        /*
         * PARSED BEFORE IT IS BELIEVED. A public topic is publishable as well
         * as subscribable by anyone holding the key, so this is untrusted
         * input. A bad message is dropped and logged, never applied — the
         * screen keeps the last good tally, which is a better answer than a
         * rewritten one.
         */
        const parsed = tallyMessageSchema.safeParse(payload);
        if (!parsed.success) {
          console.warn("[livepoll] dropped an unparseable tally message", {
            pollId,
            issues: parsed.error.issues,
          });
          return;
        }

        /*
         * The topic is per poll, so this should be impossible — and it is
         * cheap to refuse rather than to reason about. A message for another
         * poll patched into this one would be silent and total.
         */
        if (parsed.data.pollId !== pollId) {
          console.warn("[livepoll] dropped a tally message for another poll", {
            expected: pollId,
            received: parsed.data.pollId,
          });
          return;
        }

        const result = applyTallyMessage(latest.current, parsed.data);

        /*
         * NOT NEWER. Routine rather than exceptional: one vote fires both
         * triggers, so two identical messages arrive per vote and the second
         * is a duplicate — and the voter's own response may already have
         * carried this version. Discarded without a log, because logging the
         * normal case is how a console stops being readable.
         */
        if (!result.applied) return;

        apply.current(result.tally);

        if (!result.needsRefetch) return;

        /*
         * The one path that costs a round trip: this viewer may see counts and
         * the message deliberately carried none, because the poll hides its
         * results and the topic is public. `getTally` decides again, on the
         * server, that they have earned them.
         */
        const issued = sequencer.current.issue(REFETCH_KEY);
        void getTally({ pollId })
          .then((result) => {
            if (!sequencer.current.isCurrent(REFETCH_KEY, issued)) return;
            if (!result.ok) {
              console.warn("[livepoll] tally refetch refused", {
                pollId,
                error: result.error,
              });
              return;
            }
            /*
             * COUNTS FROM THE SERVER, SELECTION FROM HERE, and only if this
             * answer is not older than the screen.
             *
             * The selection half: an earlier version applied `result.data`
             * whole under a comment claiming the selection would be "the same
             * answer" — false precisely when it matters, because a vote in
             * flight means the server has not seen the tap yet.
             *
             * The version half: this request's own sequencer orders refetches
             * against each other and knows nothing about broadcasts, so a
             * refetch overtaken by a newer message would set `version`
             * backwards and get the NEXT message discarded too.
             */
            const merged = applyRefetch(
              latest.current,
              result.data,
              latest.current.mySelection,
            );
            if (merged !== null) apply.current(merged);
          })
          .catch((error: unknown) => {
            // A transport failure. Logged, not surfaced: the tally on screen is
            // merely a moment stale, and an alert about it would be noise
            // during exactly the network trouble B6 handles properly.
            console.warn("[livepoll] tally refetch failed", { pollId, error });
          });
      })
      .subscribe((state) => {
        console.info("[livepoll] channel", { pollId, state });
        switch (state) {
          case "SUBSCRIBED":
            setChannelStatus("live");
            break;
          case "CHANNEL_ERROR":
          case "TIMED_OUT":
            setChannelStatus("reconnecting");
            break;
          case "CLOSED":
            setChannelStatus("offline");
            break;
          default:
            setChannelStatus("connecting");
        }
      });

    return () => {
      /*
       * `removeChannel`, not `unsubscribe`. The latter leaves the channel
       * registered on the client, so a remount — which React's development
       * double-invoke does on every mount — joins a second channel for the
       * same topic and both receive every message.
       */
      void supabaseBrowser().removeChannel(channel);
    };
  }, [pollId, enabled]);

  /*
   * DERIVED, so a poll that closes mid-session reports `offline` immediately
   * rather than keeping whatever the channel last said on its way down.
   */
  return enabled ? channelStatus : "offline";
};
