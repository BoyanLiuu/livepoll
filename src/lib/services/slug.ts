/*
 * Public poll ids. Survives B3 — the generator is the same whether the row
 * lands in a Map or in Postgres.
 */

const SLUG_LENGTH = 8;
const ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Eight characters of base62, from `crypto`.
 *
 * Bytes at 248 and above are discarded rather than folded with `% 62`: 248 is
 * 4 x 62, so every accepted byte maps to exactly one of four values per
 * character and the distribution stays flat. Taking the modulo of all 256 would
 * make the first eight characters of the alphabet slightly more likely, which
 * costs entropy for nothing — and unguessability is the whole reason this is
 * random rather than a scrambled counter.
 */
export const randomSlug = (): string => {
  let slug = "";
  while (slug.length < SLUG_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(SLUG_LENGTH))) {
      if (byte < 248) slug += ALPHABET[byte % 62];
      if (slug.length === SLUG_LENGTH) break;
    }
  }
  return slug;
};
