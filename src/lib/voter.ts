/*
 * Who a voter is, on the server. There is no auth: a voter is an opaque token
 * the server mints into an httpOnly cookie, and nothing else.
 *
 * SERVER ONLY. The creator's half of identity — a slug-keyed map in
 * `localStorage` — cannot live here, because only the browser can read that and
 * only the server can read a cookie. It is in `creator.ts`, which is where the
 * recorded module layout already puts it, for this reason.
 */

import "server-only";
import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";

const COOKIE = "voter_token";

/*
 * AN EMPTY VALUE IS NO COOKIE. `Cookie: voter_token=` makes `jar.get()` return
 * `{ value: "" }`, and `"" !== undefined`, so a presence check on the key alone
 * hands `""` back as this request's identity. One vote then lands under `""`,
 * and every browser arriving without a cookie shares it — seeing a stranger's
 * `mySelection` and a tally they have not voted to earn. Normalised in one
 * place so neither function below can decide it differently.
 */
const tokenIn = (jar: Awaited<ReturnType<typeof cookies>>): string | null => {
  const value = jar.get(COOKIE)?.value;
  return value === undefined || value === "" ? null : value;
};

/*
 * A year. The cookie is the only thing that shows a returning voter which
 * option is theirs, which is a committed capability — a session cookie would
 * quietly drop it the moment the browser closed. Dedup is soft by decision, so
 * a long life costs nothing it was promising to protect.
 */
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/**
 * The token this request already carries, or null.
 *
 * Safe during a render. Use this on the vote page: no cookie means no votes,
 * so no selection to show — which is the right answer rather than a missing
 * one.
 */
export const readVoterToken = async (): Promise<string | null> =>
  tokenIn(await cookies());

/**
 * The token, minting one if this browser has none.
 *
 * ONLY CALLABLE FROM A SERVER ACTION. Next cannot set a cookie during a Server
 * Component render, so "minted on the voter's first visit" — as §3 has it — is
 * not available: it is minted on their first *vote*. That costs nothing,
 * because a browser with no token has cast no votes and has no selection to be
 * shown.
 *
 * `Secure` is set unconditionally; browsers treat localhost as a trustworthy
 * origin, so development is unaffected.
 *
 * **The attributes depend on where the vote came from, and the two are
 * different cookies.** See `embedAttributes` below.
 */
export const requireVoterToken = async (): Promise<string> => {
  const jar = await cookies();
  const existing = tokenIn(jar);
  if (existing !== null) return existing;

  const minted = crypto.randomUUID();
  jar.set(COOKIE, minted, {
    httpOnly: true,
    secure: true,
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    ...(await embedAttributes()),
  });
  return minted;
};

/*
 * `SameSite` BY CONTEXT, decided from the REFERER'S PATH.
 *
 * `Lax` is never sent by a document inside a third-party frame, so minting
 * `Lax` everywhere would leave every embedded reader with no identity at all —
 * no selection shown back, and a reload permitting another vote — in every
 * browser rather than only Safari. `None` with `Partitioned` is what buys the
 * Chrome behaviour; nothing buys the Safari behaviour, and that is a stated
 * mode rather than a bug.
 *
 * Applied NARROWLY, by context rather than globally. `SameSite=None` on the
 * first-party cookie would send it on every cross-site request to this origin
 * for no gain, and `Lax` is the stronger default wherever it works.
 *
 * NOT `Sec-Fetch-Site`, which was the first attempt and is wrong here. That
 * header compares the INITIATOR'S origin with the target's, not the ancestor
 * chain — and the embed document is served from our own origin, so its action
 * POST is `same-origin` exactly like a vote from our own page. The embed branch
 * was unreachable on the only path that needed it, and a test that set the
 * header by hand passed anyway, because it asserted the assumption rather than
 * the behaviour.
 *
 * The referer is what carries the fact: a Server Action has no route of its
 * own, but the document that initiated it does, and a same-origin request
 * sends that document's full URL. A path under `/embed/` is an embedded reader.
 * **This depends on `/embed` keeping a referrer policy that sends the path** —
 * `next.config.ts` sets it explicitly for that reason, since the catch-all's
 * `no-referrer` would otherwise silently take identity away from every embed.
 * No referer, or an unparseable one, gets `Lax`: the safe way to be wrong,
 * costing an embed reader their identity rather than making every first-party
 * cookie cross-site.
 *
 * The two do not collide, and this is the part worth being explicit about: a
 * partitioned cookie's jar is keyed by the TOP-LEVEL site, so the embed's
 * cookie on `blog-a.com` is a different cookie from the first-party one of the
 * same name. That is not a workaround — it IS the per-embedding-site dedup the
 * capability list describes and accepts.
 *
 * THAT INVARIANT RESTS ON `Partitioned` BEING HONOURED, and there is a third
 * mode the two named above do not cover. A browser that allows third-party
 * cookies but ignores `Partitioned` writes this mint into the one shared jar —
 * and because the first-party cookie is `SameSite=Lax`, it was never sent into
 * the frame, so nothing was read and a mint happens. Same name, same path: the
 * embed's token replaces the first-party one, and a voter who had already voted
 * on our own site stops being shown their own selection there.
 *
 * Inside the accepted envelope rather than a hole — dedup is soft by decision
 * and the loss is a selection no longer shown back, not a vote miscounted — but
 * it is a real third mode. A distinct cookie NAME for the embed would make the
 * collision structurally impossible in every browser; the recorded design
 * chose one name and leans on partitioning, so changing it is a decision rather
 * than a fix.
 */
const embedAttributes = async (): Promise<
  { sameSite: "lax" } | { sameSite: "none"; partitioned: true }
> => {
  const referer = (await headers()).get("referer");
  if (referer === null) return { sameSite: "lax" };

  let path;
  try {
    path = new URL(referer).pathname;
  } catch {
    return { sameSite: "lax" };
  }

  return path.startsWith("/embed/")
    ? { sameSite: "none", partitioned: true }
    : { sameSite: "lax" };
};

/**
 * The per-client value the rate limit is keyed on, with `poll_id`.
 *
 * `sha256(ip + pepper)`, and the pepper is REQUIRED. Unset, this throws and no
 * vote can be cast — there is no `NODE_ENV` escape hatch, for the reason
 * `.env.example` gives: an unsalted hash of an IPv4 address is reversible by
 * exhaustion, so a limiter that quietly degraded to storing addresses would be
 * worse than one that stops.
 *
 * It is a PARAMETER to the service rather than something the function reads
 * from the request, so B7's load tests can hand each simulated voter its own
 * value — 500 votes sharing one is precisely what the limiter rejects, and the
 * alternative is a test-only bypass, which is production code whose purpose is
 * to be switched off.
 */
export const ipHashForRateLimit = async (): Promise<string> => {
  const pepper = process.env.LIVEPOLL_IP_PEPPER;
  if (pepper === undefined || pepper === "") {
    throw new Error(
      "LIVEPOLL_IP_PEPPER is not set. The rate limit hashes the voter's IP " +
        "with it, and an unpeppered hash of an address is reversible by " +
        "exhaustion — so this fails closed rather than storing addresses.",
    );
  }

  /*
   * `x-real-ip` FIRST, and `x-forwarded-for`'s LAST entry as the fallback —
   * the opposite of the usual advice, and the first version here had it wrong.
   *
   * The leftmost `x-forwarded-for` entry is the one a CLIENT can write: our
   * edge appends to the chain rather than replacing it, so a request arriving
   * with `x-forwarded-for: 1.2.3.4` keeps that value in front of its real
   * address. Keying the limit on it means a new "address" per request and no
   * limit at all. The LAST entry is the one our own infrastructure appended,
   * which is the only part of the header we have any reason to trust.
   *
   * `x-real-ip` is set by the platform and not forwarded from the client, so it
   * is preferred where present.
   */
  const head = await headers();

  /*
   * `??` WOULD NOT DO IT. A header that is present but empty trims to `""`,
   * which is not nullish — so the fallback was skipped and every voter
   * collapsed into the one unknown-address bucket below, rate-limiting a whole
   * room as if it were a single client. Emptiness has to be checked, not just
   * absence.
   */
  const firstNonEmpty = (...values: (string | undefined | null)[]) => {
    for (const value of values) {
      const trimmed = value?.trim();
      if (trimmed !== undefined && trimmed !== "") return trimmed;
    }
    return undefined;
  };

  const chain =
    head
      .get("x-forwarded-for")
      ?.split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "") ?? [];

  /*
   * The LAST chain entry assumes exactly one appending hop in front of this
   * app, which is what Vercel gives. Behind two, that value is a shared
   * internal proxy and every voter lands in one bucket — so `x-real-ip`, which
   * the platform sets to the client and does not forward, is preferred and the
   * chain is only the fallback. Worth re-checking against the real headers at
   * deploy rather than trusting this comment.
   */
  const ip = firstNonEmpty(head.get("x-real-ip"), chain[chain.length - 1]);

  /*
   * No address — local development sends neither header — hashes a fixed
   * marker instead. Every such request then shares ONE bucket, which is the
   * conservative direction: unknown callers are limited together rather than
   * each handed their own allowance. 300 in ninety seconds is generous enough
   * that it does not get in the way locally.
   */
  const material = ip ?? "no-client-address";

  return createHash("sha256").update(`${material}${pepper}`).digest("hex");
};
