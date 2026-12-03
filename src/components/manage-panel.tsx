"use client";

/*
 * The manage screen. The only route in the app that is client-rendered as a
 * ROUTE decision rather than because a component needs a hook.
 *
 * Its authorizing secret is `creator_token`, which lives in `localStorage`. No
 * Server Component can read that, so there is nothing for a server render to
 * decide on and the page cannot be gated where it is produced. The client reads
 * the token first — from the manage link, or from this browser's store — then
 * asks `getManageView` and renders what comes back.
 *
 * THE GATE IS THE SERVER'S. Everything here is a screen for an answer the
 * action already gave; holding no token means the data never arrives, rather
 * than arriving and being hidden.
 */

import Link from "next/link";
import QRCode from "react-qr-code";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { ManageSkeleton } from "@/components/manage-skeleton";
import { ResultBars } from "@/components/result-bars";
import {
  deletePoll as deletePollAction,
  getManageView,
  setPollOpen,
} from "@/lib/actions/poll";
import {
  creatorTokenFor,
  forgetCreatorToken,
  rememberCreatorToken,
} from "@/lib/creator";
import { closeLine, whenText } from "@/lib/format";
import type { ManageView } from "@/lib/schemas/poll";
import { utcTimeText, voteText } from "@/lib/tally";

/*
 * Five states, and the first is not "loading" by accident. `creatorTokenFor`
 * answers `undefined` while storage is unreachable — which is every render
 * before the effect runs, including the server's pass. Treating that as "no
 * token" would show the real creator the refusal screen and then contradict it
 * a tick later.
 */
type State =
  | { kind: "resolving" }
  | { kind: "refused" }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "ready"; view: ManageView; token: string };

const Shell = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-6 px-6 py-12">
    {children}
  </main>
);

/**
 * What to tell the creator when an action refuses.
 *
 * A refusal is not a transport failure, and "Try again" is wrong advice for
 * one: retrying a `forbidden` fails identically forever. These are the two
 * answers the server can give that this screen cannot fix by repeating itself.
 */
const refusalText = (error: "unknown-poll" | "forbidden" | string): string => {
  if (error === "unknown-poll") {
    return "This poll no longer exists. It may already have been deleted.";
  }
  if (error === "forbidden") {
    return "This browser no longer holds the key to manage this poll.";
  }
  return "That didn’t send. Try again.";
};

/*
 * HTML-escaped for the embed snippet's `title`, ampersand FIRST.
 *
 * Escaping only the quote left a question containing `&quot;` or `&amp;` to be
 * re-interpreted when the snippet was pasted into a page — the pasted title
 * would read something the creator never wrote. Order matters: escaping `"`
 * before `&` would double-escape the entity it just introduced.
 */
const escapeAttribute = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/**
 * The frame's starting height, derived from the option count.
 *
 * A FIXED 420 WAS WRONG FOR BOTH ENDS of the range: a two-answer poll kept a
 * third of the frame empty, and a ten-answer one scrolled from the moment it
 * loaded — the exact complaint auto-height exists to fix, present even for
 * publishers who opt into it, because this is the height before the first
 * message arrives.
 *
 * It matters MOST for the publisher who does not include the script, since for
 * them this number is the final answer.
 *
 * THE CONSTANTS ARE MEASURED, and my first guess was short by 50-100px. The
 * live embed reports 391px for a two-answer poll and 597px for a five-answer
 * one — about 69px per answer on a ~254px base, where the guessed `240 + 52n`
 * would have left both of them scrolling. Rounded UP to 70 and 260 on purpose:
 * too tall is a margin the host can live with, too short is a scrollbar they
 * complain about.
 */
const embedHeightFor = (optionCount: number): number => 260 + optionCount * 70;

/** A settings row: the label, and the value the creator chose when they made it. */
const SettingRow = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-4 border-b border-rule py-2 last:border-b-0">
    <dt className="text-sm text-muted-ink">{label}</dt>
    <dd className="text-sm">{value}</dd>
  </div>
);

export const ManagePanel = ({ slug }: { slug: string }) => {
  const [state, setState] = useState<State>({ kind: "resolving" });
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /*
   * READ ONCE, LAZILY, not assigned from inside the effect — which is a
   * synchronous setState that cascades a render for a value that never changes.
   *
   * The initializer runs during render, where `window` is absent on the server
   * and present in the browser. That is safe here because the server pass can
   * only ever render the "resolving" screen, which uses no origin, so the first
   * client render matches the HTML it is hydrating.
   */
  const [origin] = useState(() =>
    typeof window === "undefined" ? "" : window.location.origin,
  );

  useEffect(() => {
    let current = true;

    /*
     * FINDING THE TOKEN AND ASKING THE SERVER ARE ONE SEQUENCE, so they live in
     * one callback rather than half in the effect body. Splitting them put a
     * synchronous `setState` in that body — a cascading render for a decision
     * that belongs to the same asynchronous flow, and the thing
     * `react-hooks/set-state-in-effect` exists to catch.
     */
    const resolve = async () => {
      /*
       * THE LINK'S KEY IS READ FROM `location`, not from `useSearchParams`.
       * That hook resolves during the server pass as well, which would put the
       * token into the server-rendered HTML of a page built so the token never
       * has to be there. Read here, it exists only in the browser.
       */
      /*
       * An empty `key=` is NO key, not a token of "". A truncated manage link
       * would otherwise send `""` to the server, be refused, and show the real
       * creator the managed-from-another-browser screen while their own working
       * token sat unread in storage.
       */
      const raw = new URLSearchParams(window.location.search).get("key");
      const fromLink = raw === null || raw === "" ? null : raw;

      const token = fromLink ?? creatorTokenFor(slug);
      /*
       * `undefined` means storage was not reachable, which is not an answer —
       * so nothing is rendered but the resolving screen. Treating it as "no
       * token" would show the real creator the refusal and then contradict it.
       */
      if (token === undefined) return;
      if (token === null) {
        if (current) setState({ kind: "refused" });
        return;
      }

      let result;
      try {
        result = await getManageView({ slug, creatorToken: token });
      } catch {
        if (current) setState({ kind: "failed" });
        return;
      }
      if (!current) return;

      if (result.ok) {
        /*
         * PERSISTED ONLY NOW, after the server has confirmed the token works.
         * Storing it on arrival meant any `?key=<some uuid>` link overwrote the
         * genuine token for that slug — so a stranger could send the creator a
         * link to their own poll and cost them the ability to manage it, with
         * the refusal screen as the only symptom.
         *
         * This is what makes a manage link work on a second device: the link
         * carries the token once, and the device keeps it only once it is
         * known to be real.
         */
        if (fromLink !== null) rememberCreatorToken(slug, fromLink);
        setState({ kind: "ready", view: result.data, token });
        return;
      }
      /*
       * `unknown-poll` and `forbidden` are different screens. A poll that was
       * deleted is gone for its creator too, and telling them they lack
       * permission would suggest it is still out there somewhere.
       */
      setState({
        kind: result.error === "unknown-poll" ? "missing" : "refused",
      });
    };
    void resolve();

    // Guards a response that lands after a navigation away from this slug.
    return () => {
      current = false;
    };
  }, [slug]);

  if (state.kind === "resolving") {
    /*
     * The shape of what is coming, rather than a line of text that is then
     * replaced by a panel of bars. This route cannot be server-rendered —
     * `creator_token` is in `localStorage` — so this gap is real and is the one
     * place in the app with a layout shift to prevent. The announcement is
     * still here, inside the skeleton, because a skeleton says nothing to a
     * screen reader.
     */
    return (
      <Shell>
        <ManageSkeleton />
      </Shell>
    );
  }

  if (state.kind === "missing") {
    return (
      <Shell>
        <h1 className="font-display text-3xl text-ink">This poll is gone</h1>
        <p className="max-w-prose text-ink-2">
          It was deleted, so the link no longer works for anyone. There is no
          undo, and nothing left to manage.
        </p>
        <Link
          href="/"
          className="self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
        >
          Make a new poll
        </Link>
      </Shell>
    );
  }

  if (state.kind === "refused") {
    return (
      <Shell>
        <h1 className="max-w-2xl font-display text-4xl text-ink">
          This poll is managed from another browser
        </h1>
        <p className="text-lg text-ink-2">
          {origin === "" ? `/p/${slug}` : `${origin}/p/${slug}`}
        </p>
        <p className="max-w-prose text-ink-2">
          Only the browser that made a poll, or someone holding its manage link,
          can close or delete it. You can still vote.
        </p>
        {/*
          No Close or Delete control anywhere on this branch — not present and
          disabled. The page knows before it draws them, so drawing them would
          be an invitation it has already refused.
        */}
        <Link
          href={`/p/${slug}`}
          className="self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
        >
          Open the poll
        </Link>
      </Shell>
    );
  }

  if (state.kind === "failed") {
    return (
      <Shell>
        <h1 className="font-display text-3xl text-ink">
          That didn’t load. Try again.
        </h1>
        <p className="max-w-prose text-ink-2">
          The poll is fine — this screen could not reach the server. Reloading
          usually settles it.
        </p>
        <Link
          href={`/p/${slug}`}
          className="self-start rounded-pill border border-rule px-5 py-2 hover:bg-paper-2"
        >
          Open the poll instead
        </Link>
      </Shell>
    );
  }

  if (deleted) {
    return (
      <Shell>
        <h1 className="font-display text-3xl text-ink">Poll deleted</h1>
        <p className="max-w-prose text-ink-2">
          The poll and its votes are gone, and the link now 404s for everyone.
        </p>
        <Link
          href="/"
          className="self-start rounded-pill bg-accent px-5 py-2 font-medium text-accent-ink hover:bg-accent-2"
        >
          Make a new poll
        </Link>
      </Shell>
    );
  }

  const { view, token } = state;
  const { poll } = view;
  const pollUrl = `${origin}/p/${poll.slug}`;
  const manageUrl = `${pollUrl}/manage?key=${token}`;
  /*
   * No `frameborder`, no `scrolling` — both obsolete, and `scrolling="no"`
   * would turn the fallback for a too-short frame from "scroll" into "clip".
   * The `style` carries the border instead, as the plan specifies.
   */
  const embedFrame = `<iframe src="${origin}/embed/${poll.slug}" width="100%" height="${embedHeightFor(view.options.length)}" style="border:0" title="${escapeAttribute(poll.question)}"></iframe>`;
  /*
   * The optional second line. Offered as ONE snippet rather than two copy
   * buttons: a publisher who copies the frame and misses the script gets a
   * working poll that scrolls, which is the designed fallback — but a
   * publisher who wanted auto-height and did not notice there was a second
   * thing to copy just thinks it is broken.
   */
  const embedSnippet = `${embedFrame}\n<script src="${origin}/embed.js" async></script>`;

  const toggleOpen = async () => {
    setActionError(null);
    setBusy(true);
    let result;
    try {
      result = await setPollOpen({
        slug: poll.slug,
        creatorToken: token,
        isOpen: !poll.isOpen,
      });
    } catch {
      setBusy(false);
      setActionError("That didn’t send. Try again.");
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setActionError(refusalText(result.error));
      return;
    }
    // The server's row, not a guess: reopening also clears a spent close time.
    setState({ kind: "ready", view: { ...view, poll: result.data }, token });
  };

  const remove = async () => {
    setActionError(null);
    setBusy(true);
    let result;
    try {
      result = await deletePollAction({ slug: poll.slug, creatorToken: token });
    } catch {
      setBusy(false);
      setActionError("That didn’t send. Try again.");
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setActionError(refusalText(result.error));
      return;
    }
    /*
     * The token is dead the moment the poll is: the slug will never resolve
     * again, so keeping it is keeping a secret for something that cannot be
     * managed. `creator.ts` has `forgetCreatorToken` for exactly this.
     */
    forgetCreatorToken(poll.slug);
    setDeleted(true);
  };

  return (
    <Shell>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-3xl text-ink">{poll.question}</h1>
          <p className="text-ink-2">
            {poll.isOpen ? "Open for voting" : "Voting has closed"}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void toggleOpen()}
          disabled={busy}
          className="rounded-pill border border-rule px-5 py-2 hover:bg-paper-2 disabled:opacity-60"
        >
          {poll.isOpen ? "Close voting" : "Reopen voting"}
        </button>
      </div>

      {actionError !== null && (
        <p role="alert" className="text-sm text-error-on-paper">
          {actionError}
        </p>
      )}

      <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <section className="flex flex-col gap-4 rounded-card bg-card p-5 text-card-ink shadow-card">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-lg">Results</h2>
            <p className="text-sm text-card-muted">
              {view.respondentCount}{" "}
              {view.respondentCount === 1 ? "person" : "people"} answered
            </p>
          </div>

          <p className="font-display text-4xl">
            {voteText(view.options.reduce((sum, o) => sum + o.voteCount, 0))}
          </p>

          {view.respondentCount === 0 ? (
            <p className="text-sm text-card-muted">
              No votes yet. Share the link to get the room going.
            </p>
          ) : (
            <ResultBars
              options={view.options}
              respondentCount={view.respondentCount}
              /*
               * Empty: this screen is about the poll, not about the creator's
               * place in it, so no row is marked "Your vote" even if they voted.
               */
              mySelection={[]}
            />
          )}

          {view.lastVoteAt !== null && (
            <p className="text-xs text-card-muted">
              Last vote {utcTimeText(view.lastVoteAt)}
            </p>
          )}
        </section>

        <div className="flex flex-col gap-6">
          <section className="flex flex-col items-start gap-3 rounded-card bg-paper-2 p-4">
            <h2 className="sr-only">Share the poll</h2>
            {/*
              The QR is decoration beside the link, not the only way to get it —
              it carries no information the text below does not, so it is hidden
              from assistive technology rather than given a label that would
              read out a URL twice.
            */}
            <div aria-hidden className="rounded-control bg-white p-2">
              <QRCode value={pollUrl} size={128} />
            </div>
            <p className="font-display text-xl break-all">{poll.slug}</p>
            <CopyButton
              value={pollUrl}
              label="Copy the link"
              tone="loud"
              copiedLabel="Link copied"
            />
            <Link href={`/p/${poll.slug}`} className="text-sm underline">
              Open the voting page
            </Link>
          </section>

          <section className="flex flex-col items-start gap-2">
            <h2 className="font-display text-lg text-ink">
              Keep the manage link
            </h2>
            <p className="text-sm text-ink-2">
              Only this browser can manage the poll. Save this link to manage it
              from anywhere else.
            </p>
            {/*
              Shown in full, because the creator has to be able to save it by
              hand when the clipboard is unavailable. It carries the token: §7
              accepts that anyone it is forwarded to can also delete the poll,
              which is the trade for managing from a second device.
            */}
            <code className="w-full rounded-control bg-paper-2 px-2 py-1 text-xs break-all">
              {manageUrl}
            </code>
            <CopyButton
              value={manageUrl}
              label="Copy the manage link"
              copiedLabel="Manage link copied"
            />
          </section>

          <section className="flex flex-col items-start gap-2">
            <h2 className="font-display text-lg text-ink">Embed it</h2>
            <p className="text-sm text-ink-2">
              Paste this into your own page. Readers vote inside it; they cannot
              manage, close, or delete the poll.
            </p>
            <code className="w-full rounded-control bg-paper-2 px-2 py-1 text-xs break-all">
              {embedSnippet}
            </code>
            <CopyButton
              value={embedSnippet}
              label="Copy the embed code"
              copiedLabel="Embed code copied"
            />
          </section>

          <section>
            <h2 className="mb-1 font-display text-lg text-ink">Settings</h2>
            {/*
              READ-ONLY, every row. A poll is immutable once made: changing the
              question or the answers under people who have already voted would
              make their votes mean something they did not choose.
            */}
            <dl>
              <SettingRow
                label="Answers each"
                value={poll.allowMultiple ? "Any number" : "One"}
              />
              <SettingRow
                label="Results before voting"
                value={poll.showResultsBeforeVote ? "Shown" : "Hidden"}
              />
              <SettingRow label="Voting" value={closeLine(poll, "creator")} />
              <SettingRow label="Made" value={whenText(poll.createdAt)} />
            </dl>
          </section>
        </div>
      </div>

      <hr className="border-rule" />

      <section className="flex flex-col items-start gap-3">
        <p className="max-w-prose text-sm text-ink-2">
          Deleting removes the poll and its{" "}
          {voteText(view.options.reduce((sum, o) => sum + o.voteCount, 0))}. The
          link stops working for everyone.
        </p>

        {confirmingDelete ? (
          /*
           * A second deliberate act, not a `confirm()`. There is no undo and no
           * soft delete, so the design puts the consequence in words and makes
           * the destructive button the one you did not already press.
           */
          <div
            role="group"
            aria-label="Confirm deleting the poll"
            className="flex flex-wrap items-center gap-3"
          >
            <p className="text-sm text-ink">
              Delete it permanently? This cannot be undone.
            </p>
            <button
              type="button"
              onClick={() => void remove()}
              disabled={busy}
              className="rounded-pill bg-error px-5 py-2 font-medium text-paper hover:opacity-90 disabled:opacity-60"
            >
              Yes, delete the poll
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              className="rounded-pill border border-rule px-5 py-2 hover:bg-paper-2"
            >
              Keep it
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="rounded-pill border border-error-on-paper px-5 py-2 text-error-on-paper hover:bg-error-on-paper/10"
          >
            Delete poll
          </button>
        )}
      </section>
    </Shell>
  );
};
