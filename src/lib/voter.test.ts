/*
 * The two things `voter.ts` decides, neither of which any other suite reaches:
 * which header the rate limit is keyed on, and what happens when the pepper is
 * absent.
 *
 * `next/headers` is mocked, because both read a request.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const requestHeaders = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
  headers: async () => ({
    get: (name: string) => requestHeaders.get(name.toLowerCase()) ?? null,
  }),
}));

const { ipHashForRateLimit } = await import("@/lib/voter");

beforeEach(() => {
  requestHeaders.clear();
  process.env.LIVEPOLL_IP_PEPPER = "pepper-for-tests";
});

describe("the address the rate limit is keyed on", () => {
  it("prefers x-real-ip, which the platform sets and does not forward", async () => {
    requestHeaders.set("x-real-ip", "203.0.113.7");
    requestHeaders.set("x-forwarded-for", "1.1.1.1, 203.0.113.7");
    const a = await ipHashForRateLimit();

    requestHeaders.set("x-real-ip", "203.0.113.8");
    expect(await ipHashForRateLimit()).not.toBe(a);
  });

  it("ignores a client-supplied leading entry", async () => {
    /*
     * The bypass this closes: our edge APPENDS to `x-forwarded-for`, so a
     * request arriving with a forged first entry keeps it in front of its real
     * address. Keying on the left meant a fresh identity per request and no
     * limit at all.
     */
    requestHeaders.set("x-forwarded-for", "9.9.9.9, 203.0.113.7");
    const forged = await ipHashForRateLimit();

    requestHeaders.set("x-forwarded-for", "8.8.8.8, 203.0.113.7");
    expect(await ipHashForRateLimit()).toBe(forged);
  });

  it("falls through an empty x-real-ip instead of bucketing everyone together", async () => {
    /*
     * `""` is not nullish, so `??` kept it and every voter collapsed into the
     * unknown-address bucket — one shared rate limit for a whole room.
     */
    requestHeaders.set("x-real-ip", "   ");
    requestHeaders.set("x-forwarded-for", "1.1.1.1, 203.0.113.7");
    const viaChain = await ipHashForRateLimit();

    requestHeaders.clear();
    requestHeaders.set("x-forwarded-for", "1.1.1.1, 203.0.113.7");
    expect(await ipHashForRateLimit()).toBe(viaChain);

    requestHeaders.clear();
    requestHeaders.set("x-real-ip", "   ");
    const unknown = await ipHashForRateLimit();
    expect(unknown).not.toBe(viaChain);
  });

  it("gives two different addresses two different buckets", async () => {
    requestHeaders.set("x-real-ip", "203.0.113.7");
    const one = await ipHashForRateLimit();
    requestHeaders.set("x-real-ip", "203.0.113.9");
    expect(await ipHashForRateLimit()).not.toBe(one);
  });

  it("is a hash, not the address", async () => {
    requestHeaders.set("x-real-ip", "203.0.113.7");
    const hash = await ipHashForRateLimit();
    expect(hash).not.toContain("203.0.113.7");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes with the pepper, so rotating it resets the windows", async () => {
    requestHeaders.set("x-real-ip", "203.0.113.7");
    const before = await ipHashForRateLimit();
    process.env.LIVEPOLL_IP_PEPPER = "a-different-pepper";
    expect(await ipHashForRateLimit()).not.toBe(before);
  });
});

describe("the pepper", () => {
  it("fails closed when it is missing", async () => {
    /*
     * No `NODE_ENV` escape hatch on purpose: an unpeppered hash of an IPv4
     * address is reversible by exhaustion, so a limiter that quietly degraded
     * to storing addresses would be worse than one that stops.
     */
    delete process.env.LIVEPOLL_IP_PEPPER;
    requestHeaders.set("x-real-ip", "203.0.113.7");
    await expect(ipHashForRateLimit()).rejects.toThrow(/LIVEPOLL_IP_PEPPER/);
  });

  it("fails closed on an empty one too", async () => {
    process.env.LIVEPOLL_IP_PEPPER = "";
    await expect(ipHashForRateLimit()).rejects.toThrow(/LIVEPOLL_IP_PEPPER/);
  });
});
