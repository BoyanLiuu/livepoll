"use client";

/*
 * The way into the manage screen, shown only to a browser that can actually
 * use it.
 *
 * Without this the whole manage view — QR, embed snippet, close, reopen,
 * delete — was reachable only by typing a URL nothing had told anyone about.
 * The comp puts this on the vote page for exactly that reason: the creator's
 * route back to their own poll is the poll.
 *
 * NEVER ON THE EMBED. `/embed/[slug]` is read-and-vote only, and a manage link
 * inside someone else's page would be an invitation to manage a poll from a
 * document we do not control.
 */

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { creatorTokenFor } from "@/lib/creator";

/* Storage does not change under this component, so there is nothing to watch. */
const noSubscription = () => () => {};

export const ManageLink = ({ slug }: { slug: string }) => {
  /*
   * `useSyncExternalStore` rather than an effect, because this reads an
   * external store with two different answers on the two sides of hydration.
   *
   * The server has no `localStorage`, so its snapshot is "no token" and the
   * HTML carries no link. Reading it in a lazy `useState` initializer instead
   * would answer "token" on the client's first render and mismatch the HTML it
   * was hydrating; reading it in an effect means a `setState` in an effect body
   * for a value that never changes. This hook is the one built for the case —
   * React takes the server snapshot through hydration and then re-renders.
   */
  const held = useSyncExternalStore(
    noSubscription,
    () => {
      const token = creatorTokenFor(slug);
      return token !== null && token !== undefined;
    },
    () => false,
  );

  if (!held) return null;

  return (
    <p className="text-sm text-muted-ink">
      You made this poll in this browser.{" "}
      <Link href={`/p/${slug}/manage`} className="underline hover:text-ink">
        Manage it
      </Link>
    </p>
  );
};
