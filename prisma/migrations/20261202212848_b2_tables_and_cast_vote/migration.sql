-- B2: the tables, the counter's function, the RLS carve-out, and Realtime.
--
-- EVERY STATEMENT IS SCHEMA-QUALIFIED, and that is not style. Prisma generated
-- this file with bare names like `CREATE TABLE "polls"`, which land in whatever
-- the connection's search_path happens to be — correct only because DIRECT_URL
-- carries `?schema=livepoll`. Applied with a URL that does not, those tables
-- would be created in `public` of a database shared with `cadence`, `paste` and
-- `hacker_news_clone`. Qualified, the file says where it goes regardless of who
-- runs it.
--
-- The schema already exists in this project; `IF NOT EXISTS` is here so the
-- migration runs on a fresh database too. The two Supabase-specific blocks at
-- the bottom are guarded for the same reason — `anon` and `supabase_realtime`
-- exist only on Supabase, and unguarded they made this file unrunnable
-- anywhere else.
CREATE SCHEMA IF NOT EXISTS "livepoll";

-- CreateTable
CREATE TABLE "livepoll"."polls" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "creator_token" UUID NOT NULL,
    "is_open" BOOLEAN NOT NULL DEFAULT true,
    "closed_at" TIMESTAMPTZ(6),
    "allow_multiple" BOOLEAN NOT NULL DEFAULT false,
    "show_results_before_vote" BOOLEAN NOT NULL DEFAULT false,
    "closes_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "polls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "livepoll"."options" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "poll_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "vote_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "livepoll"."poll_tallies" (
    "poll_id" UUID NOT NULL,
    "respondent_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "poll_tallies_pkey" PRIMARY KEY ("poll_id")
);

-- CreateTable
CREATE TABLE "livepoll"."votes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "poll_id" UUID NOT NULL,
    "option_id" UUID NOT NULL,
    "voter_token" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_at" TIMESTAMPTZ(6),

    CONSTRAINT "votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
--
-- ATTEMPTS, not votes. A re-vote only UPDATEs a row and a deselect DELETEs one,
-- so a window counted over surviving votes leaves toggling unbounded — which is
-- the exact flood the limit exists to stop. Attempts only accumulate.
--
-- It also keeps the network identifier off the vote itself: no per-vote record
-- links a vote to an address, and `cast_vote` prunes this table for the key it
-- is handling, so nothing has to sweep it.
CREATE TABLE "livepoll"."vote_attempts" (
    "id" BIGSERIAL NOT NULL,
    "poll_id" UUID NOT NULL,
    "ip_hash" TEXT NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vote_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vote_attempts_poll_id_ip_hash_at_idx" ON "livepoll"."vote_attempts"("poll_id", "ip_hash", "at");

-- AddForeignKey
ALTER TABLE "livepoll"."vote_attempts" ADD CONSTRAINT "vote_attempts_poll_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "livepoll"."polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "polls_slug_key" ON "livepoll"."polls"("slug");

-- CreateIndex
CREATE INDEX "options_poll_id_position_idx" ON "livepoll"."options"("poll_id", "position");

-- CreateIndex
CREATE INDEX "votes_poll_id_created_at_idx" ON "livepoll"."votes"("poll_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "votes_poll_id_voter_token_option_id_key" ON "livepoll"."votes"("poll_id", "voter_token", "option_id");

-- AddForeignKey
ALTER TABLE "livepoll"."options" ADD CONSTRAINT "options_poll_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "livepoll"."polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "livepoll"."poll_tallies" ADD CONSTRAINT "poll_tallies_poll_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "livepoll"."polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "livepoll"."votes" ADD CONSTRAINT "votes_poll_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "livepoll"."polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "livepoll"."votes" ADD CONSTRAINT "votes_option_id_fkey" FOREIGN KEY ("option_id") REFERENCES "livepoll"."options"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- HAND-WRITTEN FROM HERE. Prisma's schema DSL cannot express any of it, which
-- is why `prisma db push` is never safe against this database: it would drop
-- every statement below.
-- ---------------------------------------------------------------------------

-- A count that can never go negative. Correct code never trips this; incorrect
-- code aborts its transaction instead of rendering "−3 votes" on a projector.
ALTER TABLE "livepoll"."options"
  ADD CONSTRAINT "options_vote_count_non_negative" CHECK ("vote_count" >= 0);

-- ---------------------------------------------------------------------------
-- cast_vote: the whole vote path, in one statement from the app's side.
--
-- A function rather than inline SQL for two reasons: the operation is one round
-- trip, and no caller can accidentally skip the transaction boundary — a
-- function body IS a transaction.
--
-- "SET MY SELECTION", NOT "ADD A VOTE". That distinction is load-bearing:
-- setting is safe to repeat and safe to lose, where an increment applied twice
-- is wrong. A retry after a lost response must not destroy a vote.
--
-- Returns a status the service maps to its own `ServiceError`:
--   'ok' | 'unknown-poll' | 'unknown-option' | 'poll-closed' | 'rate-limited'
-- The tally is read separately by the service, which needs that read on every
-- other path anyway; this function's job is the write being correct.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "livepoll"."cast_vote"(
  p_poll_id UUID,
  p_option_id UUID,
  p_voter_token TEXT,
  p_ip_hash TEXT
) RETURNS TEXT
LANGUAGE plpgsql
-- Qualified names everywhere plus an empty search_path: nothing in this body
-- can be resolved against a caller's path, in a database four apps share.
SET search_path = ''
AS $$
DECLARE
  v_allow_multiple BOOLEAN;
  v_is_open BOOLEAN;
  v_closes_at TIMESTAMPTZ;
  v_attempts INTEGER;
  v_mine_on_option UUID;
  v_mine_elsewhere UUID;
  v_mine_total INTEGER;
BEGIN
  -- 1. The poll, and whether it is open RIGHT NOW: the stored flag AND a close
  --    time that has not arrived. A scheduled close is enforced on read and on
  --    write rather than by a job, because nothing here runs one.
  --
  --    These reads take no locks, so they are free to come before the limit.
  SELECT "allow_multiple", "is_open", "closes_at"
    INTO v_allow_multiple, v_is_open, v_closes_at
  FROM "livepoll"."polls"
  WHERE "id" = p_poll_id;

  IF NOT FOUND THEN
    RETURN 'unknown-poll';
  END IF;

  -- The option must belong to THIS poll. Without the second condition a caller
  -- could add a vote for one poll onto another poll's option.
  PERFORM 1 FROM "livepoll"."options"
  WHERE "id" = p_option_id AND "poll_id" = p_poll_id;

  IF NOT FOUND THEN
    RETURN 'unknown-option';
  END IF;

  IF NOT v_is_open OR (v_closes_at IS NOT NULL AND v_closes_at <= now()) THEN
    RETURN 'poll-closed';
  END IF;

  -- 2. THE RATE LIMIT, BEFORE ANY LOCK, so a rejected attempt costs no row
  --    locks.
  --
  --    COUNTED OVER ATTEMPTS, NOT VOTES, and that is the correction that
  --    matters. A re-vote only UPDATEs a row and a deselect DELETEs one, so a
  --    window counted over surviving votes never grows under toggling — which
  --    is precisely the flood this exists to stop, and each toggle also
  --    broadcasts over Realtime.
  --
  --    Pruned for the whole POLL on the way in, not just for this key. Pruning
  --    only the calling key left a row behind for every address that voted once
  --    and never came back — peppered hashes kept for the life of the poll,
  --    under a comment claiming nothing had to sweep them. Keyed by `poll_id`
  --    the delete is the same index scan and it clears everyone's stale rows,
  --    so the table really does stay inside the window.
  DELETE FROM "livepoll"."vote_attempts"
  WHERE "poll_id" = p_poll_id
    AND "at" <= now() - interval '90 seconds';

  INSERT INTO "livepoll"."vote_attempts" ("poll_id", "ip_hash")
  VALUES (p_poll_id, p_ip_hash);

  SELECT count(*) INTO v_attempts
  FROM "livepoll"."vote_attempts"
  WHERE "poll_id" = p_poll_id AND "ip_hash" = p_ip_hash;

  --    SIZED FROM THE ROOM'S SIDE, NOT THE ATTACKER'S (ARCHITECTURE §3). A room
  --    of 200 people on one conference wifi is ONE public address, and that
  --    room is the product's primary setting — so 200 votes from a single IP in
  --    ninety seconds is the NORMAL case. 300 leaves headroom above a full
  --    room; sizing this against an attacker would throttle the thing the app
  --    is for.
  --
  --    Keyed `(ip_hash, poll_id)` so someone voting on several polls is not
  --    throttled by their own earlier activity.
  IF v_attempts > 300 THEN
    RETURN 'rate-limited';
  END IF;

  -- 3. SERIALISE THIS VOTER, AND ONLY THIS VOTER.
  --
  --    Everything below decides what to do from this voter's current rows, and
  --    reading them unlocked is the lost-update bug this whole function exists
  --    to avoid — one level up. A7 lets a voter have several taps in flight at
  --    once, so two calls for the same token are the NORMAL case, not an exotic
  --    one: both would read "no vote yet" and insert, or both read the same
  --    source option and decrement it twice.
  --
  --    An advisory lock keyed on the poll and the token, rather than `SELECT
  --    FOR UPDATE` on their rows (there may be none to lock yet) and rather
  --    than locking the poll row (which would serialise every voter and throw
  --    away the concurrency the design is built for). Transaction-scoped, so it
  --    releases on commit. Different voters never contend.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_poll_id::text || ':' || p_voter_token, 0)
  );

  SELECT "option_id" INTO v_mine_on_option
  FROM "livepoll"."votes"
  WHERE "poll_id" = p_poll_id
    AND "voter_token" = p_voter_token
    AND "option_id" = p_option_id;

  SELECT count(*) INTO v_mine_total
  FROM "livepoll"."votes"
  WHERE "poll_id" = p_poll_id AND "voter_token" = p_voter_token;

  -- CASE A: they already hold this option.
  IF v_mine_on_option IS NOT NULL THEN
    IF NOT v_allow_multiple THEN
      -- One answer each, and this IS their answer. A NO-OP, not a deselect —
      -- the distinction is what makes a retry after a lost response safe.
      RETURN 'ok';
    END IF;

    -- Pick-any: tapping a chosen answer takes it back.
    DELETE FROM "livepoll"."votes"
    WHERE "poll_id" = p_poll_id
      AND "voter_token" = p_voter_token
      AND "option_id" = p_option_id;

    UPDATE "livepoll"."options"
      SET "vote_count" = "vote_count" - 1
    WHERE "id" = p_option_id;

    -- Their LAST selection going means they stop being a respondent. No upsert
    -- here, unlike the increment below: a missing tally row means nobody has
    -- been counted, and there is nothing to take away from that.
    IF v_mine_total = 1 THEN
      UPDATE "livepoll"."poll_tallies"
        SET "respondent_count" = GREATEST("respondent_count" - 1, 0)
      WHERE "poll_id" = p_poll_id;
    END IF;

    RETURN 'ok';
  END IF;

  -- CASE B: one answer each, and they hold a different one. MOVE the vote.
  IF NOT v_allow_multiple AND v_mine_total > 0 THEN
    SELECT "option_id" INTO v_mine_elsewhere
    FROM "livepoll"."votes"
    WHERE "poll_id" = p_poll_id AND "voter_token" = p_voter_token
    LIMIT 1;

    -- BOTH COUNTERS IN ID ORDER, not old-then-new. Alice moving A→B while Bob
    -- moves B→A would otherwise each hold the row the other needs, and
    -- Postgres would kill one as a deadlock. Ordered by id they queue: one
    -- waits a few milliseconds and neither dies. This is across DIFFERENT
    -- voters; the advisory lock above handles the same voter.
    PERFORM 1 FROM "livepoll"."options"
    WHERE "id" IN (v_mine_elsewhere, p_option_id)
    ORDER BY "id"
    FOR UPDATE;

    -- `option_id` IN THE PREDICATE. Without it this rewrites every row the
    -- voter holds on this poll to one option — which on a poll that somehow
    -- carries two of their rows raises a unique violation the service has no
    -- mapping for, leaving that voter permanently unable to vote.
    UPDATE "livepoll"."votes"
      SET "option_id" = p_option_id,
          "changed_at" = now()
    WHERE "poll_id" = p_poll_id
      AND "voter_token" = p_voter_token
      AND "option_id" = v_mine_elsewhere;

    UPDATE "livepoll"."options"
      SET "vote_count" = "vote_count" - 1
    WHERE "id" = v_mine_elsewhere;

    UPDATE "livepoll"."options"
      SET "vote_count" = "vote_count" + 1
    WHERE "id" = p_option_id;

    -- A move changes nothing about how many PEOPLE answered.
    RETURN 'ok';
  END IF;

  -- CASE C: a new selection — their first, or another on a pick-any poll.
  INSERT INTO "livepoll"."votes" ("poll_id", "option_id", "voter_token")
  VALUES (p_poll_id, p_option_id, p_voter_token)
  -- The unique key makes a duplicate request conflict instead of inserting
  -- twice; doing nothing is what makes the whole call idempotent.
  ON CONFLICT ("poll_id", "voter_token", "option_id") DO NOTHING;

  IF NOT FOUND THEN
    RETURN 'ok';
  END IF;

  UPDATE "livepoll"."options"
    SET "vote_count" = "vote_count" + 1
  WHERE "id" = p_option_id;

  -- Their FIRST selection on this poll makes them a respondent. Upserted
  -- rather than updated, so a poll whose tally row is somehow missing gains
  -- one instead of silently counting nobody.
  IF v_mine_total = 0 THEN
    INSERT INTO "livepoll"."poll_tallies" ("poll_id", "respondent_count")
    VALUES (p_poll_id, 1)
    ON CONFLICT ("poll_id") DO UPDATE
      SET "respondent_count" = "livepoll"."poll_tallies"."respondent_count" + 1;
  END IF;

  RETURN 'ok';
END;
$$;

-- ---------------------------------------------------------------------------
-- RLS, given that the browser holds a Realtime connection with a PUBLISHED key.
--
-- The baseline is RLS on with NO policies: Prisma connects as the table owner
-- and bypasses RLS, so app queries are unaffected while the anon key reads
-- nothing. For `polls` and `votes` that is load-bearing rather than defence in
-- depth — `polls` holds every `creator_token`, which is the one secret that
-- makes a poll manageable, and `votes` holds every `voter_token` and every
-- `ip_hash`.
-- ---------------------------------------------------------------------------
ALTER TABLE "livepoll"."polls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "livepoll"."vote_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "livepoll"."votes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "livepoll"."options" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "livepoll"."poll_tallies" ENABLE ROW LEVEL SECURITY;

-- Without this grant the anon role cannot reach the schema at all, so the
-- policies below have nothing to apply to and the subscription reports
-- SUBSCRIBED and then delivers nothing. It is the easier of the two to forget
-- because its absence looks identical to a missing policy.
-- GUARDED, because `anon` is Supabase's role and not Postgres's. Unguarded,
-- this file cannot run on a plain Postgres at all — which the header above
-- claimed it could. A local or CI database now gets the tables and the
-- function, and skips the two statements that need Supabase, rather than
-- failing the whole migration on a role that was never going to exist there.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT USAGE ON SCHEMA "livepoll" TO anon;
    GRANT SELECT ON "livepoll"."options" TO anon;
    GRANT SELECT ON "livepoll"."poll_tallies" TO anon;

    -- THE POLICIES BELONG IN HERE TOO, which the first version of this guard
    -- missed: `CREATE POLICY ... TO anon` names the role just as the grants do,
    -- so guarding only the grants left the migration failing half-applied on a
    -- plain Postgres — the exact outcome the guard was added to prevent.
    --
    -- Realtime delivers a changed row to a subscriber only if that subscriber's
    -- role could have SELECTed it, so these two need a policy.
    CREATE POLICY "options_anon_select" ON "livepoll"."options"
      FOR SELECT TO anon USING (true);

    CREATE POLICY "poll_tallies_anon_select" ON "livepoll"."poll_tallies"
      FOR SELECT TO anon USING (true);
  ELSE
    RAISE NOTICE 'role "anon" absent: skipping the Supabase grants and policies';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Realtime. BOTH halves are needed for each table: without the publication the
-- subscription receives nothing, and without REPLICA IDENTITY FULL an UPDATE
-- arrives with only the primary key, so the new vote_count is not in it.
-- ---------------------------------------------------------------------------
ALTER TABLE "livepoll"."options" REPLICA IDENTITY FULL;
ALTER TABLE "livepoll"."poll_tallies" REPLICA IDENTITY FULL;

-- Guarded for the same reason: `supabase_realtime` is created by Supabase.
-- This is also the ONLY statement in this migration that reaches outside our
-- own schema — it adds two of our tables to a project-level publication and
-- touches nothing else in it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION "supabase_realtime" ADD TABLE "livepoll"."options";
    ALTER PUBLICATION "supabase_realtime" ADD TABLE "livepoll"."poll_tallies";
  ELSE
    RAISE NOTICE 'publication "supabase_realtime" absent: skipping Realtime wiring';
  END IF;
END
$$;
