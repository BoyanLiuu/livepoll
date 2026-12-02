/*
 * The manage route. A thin server shell around a client panel, which is the
 * shape the gate forces: the authorizing secret is `creator_token` in
 * `localStorage`, so there is nothing here for a Server Component to decide on.
 *
 * It reads NOTHING. No service call, no cookie, no poll — the panel asks
 * `getManageView` once it has a token, and until then this page has no business
 * knowing which poll it is about beyond the slug in its own URL.
 */

import { ManagePanel } from "@/components/manage-panel";

export default async function ManagePage({
  params,
}: PageProps<"/p/[slug]/manage">) {
  const { slug } = await params;
  return <ManagePanel slug={slug} />;
}
