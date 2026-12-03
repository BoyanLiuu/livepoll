-- B4: Realtime as Broadcast from the database, and the reversal of B2's
-- table-subscription wiring.
--
-- WHY THIS REPLACES `postgres_changes` THREE DAYS AFTER B2 WROTE IT:
-- a table subscription only delivers a row the subscriber's role could have
-- SELECTed, and RLS cannot see which poll a subscription asked about — so it
-- forces `USING (true)` on `options` and `poll_tallies` for a key that ships in
-- the JS bundle. Broadcast authorizes per TOPIC instead, so those policies and
-- grants come off and every table in this schema returns to the baseline:
-- RLS on, no policies, owner-only. See `decisions.md`, 2026-12-02.
--
-- EVERY STATEMENT IS SCHEMA-QUALIFIED, for the reason B2's header gives.

-- ---------------------------------------------------------------------------
-- 1. THE PAYLOAD RULE, which is the whole security design of this step.
--
-- The topic is PUBLIC — `private => false` — because nobody signs in. A
-- private channel authorizes against `realtime.messages` RLS for the
-- `authenticated` role, and livepoll has no authenticated role to be: a voter
-- is an opaque cookie. So anything on this topic is readable by anyone who
-- subscribes with six lines of `supabase-js`, whatever our own client does
-- with it.
--
-- THEREFORE A HIDDEN TALLY'S COUNTS NEVER GO ON THE WIRE. Not "are not
-- rendered" — are not sent. `show_results_before_vote = false` means the
-- numbers are earned by voting, and a non-voter is on this same topic, so
-- broadcasting counts there would hand them out to precisely the people the
-- setting withholds them from. This is the same rule `services/poll.ts`
-- enforces for the HTTP path, applied to the socket, and it is why the payload
-- is assembled here rather than by shipping whatever row changed.
--
-- `respondent_count` IS always sent. It is public either way by §5's own
-- reasoning: it says how busy a poll is, not which answer is winning, and a
-- non-voter already sees it on page load.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "livepoll"."broadcast_tally"()
RETURNS trigger
LANGUAGE plpgsql
-- SECURITY DEFINER so the trigger can reach `realtime.send` regardless of who
-- wrote the vote, and an empty search_path so every name it resolves is one
-- this file spelled out.
SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_poll_id uuid;
  v_show_results boolean;
  v_respondents integer;
  v_options jsonb;
  v_last_vote_at timestamptz;
BEGIN
  -- DELETE is here for the cascade: deleting a poll takes its options with it,
  -- and OLD is the only record those rows have.
  v_poll_id := coalesce(NEW."poll_id", OLD."poll_id");
  IF v_poll_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT "show_results_before_vote" INTO v_show_results
  FROM "livepoll"."polls" WHERE "id" = v_poll_id;

  -- The poll is gone — this fired from the cascade of its own deletion. There
  -- is nothing a subscriber could usefully do with a tally for it.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce("respondent_count", 0) INTO v_respondents
  FROM "livepoll"."poll_tallies" WHERE "poll_id" = v_poll_id;
  v_respondents := coalesce(v_respondents, 0);

  -- SENT EVEN ON A HIDDEN-RESULTS POLL, and that is not a leak: it carries no
  -- information `respondent_count` does not already give a non-voter, who sees
  -- both on page load. Including it closes a staleness §5 had accepted — the
  -- "Last vote" row otherwise sat at its page-load value until a reconnect,
  -- which looked like a frozen clock on a poll that was visibly moving.
  SELECT max("created_at") INTO v_last_vote_at
  FROM "livepoll"."votes" WHERE "poll_id" = v_poll_id;

  IF v_show_results THEN
    -- Counts are public on this poll by its own setting: anyone may read them
    -- on page load without voting, so there is nothing to withhold here.
    SELECT jsonb_agg(
             jsonb_build_object(
               'id', o."id",
               'voteCount', o."vote_count"
             ) ORDER BY o."position"
           )
      INTO v_options
    FROM "livepoll"."options" o
    WHERE o."poll_id" = v_poll_id;
  ELSE
    -- Hidden results: NO numbers. A subscriber who has voted re-reads the
    -- tally through `getTally`, which is the one place the visibility rule
    -- lives and the only thing that knows whether THIS viewer has earned it.
    v_options := NULL;
  END IF;

  /*
   * A FAILED BROADCAST MUST NEVER FAIL A VOTE.
   *
   * This trigger runs inside `cast_vote`'s transaction, so an exception here
   * rolls the vote back. And the documented failure is not exotic: Realtime
   * stores messages in a daily partition of `realtime.messages` that CLIENTS
   * create on connect, so `realtime.send` raises when nobody has subscribed
   * yet — which is the normal state of a poll whose link was just shared. A
   * vote cast with no spectators would be lost.
   *
   * So the send is best-effort and the vote is the durable truth. A dropped
   * message costs one stale tally until the next vote or B6's reconnect
   * refetch, which is the right trade in both directions.
   */
  BEGIN
    PERFORM "realtime"."send"(
      payload => jsonb_build_object(
        'pollId', v_poll_id,
        'respondentCount', v_respondents,
        -- Null on a hidden-results poll, and the client treats null as
        -- "refetch if you may see numbers" rather than as zero options.
        'options', v_options,
        -- ISO 8601 with a Z, so `new Date(...)` parses it as UTC rather than
        -- as local time, which is how a timestamp loses a timezone silently.
        'lastVoteAt', to_char(
          v_last_vote_at AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ),
        'at', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ),
      event => 'tally',
      topic => 'poll:' || v_poll_id::text,
      -- PUBLIC, deliberately. See the header: there is no authenticated role
      -- for a private channel to authorize, and the payload above is built so
      -- that public is safe rather than assumed to be.
      private => false
    );
  EXCEPTION
    WHEN OTHERS THEN
      -- Named so it is findable in the Postgres logs, and swallowed so the
      -- vote commits.
      RAISE WARNING 'livepoll.broadcast_tally: send failed for poll % (%)',
        v_poll_id, SQLERRM;
  END;

  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. The triggers.
--
-- STATEMENT-LEVEL WOULD BE WRONG HERE. `cast_vote`'s move case updates two
-- `options` rows, and a statement trigger per UPDATE statement would fire
-- twice anyway because they are two statements. Row-level with the same
-- payload-building body is simpler to reason about, and the payload is a
-- snapshot of the whole poll rather than of the row that changed — so two
-- fires send two identical messages and the client is idempotent by
-- construction.
--
-- `vote_count` IS DISTINCT FROM: a vote that moves nothing — the no-op case
-- for a repeat tap on a single-answer poll — writes no row and so fires
-- nothing, but a defensive guard costs nothing and keeps the channel quiet.
-- ---------------------------------------------------------------------------
CREATE TRIGGER "options_broadcast_tally"
AFTER UPDATE OF "vote_count" ON "livepoll"."options"
FOR EACH ROW
WHEN (OLD."vote_count" IS DISTINCT FROM NEW."vote_count")
EXECUTE FUNCTION "livepoll"."broadcast_tally"();

-- The headline total moves on a voter's FIRST and LAST selection only, so it
-- changes on its own schedule and needs its own trigger. INSERT too: the row
-- is created with the poll, but `cast_vote` upserts it if it is ever missing.
CREATE TRIGGER "poll_tallies_broadcast_tally"
AFTER INSERT OR UPDATE OF "respondent_count" ON "livepoll"."poll_tallies"
FOR EACH ROW
EXECUTE FUNCTION "livepoll"."broadcast_tally"();

-- ---------------------------------------------------------------------------
-- 3. REVERSING B2's TABLE SUBSCRIPTION.
--
-- This is the point of the step, not tidying: while these policies exist, the
-- published key can read every poll's labels and counts. Dropping them returns
-- all five tables to RLS-on-with-no-policies, which the B2 header calls
-- load-bearing rather than defence in depth.
--
-- Guarded on `anon` existing for the same reason B2's grants were: the role is
-- Supabase's, not Postgres's, and this file has to run on a plain database.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    DROP POLICY IF EXISTS "options_anon_select" ON "livepoll"."options";
    DROP POLICY IF EXISTS "poll_tallies_anon_select" ON "livepoll"."poll_tallies";

    REVOKE SELECT ON "livepoll"."options" FROM anon;
    REVOKE SELECT ON "livepoll"."poll_tallies" FROM anon;

    -- The schema grant goes too. Broadcast needs no table access at all: the
    -- trigger runs as the definer, and a public topic authorizes nothing.
    REVOKE USAGE ON SCHEMA "livepoll" FROM anon;

    -- EXECUTE on a new function is granted to PUBLIC by default, which means
    -- `anon` nominally holds it on both of ours. Unreachable today — the Data
    -- API does not expose this schema — but "unreachable" is a project setting
    -- and this is a privilege. `cast_vote` is not SECURITY DEFINER, so it
    -- would fail on `votes` anyway; `broadcast_tally` IS, which is exactly why
    -- it must not be callable by a published key.
    REVOKE ALL ON FUNCTION "livepoll"."cast_vote"(uuid, uuid, text, text)
      FROM PUBLIC;
    REVOKE ALL ON FUNCTION "livepoll"."broadcast_tally"() FROM PUBLIC;
  ELSE
    RAISE NOTICE 'role "anon" absent: nothing to revoke';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Out of the publication.
--
-- The ONLY statement here that reaches outside our own schema, as in B2 — and
-- it only removes the two tables B2 added. `supabase_realtime` is shared with
-- three sibling apps and nothing else in it is touched.
--
-- REPLICA IDENTITY goes back to DEFAULT as well. FULL writes every column of
-- every row into the WAL, which was the price of a table subscription seeing
-- `vote_count`; with nothing reading it that is pure write amplification on
-- the hottest table in the app.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    /*
     * GUARDED PER TABLE AGAINST `pg_publication_tables`, because
     * `ALTER PUBLICATION ... DROP TABLE` does NOT accept `IF EXISTS` — the
     * first version of this file assumed it did and the whole migration
     * failed on a syntax error. The guard is still needed for the reason that
     * version wanted it: on a database where B2's own guard skipped the
     * publication, these tables were never added, and dropping an absent
     * table from a publication is an error rather than a no-op.
     */
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'livepoll' AND tablename = 'options'
    ) THEN
      ALTER PUBLICATION "supabase_realtime" DROP TABLE "livepoll"."options";
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'livepoll' AND tablename = 'poll_tallies'
    ) THEN
      ALTER PUBLICATION "supabase_realtime"
        DROP TABLE "livepoll"."poll_tallies";
    END IF;
  ELSE
    RAISE NOTICE 'publication "supabase_realtime" absent: nothing to detach';
  END IF;
END
$$;

ALTER TABLE "livepoll"."options" REPLICA IDENTITY DEFAULT;
ALTER TABLE "livepoll"."poll_tallies" REPLICA IDENTITY DEFAULT;
