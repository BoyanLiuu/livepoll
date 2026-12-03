-- B5: a version on the tally, so two writers can be ordered — and the fix for
-- a torn broadcast that B4 shipped.
--
-- TWO THINGS WRITE THE COUNTS ON SCREEN and until now nothing ordered them:
-- the voter's own `castVote` response, and a broadcast from somebody else's
-- vote. Both are full snapshots, so whichever ARRIVES last wins, which is not
-- the same as whichever IS newer. A response computed before another voter's
-- commit, landing after that voter's broadcast, walks the counts backwards.
-- On the wall-projected counter this project exists to demonstrate, that reads
-- as a lost update — exactly the thing the transaction is correct about.
--
-- A monotonic integer settles it. Not a timestamp: two transactions' `now()`
-- interleave, and `max(votes.created_at)` is not monotonic at all — a move
-- leaves it alone and a deselect can move it BACKWARDS by removing the newest
-- row.
--
-- `integer`, NOT `bigint`. Prisma maps bigint to JS `BigInt`, which does not
-- survive `JSON.stringify` and so cannot cross a Server Action boundary. A poll
-- will not see two billion mutations.

ALTER TABLE "livepoll"."poll_tallies"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- `cast_vote`, replaced to bump the version.
--
-- REPLACED IN FULL rather than patched, because `CREATE OR REPLACE FUNCTION`
-- has no other mode. The body below is B2's, verbatim, plus one statement on
-- each of the three MUTATING paths. The no-op path — a repeat tap on a
-- single-answer poll — deliberately does not bump: nothing changed, so there
-- is nothing to tell anyone about, and bumping would broadcast on every
-- double-click.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "livepoll"."cast_vote"(
  p_poll_id UUID,
  p_option_id UUID,
  p_voter_token TEXT,
  p_ip_hash TEXT
) RETURNS TEXT
LANGUAGE plpgsql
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
  SELECT "allow_multiple", "is_open", "closes_at"
    INTO v_allow_multiple, v_is_open, v_closes_at
  FROM "livepoll"."polls"
  WHERE "id" = p_poll_id;

  IF NOT FOUND THEN
    RETURN 'unknown-poll';
  END IF;

  PERFORM 1 FROM "livepoll"."options"
  WHERE "id" = p_option_id AND "poll_id" = p_poll_id;

  IF NOT FOUND THEN
    RETURN 'unknown-option';
  END IF;

  IF NOT v_is_open OR (v_closes_at IS NOT NULL AND v_closes_at <= now()) THEN
    RETURN 'poll-closed';
  END IF;

  -- The rate limit, before any lock, counted over ATTEMPTS. B2 has the full
  -- reasoning and the sizing argument; unchanged here.
  DELETE FROM "livepoll"."vote_attempts"
  WHERE "poll_id" = p_poll_id
    AND "at" <= now() - interval '90 seconds';

  INSERT INTO "livepoll"."vote_attempts" ("poll_id", "ip_hash")
  VALUES (p_poll_id, p_ip_hash);

  SELECT count(*) INTO v_attempts
  FROM "livepoll"."vote_attempts"
  WHERE "poll_id" = p_poll_id AND "ip_hash" = p_ip_hash;

  IF v_attempts > 300 THEN
    RETURN 'rate-limited';
  END IF;

  -- Serialise THIS voter and only this voter. B2's reasoning stands: A7 lets
  -- one voter have several taps in flight, so two calls for one token are the
  -- normal case, and locking the poll row would discard the concurrency the
  -- design exists for.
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
      -- A NO-OP, not a deselect, and so NOT a version bump. This is what makes
      -- a retry after a lost response safe, and it must stay silent.
      RETURN 'ok';
    END IF;

    DELETE FROM "livepoll"."votes"
    WHERE "poll_id" = p_poll_id
      AND "voter_token" = p_voter_token
      AND "option_id" = p_option_id;

    UPDATE "livepoll"."options"
      SET "vote_count" = "vote_count" - 1
    WHERE "id" = p_option_id;

    IF v_mine_total = 1 THEN
      UPDATE "livepoll"."poll_tallies"
        SET "respondent_count" = GREATEST("respondent_count" - 1, 0),
            "version" = "version" + 1
      WHERE "poll_id" = p_poll_id;
    ELSE
      -- Still a respondent, but the counts moved: the version has to advance
      -- or a subscriber cannot tell this message from the last one.
      UPDATE "livepoll"."poll_tallies"
        SET "version" = "version" + 1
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

    -- Both counters in id order, against the A->B / B->A deadlock.
    PERFORM 1 FROM "livepoll"."options"
    WHERE "id" IN (v_mine_elsewhere, p_option_id)
    ORDER BY "id"
    FOR UPDATE;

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

    -- A move changes nothing about how many PEOPLE answered — and that is
    -- precisely why the version matters here. Before B5 a move touched
    -- `poll_tallies` not at all, so a subscriber had nothing poll-level to
    -- order the two `options` messages against.
    UPDATE "livepoll"."poll_tallies"
      SET "version" = "version" + 1
    WHERE "poll_id" = p_poll_id;

    RETURN 'ok';
  END IF;

  -- CASE C: a new selection — their first, or another on a pick-any poll.
  INSERT INTO "livepoll"."votes" ("poll_id", "option_id", "voter_token")
  VALUES (p_poll_id, p_option_id, p_voter_token)
  ON CONFLICT ("poll_id", "voter_token", "option_id") DO NOTHING;

  IF NOT FOUND THEN
    -- A duplicate request, collapsed by the unique key. Idempotent, so silent.
    RETURN 'ok';
  END IF;

  UPDATE "livepoll"."options"
    SET "vote_count" = "vote_count" + 1
  WHERE "id" = p_option_id;

  IF v_mine_total = 0 THEN
    INSERT INTO "livepoll"."poll_tallies" ("poll_id", "respondent_count", "version")
    VALUES (p_poll_id, 1, 1)
    ON CONFLICT ("poll_id") DO UPDATE
      SET "respondent_count" = "livepoll"."poll_tallies"."respondent_count" + 1,
          "version" = "livepoll"."poll_tallies"."version" + 1;
  ELSE
    UPDATE "livepoll"."poll_tallies"
      SET "version" = "version" + 1
    WHERE "poll_id" = p_poll_id;
  END IF;

  RETURN 'ok';
END;
$$;

-- ---------------------------------------------------------------------------
-- THE TORN BROADCAST, which B4 shipped and a review found.
--
-- B4's triggers were plain `AFTER UPDATE ... FOR EACH ROW`, which fire at the
-- end of each STATEMENT. `cast_vote`'s move case is two separate UPDATEs, so
-- the first firing read the options mid-transaction: the old answer already
-- decremented, the new one not yet incremented. That message carries a total
-- one lower than any state the database was ever in — a phantom lost update,
-- delivered to every spectator, corrected a few milliseconds later by the
-- second message. On a projected counter it is indistinguishable from the bug
-- this project is about.
--
-- CONSTRAINT TRIGGERS, DEFERRED TO COMMIT. The only kind of trigger Postgres
-- will defer, and deferral is the whole point: at commit every statement in
-- the transaction has run, so there is no partial state left to read. They
-- still fire per row, so a move still produces two messages — but both now
-- carry the same final snapshot and the same version, and the client discards
-- the second as not-newer rather than applying a different answer.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS "options_broadcast_tally" ON "livepoll"."options";
DROP TRIGGER IF EXISTS "poll_tallies_broadcast_tally"
  ON "livepoll"."poll_tallies";

CREATE CONSTRAINT TRIGGER "options_broadcast_tally"
AFTER UPDATE ON "livepoll"."options"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "livepoll"."broadcast_tally"();

-- Any column, not just `respondent_count`: a move now bumps `version` without
-- touching the count, and `UPDATE OF respondent_count` would not see it.
CREATE CONSTRAINT TRIGGER "poll_tallies_broadcast_tally"
AFTER INSERT OR UPDATE ON "livepoll"."poll_tallies"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "livepoll"."broadcast_tally"();

-- ---------------------------------------------------------------------------
-- `broadcast_tally`, replaced to carry the version.
--
-- Otherwise unchanged from B4, including the payload rule that is the security
-- design of the realtime path: a hidden tally's counts never go on a public
-- topic, and `respondent_count` and `last_vote_at` always do.
--
-- The DELETE branch B4's version carried is gone with its comment. There was
-- never a DELETE trigger, so it was unreachable code describing a cascade that
-- does not route through here — the review noted it and could not fix it,
-- because editing an applied migration breaks Prisma's checksum. This is the
-- right place to drop it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "livepoll"."broadcast_tally"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_poll_id uuid;
  v_show_results boolean;
  v_respondents integer;
  v_version integer;
  v_options jsonb;
  v_last_vote_at timestamptz;
BEGIN
  v_poll_id := NEW."poll_id";
  IF v_poll_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT "show_results_before_vote" INTO v_show_results
  FROM "livepoll"."polls" WHERE "id" = v_poll_id;

  -- Deleted inside this transaction. Nothing a subscriber could use.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT coalesce("respondent_count", 0), coalesce("version", 0)
    INTO v_respondents, v_version
  FROM "livepoll"."poll_tallies" WHERE "poll_id" = v_poll_id;

  -- No tally row at all: treat it as the zero state rather than sending nulls.
  v_respondents := coalesce(v_respondents, 0);
  v_version := coalesce(v_version, 0);

  SELECT max("created_at") INTO v_last_vote_at
  FROM "livepoll"."votes" WHERE "poll_id" = v_poll_id;

  IF v_show_results THEN
    SELECT jsonb_agg(
             jsonb_build_object('id', o."id", 'voteCount', o."vote_count")
             ORDER BY o."position"
           )
      INTO v_options
    FROM "livepoll"."options" o
    WHERE o."poll_id" = v_poll_id;
  ELSE
    v_options := NULL;
  END IF;

  /*
   * A failed broadcast must never fail a vote. Realtime's message partitions
   * are created by CLIENTS on connect, so `realtime.send` fails whenever
   * nobody is subscribed — the normal state of a freshly shared poll.
   *
   * B4 measured that `realtime.send` catches this itself and emits
   * `WarnSendingBroadcastMessage` rather than raising, so this handler has
   * never actually fired. It stays for the failure modes it does not handle:
   * the vote is the durable truth and a dropped message costs one stale tally
   * until the next vote or B6's reconnect refetch.
   */
  BEGIN
    PERFORM "realtime"."send"(
      payload => jsonb_build_object(
        'pollId', v_poll_id,
        'version', v_version,
        'respondentCount', v_respondents,
        'options', v_options,
        'lastVoteAt', to_char(
          v_last_vote_at AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ),
        'at', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ),
      event => 'tally',
      topic => 'poll:' || v_poll_id::text,
      private => false
    );
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'livepoll.broadcast_tally: send failed for poll % (%)',
        v_poll_id, SQLERRM;
  END;

  RETURN NULL;
END;
$$;

-- `broadcast_tally` is recreated above, so its default PUBLIC grant is back.
-- B4's reasoning holds: it is SECURITY DEFINER and must not be callable by a
-- published key.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION "livepoll"."broadcast_tally"() FROM PUBLIC;
    REVOKE ALL ON FUNCTION "livepoll"."cast_vote"(uuid, uuid, text, text)
      FROM PUBLIC;
  END IF;
END
$$;
