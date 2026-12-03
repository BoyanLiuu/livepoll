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

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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

/*
 * `navigator.onLine` as an external store. Module scope, so the subscribe
 * function is referentially stable — passing a fresh closure would make
 * `useSyncExternalStore` resubscribe on every render.
 */
const subscribeToOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

const isOnline = () => window.navigator.onLine;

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
}): { status: RealtimeStatus; viewers: number } => {
  const [channelStatus, setChannelStatus] =
    useState<RealtimeStatus>("connecting");

  /*
   * How many browsers have this poll open, from Supabase Presence on the
   * channel that already exists — no table, no migration, no second
   * connection.
   *
   * ZERO MEANS "NOT KNOWN YET", not "nobody". Presence arrives after
   * `SUBSCRIBED`, and a count of zero is impossible once it has: this browser
   * is always in it. So the component renders nothing until it is at least 1,
   * rather than flashing "Only you have this open" on every page load before
   * the real number lands.
   */
  const [viewers, setViewers] = useState(0);

  /*
   * THE BROWSER KNOWS BEFORE THE SOCKET DOES, measured rather than assumed.
   * Dropping the link for eight seconds produced no channel state change at
   * all — supabase-js heartbeats about every thirty — so the pill read "Live"
   * through an outage and nothing refetched when it came back. `online` and
   * `offline` fire immediately and cost nothing, and the approved prototype
   * reads `navigator.onLine` for exactly this reason.
   *
   * `useSyncExternalStore` rather than state plus an effect: `navigator.onLine`
   * IS an external store, and reading it into state in an effect is both the
   * long way round and a `set-state-in-effect` lint error. The third argument
   * is the server snapshot — this component renders on the server, where there
   * is no navigator, and `true` is the only answer that does not flash the
   * wrong state into the pill on every page load.
   */
  const online = useSyncExternalStore(subscribeToOnline, isOnline, () => true);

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

    /*
     * ONE REFETCH, TWO CALLERS: a message that withheld counts, and every
     * `SUBSCRIBED`. They want identical behaviour — ask the server, keep the
     * local selection, refuse an answer older than the screen — and writing it
     * twice is how the second copy drifts.
     *
     * `reason` is for the log only: the difference between "the poll hides its
     * results" and "the link came back" matters when reading a console after a
     * demo and nowhere else.
     */
    const refetch = (reason: "withheld-counts" | "subscribed") => {
      const issued = sequencer.current.issue(REFETCH_KEY);

      void getTally({ pollId })
        .then((result) => {
          if (!sequencer.current.isCurrent(REFETCH_KEY, issued)) return;
          if (!result.ok) {
            console.warn("[livepoll] tally refetch refused", {
              pollId,
              reason,
              error: result.error,
            });
            return;
          }

          /*
           * COUNTS FROM THE SERVER, SELECTION FROM HERE, and only if this
           * answer is not older than the screen.
           *
           * The selection half: an earlier version applied `result.data` whole
           * under a comment claiming the selection would be "the same answer"
           * — false precisely when it matters, because a vote in flight means
           * the server has not seen the tap yet.
           *
           * The version half: this request's own sequencer orders refetches
           * against each other and knows nothing about broadcasts, so a
           * refetch overtaken by a newer message would set `version` backwards
           * and get the NEXT message discarded too.
           */
          const merged = applyRefetch(
            latest.current,
            result.data,
            latest.current.mySelection,
          );
          if (merged !== null) apply.current(merged);
        })
        .catch((error: unknown) => {
          /*
           * A transport failure — on a `subscribed` refetch the likely case
           * rather than the unlikely one, since the link just came back and
           * may go again. Logged and dropped: the next `SUBSCRIBED` refetches,
           * and an alert about a stale tally during network trouble is noise
           * exactly when the screen is least useful.
           */
          console.warn("[livepoll] tally refetch failed", {
            pollId,
            reason,
            error,
          });
        });
    };

    /*
     * THE CHANNEL IS BOUND BEFORE ANY HANDLER IS REGISTERED, and that is not
     * style. Both the presence handler and the subscribe callback below call
     * `channel.presenceState()` and `channel.track()` — so with the whole thing
     * written as one chained expression, `channel` is still in its temporal
     * dead zone while `.subscribe()` runs. Any callback supabase-js invokes
     * SYNCHRONOUSLY from there — a `CHANNEL_ERROR` on a socket that is already
     * gone is the realistic one — throws `Cannot access 'channel' before
     * initialization`, inside the effect, which costs the subscription
     * entirely. It works whenever the join round-trips, which is why it tested
     * clean; splitting the statement removes the hazard rather than relying on
     * the timing.
     */
    const channel = supabaseBrowser().channel(`poll:${pollId}`, {
      /*
       * PRESENCE NEEDS NO KEY FROM US. Left to default, supabase-js generates
       * one per channel instance — per TAB — so two tabs of the same poll count
       * twice, which matches the copy: "have this open" is about windows, not
       * people. Keying on the voter would be the other reading, and it is not
       * available anyway: `voter_token` is `httpOnly` and the browser cannot
       * read it.
       */
      config: { presence: {} },
    });

    channel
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

        /*
         * The one message path that costs a round trip: this viewer may see
         * counts and the message deliberately carried none, because the poll
         * hides its results and the topic is public.
         */
        if (result.needsRefetch) refetch("withheld-counts");
      })
      /*
       * `sync` ONLY, not `join` and `leave` as well. All three fire for the
       * same change and `presenceState()` is the full picture after any of
       * them, so handling the other two would recount the same event twice
       * more for nothing.
       */
      .on("presence", { event: "sync" }, () => {
        setViewers(Object.keys(channel.presenceState()).length);
      })
      .subscribe((state) => {
        console.info("[livepoll] channel", { pollId, state });
        switch (state) {
          case "SUBSCRIBED":
            setChannelStatus("live");
            /*
             * B6: REFETCH TRUTH, DO NOT REPLAY WHAT WAS MISSED.
             *
             * A subscription delivers nothing from before it existed and there
             * is no log to catch up on, so the only way back to correct is to
             * ask. §6: recover with 0 votes lost and 0 counted twice, by
             * refetching rather than replaying.
             *
             * ON EVERY `SUBSCRIBED`, INCLUDING THE FIRST, and that is not
             * waste. The page was server-rendered at T0 and the channel goes
             * live at T1; a vote in between is missed by both — the render was
             * too early to see it and the subscription too late. The initial
             * subscribe has exactly the hole a reconnect has, so it gets the
             * same answer.
             *
             * The cost is one `getTally` per page load, which the version
             * ordering makes cheap to absorb: if nothing moved it comes back
             * at the same version and changes nothing on screen.
             */
            refetch("subscribed");
            /*
             * ANNOUNCE OURSELVES, and only after `SUBSCRIBED` — `track` before
             * the channel has joined is dropped, which reads as presence
             * working for everyone except the person who just arrived.
             *
             * An empty payload deliberately: presence can carry state, and
             * anything put here would be published to every other viewer of a
             * public channel. The count is the whole feature, so the count is
             * all that travels.
             */
            void channel.track({});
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

    /*
     * `online` IS IN THIS EFFECT'S DEPENDENCIES, and that is the whole
     * recovery mechanism. Coming back online tears the channel down and
     * rejoins, which produces a fresh `SUBSCRIBED` — and `SUBSCRIBED`
     * refetches. The rejoin is therefore deterministic rather than waiting on
     * supabase-js to notice: a measured eight-second drop produced no channel
     * event at all, so a voter who lost wifi in a lift would otherwise come
     * back to a tally frozen at whatever it said when they went in, under a
     * pill still claiming "Live".
     *
     * AN EARLIER VERSION ALSO REFETCHED HERE, on `online` being true. It made
     * recovery fractionally faster and cost a wasted round trip on every page
     * load — measured at three POSTs per load against one — for a case that
     * cannot arise on a first mount, since nothing has dropped yet. Removed:
     * one refetch per subscribe is what the step specifies, and the rejoin is
     * what makes that enough.
     */

    return () => {
      /*
       * `removeChannel`, not `unsubscribe`. The latter leaves the channel
       * registered on the client, so a remount — which React's development
       * double-invoke does on every mount — joins a second channel for the
       * same topic and both receive every message.
       */
      /*
       * `removeChannel` untracks presence as part of tearing the channel down,
       * so there is no separate `untrack` here — and a leftover `untrack` on an
       * already-removed channel is a rejected promise nothing awaits.
       */
      void supabaseBrowser().removeChannel(channel);
    };
  }, [pollId, enabled, online]);

  /*
   * DERIVED, in priority order.
   *
   * A closed poll holds no channel, so it reports `offline` rather than
   * keeping whatever the channel last said on its way down — the card turns
   * that into "Closed", because blaming the network for a poll that ended
   * would be a lie.
   *
   * THE BROWSER'S OPINION OUTRANKS THE CHANNEL'S. If the browser says it is
   * offline then it is, whatever the socket has not noticed yet — and the
   * honest word for a `SUBSCRIBED` channel with no network under it is not
   * "Live".
   */
  const status: RealtimeStatus = !enabled
    ? "offline"
    : !online
      ? "offline"
      : channelStatus;

  /*
   * Viewers is reported as 0 whenever the channel is not live, so a closed poll
   * or a dropped link does not leave a stale count on screen claiming people
   * are watching something that stopped updating.
   */
  return { status, viewers: status === "live" ? viewers : 0 };
};
