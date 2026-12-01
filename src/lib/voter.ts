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
import { cookies } from "next/headers";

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
 * origin, so development is unaffected. `SameSite=Lax` is the first-party
 * value — the embed mints the same name with `None` and `Partitioned` into a
 * different cookie jar, and that arrives with the embed at A8.
 */
export const requireVoterToken = async (): Promise<string> => {
  const jar = await cookies();
  const existing = tokenIn(jar);
  if (existing !== null) return existing;

  const minted = crypto.randomUUID();
  jar.set(COOKIE, minted, {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
  });
  return minted;
};

/**
 * The per-client value the rate limit will be keyed on, with `poll_id`.
 *
 * **Empty until B2.** Nothing reads it yet: the limiter lives inside
 * `cast_vote`, which does not exist. It is threaded through anyway because
 * `castVote`'s signature is final from A3, and because B7's load tests have to
 * hand each simulated voter its own value — 500 votes sharing one is precisely
 * what the limiter rejects, and the alternative is a test-only bypass.
 *
 * B2 MUST replace this with `sha256(ip + pepper)` and make the pepper a
 * required secret that fails closed. An unsalted hash of an IPv4 address is
 * reversible by exhaustion, so the pepper is not optional once the value is
 * stored — and deriving a half-strength one now would be a secret-shaped thing
 * that is not a secret.
 */
export const ipHashForRateLimit = async (): Promise<string> => "";
