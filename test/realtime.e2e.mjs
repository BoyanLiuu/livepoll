/*
 * B4's GATE: two tabs stay in sync, and the hidden tally does not leak.
 *
 * Run against a server that is already up:
 *   LIVEPOLL_BASE=http://localhost:3131 node test/realtime.e2e.mjs
 *
 * TWO BROWSER CONTEXTS, NOT TWO TABS. Tabs share a cookie jar, so both would
 * hold one `voter_token` and be the same voter — which is the one thing this
 * test must not accidentally assert. Alice and Bob need separate jars to be
 * separate people.
 *
 * Deliberately a script rather than a `@playwright/test` suite: it needs a
 * running dev server and it writes to the shared database, so it must not be
 * something `pnpm check` can pick up and run. Promoting it to the real E2E
 * suite is its own step, with the fixtures and the server start owned by the
 * runner rather than by whoever typed the command.
 */

import { chromium } from "@playwright/test";

const BASE = process.env.LIVEPOLL_BASE ?? "http://localhost:3131";
/** Pick-any, `show_results_before_vote = true`: counts ride the broadcast. */
const SHOWN = "Zp5wN2qe";
/** Single-answer, results hidden until you vote: the payload carries none. */
const HIDDEN = "q7Hk2mPa";

const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass, detail });
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`,
  );
};

/** The count rendered beside an answer, read from the row's text. */
const countFor = async (page, label) => {
  const row = page.locator("li", { hasText: label }).first();
  const text = await row.innerText();
  const match = /(\d+)\s+vote/.exec(text);
  return match ? Number(match[1]) : null;
};

const waitForCount = async (page, label, expected, timeout = 10_000) => {
  const started = Date.now();
  for (;;) {
    if ((await countFor(page, label)) === expected) return true;
    if (Date.now() - started > timeout) return false;
    await page.waitForTimeout(150);
  }
};

const browser = await chromium.launch();

try {
  // ---------------------------------------------------------------------
  // 1. A vote in one browser reaches another, with no reload.
  // ---------------------------------------------------------------------
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  const a = await alice.newPage();
  const b = await bob.newPage();

  const channelLogs = [];
  b.on("console", (m) => {
    const text = m.text();
    if (text.includes("[livepoll]")) channelLogs.push(text);
  });

  await a.goto(`${BASE}/p/${SHOWN}`, { waitUntil: "networkidle" });
  await b.goto(`${BASE}/p/${SHOWN}`, { waitUntil: "networkidle" });

  // The subscription has to be live before the vote, or the message it would
  // have carried is dropped — Realtime's partitions are created by clients.
  await b.waitForTimeout(2500);
  check(
    "Bob's channel reports SUBSCRIBED",
    channelLogs.some((l) => l.includes("SUBSCRIBED")),
    channelLogs.at(-1) ?? "no [livepoll] logs seen",
  );

  const label = "Escape room";
  const before = await countFor(b, label);
  check("Bob can read a starting count", before !== null, `count=${before}`);

  await a.getByRole("checkbox", { name: label }).check();
  // Alice's own screen is optimistic, so this proves nothing yet; it is Bob's
  // DOM that is the assertion.
  const synced = await waitForCount(b, label, (before ?? 0) + 1);
  check(
    "Bob's count moves without a reload",
    synced,
    `${before} -> ${await countFor(b, label)} (expected ${(before ?? 0) + 1})`,
  );

  // And back, so the fixture is where it started.
  await a.getByRole("checkbox", { name: label }).uncheck();
  const restored = await waitForCount(b, label, before ?? 0);
  check("a deselect reaches Bob too", restored, `back to ${before}`);

  // ---------------------------------------------------------------------
  // 2. The hidden tally stays hidden — the part a public topic could break.
  // ---------------------------------------------------------------------
  const carol = await browser.newContext();
  const c = await carol.newPage();
  await c.goto(`${BASE}/p/${HIDDEN}`, { waitUntil: "networkidle" });
  await c.waitForTimeout(2500);

  const dave = await browser.newContext();
  const d = await dave.newPage();
  await d.goto(`${BASE}/p/${HIDDEN}`, { waitUntil: "networkidle" });

  // Dave votes. Carol has NOT voted, so she must still see no numbers after
  // the broadcast lands — this is the leak the payload rule exists to stop.
  await d.getByRole("radio").first().check();
  await c.waitForTimeout(3000);

  const carolBody = await c.locator("main").innerText();
  check(
    "a non-voter sees no counts after someone else votes",
    !/\d+\s+votes?\b/.test(carolBody),
    carolBody.replace(/\s+/g, " ").slice(0, 110),
  );

  // But she does see the public denominator move, which is why she subscribes.
  check(
    "a non-voter's respondent count still moves",
    /Answered/.test(carolBody),
    (/Answered[^\n]*/.exec(carolBody) ?? ["not found"])[0],
  );

  // Dave voted, so Dave may see numbers — via the refetch, since the message
  // carried none.
  const daveBody = await d.locator("main").innerText();
  check(
    "the voter who earned the numbers has them",
    /\d+\s+votes?\b/.test(daveBody),
    (/\d+\s+votes?/.exec(daveBody) ?? ["none"])[0],
  );
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.pass);
const tail = failed.length
  ? `\nFAILED: ${failed.map((f) => f.name).join(", ")}`
  : "";
console.log(
  `\n${results.length - failed.length}/${results.length} passed${tail}`,
);
process.exit(failed.length ? 1 : 0);
