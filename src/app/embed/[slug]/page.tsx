/*
 * The poll, as it appears inside someone else's page.
 *
 * READ AND VOTE ONLY. No site navigation, no footer, no manage controls, and
 * `creator_token` never reaches here — which is already the rule in §7, and
 * here it is load-bearing rather than tidy: this document runs inside a page we
 * do not control and cannot vouch for.
 *
 * Framed by anyone, deliberately: `/embed/*` is the one route whose
 * `frame-ancestors` is `*`. See `next.config.ts` for why the policy is per
 * route and why the catch-all has to exclude this path rather than follow it.
 *
 * No margin of its own, because the host sizes the frame from outside and any
 * margin inside becomes a gap the host cannot remove. Tailwind's preflight
 * already zeroes `body`, so this needs no reset — only the restraint not to add
 * page padding.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmbedHeight } from "@/components/embed-height";
import { VoteCard } from "@/components/vote-card";
import { getPollView } from "@/lib/services/poll";
import { readVoterToken } from "@/lib/voter";

/*
 * A title for the document, and `noindex`.
 *
 * The title matters less here than on the poll page — a frame's accessible name
 * comes from the host's `title` attribute, which the embed snippet sets — but
 * the document is still reachable directly, and "Livepoll" told a visitor who
 * landed on it nothing.
 *
 * `noindex` is BEYOND THE PLAN, deliberately: this route renders the same poll
 * as `/p/[slug]` with no navigation and no way back, so letting a crawler index
 * it means search results that lead to a dead-ended copy of a page that exists
 * properly elsewhere. The embed is for framing, not for finding.
 */
export const generateMetadata = async ({
  params,
}: PageProps<"/embed/[slug]">): Promise<Metadata> => {
  const { slug } = await params;
  const view = await getPollView(slug, "");
  return {
    title: view === null ? "Poll not found" : view.poll.question,
    robots: { index: false, follow: false },
  };
};

export default async function EmbedPage({
  params,
}: PageProps<"/embed/[slug]">) {
  const { slug } = await params;

  /*
   * Read, never mint — the same rule as the vote page, and for the same reason:
   * Next cannot set a cookie during a render. In a third-party frame there is
   * usually no cookie to read at all on a first visit, so the reader simply has
   * no selection to show back, which is the right answer rather than a missing
   * one.
   */
  const voterToken = await readVoterToken();
  const view = await getPollView(slug, voterToken ?? "");

  if (view === null) notFound();

  /*
   * THE `<main>` BELOW IS WHAT AUTO-HEIGHT MEASURES, and `EmbedHeight` finds it
   * as its own `parentElement` rather than by a selector or a marker attribute.
   * The choice is load-bearing — this box is content-driven, where
   * `documentElement.scrollHeight` tracks the frame's own height and so can
   * only ever grow — and `embed-height.tsx` records both the measurement that
   * proved it and why a shared constant could not be used to name it.
   */
  return (
    <main className="flex flex-col gap-3 p-3">
      <VoteCard initial={view} />
      {/*
        Measures this document and posts its height to the host. Inert unless
        the publisher also included `embed.js`, which is what makes auto-height
        opt-in without the embed needing to know whether they did.
      */}
      <EmbedHeight />
    </main>
  );
}
