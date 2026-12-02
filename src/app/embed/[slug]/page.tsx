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

import { notFound } from "next/navigation";
import { VoteCard } from "@/components/vote-card";
import { getPollView } from "@/lib/services/poll";
import { readVoterToken } from "@/lib/voter";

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

  return (
    <main className="flex flex-col gap-3 p-3">
      <VoteCard initial={view} />
    </main>
  );
}
