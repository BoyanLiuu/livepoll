/*
 * The vote page. A server shell: it reads through the service before first
 * paint, so the question, the answers and this voter's own selection are in the
 * HTML rather than arriving after a spinner. Watching a number move is the
 * product, and it has to be there to move.
 *
 * NOTHING HERE MAY BE CACHED ACROSS VOTERS. Two parts of this response are
 * private to the request — which answers are the viewer's, and whether the
 * tally is visible to them at all — so a cached first response would hand one
 * voter's selections to everyone after them. It reads per request, which is why
 * Cache Components is off app-wide.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ManageLink } from "@/components/manage-link";
import { VoteCard } from "@/components/vote-card";
import { getPollView } from "@/lib/services/poll";
import { readVoterToken } from "@/lib/voter";

/*
 * The question as the document title. Without this every poll's tab read
 * "Livepoll" from the root layout, so a creator with three polls open could not
 * tell them apart — and a shared link previewed as the app's name rather than
 * the thing being asked.
 *
 * Reads through the same service as the page. That is a second read per request
 * on a route that is already dynamic; the in-memory store makes it free today
 * and at B3 it is one more indexed lookup by slug.
 */
export const generateMetadata = async ({
  params,
}: PageProps<"/p/[slug]">): Promise<Metadata> => {
  const { slug } = await params;
  const view = await getPollView(slug, "");
  if (view === null) return { title: "Poll not found" };
  return {
    title: view.poll.question,
    /*
     * The tally is per-viewer and the question is not, so only the question is
     * safe to put in a description a crawler or a link preview will cache.
     */
    description: "Vote and watch the results move.",
  };
};

export default async function VotePage({ params }: PageProps<"/p/[slug]">) {
  const { slug } = await params;

  /*
   * Read, never mint. Next cannot set a cookie during a render, and a browser
   * with no token has cast no votes — so "no token" means "no selection to show
   * back", which is the right answer rather than a missing one. The token is
   * minted on a first vote, inside the action.
   */
  const voterToken = await readVoterToken();
  const view = await getPollView(slug, voterToken ?? "");

  // A deleted poll's slug stops resolving. There is no undo, so this is final.
  if (view === null) notFound();

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <VoteCard initial={view} />
      {/*
        Only renders for the browser holding this poll's token, and decides
        that in the browser — the server cannot read `localStorage`, and asking
        it would mean sending the token to a page every voter loads.
      */}
      <ManageLink slug={slug} />
    </main>
  );
}
