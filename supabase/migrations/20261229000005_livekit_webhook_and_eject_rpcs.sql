-- ============================================================================
-- RuangSetara P0 — LiveKit Webhook, Idempotency & Host Eject RPC Helpers (S2-03)
-- Forward-only migration (does not modify 000001 or 000002).
-- ============================================================================

-- Track provider event metadata in LiveKit's own clock domain so delayed or
-- same-second out-of-order webhooks never collide with Postgres now() or newer
-- participant connections (sid).
ALTER TABLE public.meeting_members
  ADD COLUMN IF NOT EXISTS last_provider_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_provider_event_type text,
  ADD COLUMN IF NOT EXISTS last_participant_sid text;

-- Durable idempotency ledger for signed LiveKit webhook events (TDD §7.2).
CREATE SEQUENCE IF NOT EXISTS public.livekit_webhook_events_applied_seq;

-- Strictly server-side (service_role only).
CREATE TABLE IF NOT EXISTS public.livekit_webhook_events (
  event_id text PRIMARY KEY
    CHECK (char_length(btrim(event_id)) BETWEEN 1 AND 128),
  event_type text NOT NULL
    CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 64),
  meeting_id uuid REFERENCES public.meetings(id) ON DELETE SET NULL,
  room_name text,
  participant_identity text,
  participant_sid text,
  event_created_at timestamptz,
  outcome text NOT NULL
    CHECK (char_length(btrim(outcome)) BETWEEN 1 AND 64),
  should_kick boolean NOT NULL DEFAULT false,
  kick_completed_at timestamptz,
  processed_at timestamptz NOT NULL DEFAULT now(),
  applied_seq bigint NOT NULL DEFAULT 0
);

-- Ensure forward compatibility if an earlier S2-03 draft was already applied in dev.
ALTER TABLE public.livekit_webhook_events
  ADD COLUMN IF NOT EXISTS meeting_id uuid REFERENCES public.meetings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS participant_sid text,
  ADD COLUMN IF NOT EXISTS should_kick boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kick_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS applied_seq bigint NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_livekit_webhook_events_processed_at
  ON public.livekit_webhook_events (processed_at DESC);

CREATE INDEX IF NOT EXISTS idx_livekit_webhook_events_sid_lookup
  ON public.livekit_webhook_events (meeting_id, participant_identity, participant_sid, event_type)
  WHERE meeting_id IS NOT NULL AND participant_sid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_livekit_webhook_events_member_seq
  ON public.livekit_webhook_events (meeting_id, participant_identity, applied_seq DESC)
  WHERE meeting_id IS NOT NULL AND participant_identity IS NOT NULL;

ALTER TABLE public.livekit_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.livekit_webhook_events FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.livekit_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.livekit_webhook_events TO service_role;

-- ---------------------------------------------------------------------------
-- 1. Host-only eject meeting member (atomic state revocation + block rejoin)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.eject_meeting_member(
  p_meeting_id uuid,
  p_target_user_id uuid
)
RETURNS TABLE (
  meeting_id uuid,
  target_user_id uuid,
  provider_room text,
  state text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meeting public.meetings%ROWTYPE;
  v_member public.meeting_members%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_meeting_id IS NULL OR p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF p_target_user_id = v_uid THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_meeting.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF v_meeting.status <> 'active' THEN
    RAISE EXCEPTION 'ROOM_NOT_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_member
  FROM public.meeting_members mm
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotent: keep ejected state intact and ensure reservation is cleared.
  UPDATE public.meeting_members mm
  SET
    state = 'ejected',
    reserved_until = NULL,
    left_at = coalesce(mm.left_at, now()),
    last_seen_at = now()
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id = p_target_user_id;

  RETURN QUERY
  SELECT v_meeting.id, p_target_user_id, v_meeting.provider_room, 'ejected'::text;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.eject_meeting_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eject_meeting_member(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Idempotent LiveKit webhook processor (service_role ONLY)
-- Lock order matches all other meeting RPCs:
--   system_capacity (only on room_finished) -> meetings -> meeting_members.
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.process_livekit_webhook_event(text, text, text, text, timestamptz);

CREATE OR REPLACE FUNCTION public.process_livekit_webhook_event(
  p_event_id text,
  p_event_type text,
  p_room_name text DEFAULT NULL,
  p_participant_identity text DEFAULT NULL,
  p_event_created_at timestamptz DEFAULT NULL,
  p_participant_sid text DEFAULT NULL
)
RETURNS TABLE (
  outcome text,
  meeting_id uuid,
  room_name text,
  participant_identity text,
  should_kick boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event_id text := btrim(coalesce(p_event_id, ''));
  v_event_type text := btrim(coalesce(p_event_type, ''));
  v_room_name text := nullif(btrim(coalesce(p_room_name, '')), '');
  v_identity text := nullif(btrim(coalesce(p_participant_identity, '')), '');
  v_sid text := nullif(btrim(coalesce(p_participant_sid, '')), '');
  v_inserted_id text;
  v_existing_event public.livekit_webhook_events%ROWTYPE;
  v_meeting public.meetings%ROWTYPE;
  v_member public.meeting_members%ROWTYPE;
  v_target_uid uuid;
  v_active_count integer;
  v_last_left_seq bigint := 0;
  v_open_sids integer := 0;
  v_open_null_joins integer := 0;
  v_unmatched_null_leaves integer := 0;
  v_sid_was_joined boolean := false;
  v_other_active_sid text;
  v_retry_kick boolean := false;
  v_outcome text := 'ignored_event_type';
  v_meeting_id uuid := NULL;
  v_should_kick boolean := false;
BEGIN
  IF v_event_id = '' OR char_length(v_event_id) > 128 OR v_event_type = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.livekit_webhook_events (
    event_id,
    event_type,
    room_name,
    participant_identity,
    participant_sid,
    event_created_at,
    outcome
  )
  VALUES (
    v_event_id,
    left(v_event_type, 64),
    v_room_name,
    v_identity,
    v_sid,
    p_event_created_at,
    'processing'
  )
  ON CONFLICT (event_id) DO NOTHING
  RETURNING event_id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    SELECT *
    INTO v_existing_event
    FROM public.livekit_webhook_events e
    WHERE e.event_id = v_event_id;

    -- Retry pending SFU kick if a previous delivery committed DB state but failed to kick.
    -- Re-evaluate non-permanent blocks so a user who later obtained a valid seat is not kicked.
    IF FOUND AND v_existing_event.should_kick AND v_existing_event.kick_completed_at IS NULL THEN
      IF v_existing_event.outcome IN ('ejected_blocked', 'room_ended_blocked') THEN
        RETURN QUERY
        SELECT
          'duplicate_kick_retry'::text,
          v_existing_event.meeting_id,
          v_existing_event.room_name,
          v_existing_event.participant_identity,
          true;
        RETURN;
      END IF;

      IF v_existing_event.meeting_id IS NOT NULL
        AND v_existing_event.participant_identity IS NOT NULL
        AND v_existing_event.participant_identity ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT *
        INTO v_meeting
        FROM public.meetings m
        WHERE m.id = v_existing_event.meeting_id
        FOR UPDATE;

        IF FOUND THEN
          IF v_meeting.status IN ('ended', 'cancelled') THEN
            v_retry_kick := true;
          ELSIF v_meeting.status = 'active' THEN
            v_target_uid := v_existing_event.participant_identity::uuid;

            SELECT *
            INTO v_member
            FROM public.meeting_members mm
            WHERE mm.meeting_id = v_meeting.id
              AND mm.user_id = v_target_uid
            FOR UPDATE;

            IF NOT FOUND THEN
              v_retry_kick := true;
            ELSIF v_member.state = 'ejected' THEN
              v_retry_kick := true;
            ELSIF v_member.state = 'joined'
              OR (v_member.state = 'reserved' AND v_member.reserved_until > now()) THEN
              v_retry_kick := false;
            ELSE
              -- Fail closed for left/expired members (including room_full_blocked) so no
              -- uncounted participant remains in LiveKit without holding a valid DB seat.
              v_retry_kick := true;
            END IF;
          END IF;
        END IF;
      END IF;

      IF v_retry_kick THEN
        RETURN QUERY
        SELECT
          'duplicate_kick_retry'::text,
          v_existing_event.meeting_id,
          v_existing_event.room_name,
          v_existing_event.participant_identity,
          true;
        RETURN;
      END IF;

      UPDATE public.livekit_webhook_events e
      SET kick_completed_at = coalesce(e.kick_completed_at, now())
      WHERE e.event_id = v_event_id;

      RETURN QUERY
      SELECT 'duplicate_kick_superseded'::text, v_existing_event.meeting_id, v_existing_event.room_name, v_existing_event.participant_identity, false;
      RETURN;
    END IF;

    -- Retry pending provider roster reconciliation if a previous delivery failed with 503.
    IF FOUND
      AND v_existing_event.event_type = 'participant_left'
      AND v_existing_event.outcome = 'left_ambiguous_reconcile' THEN
      RETURN QUERY
      SELECT
        'left_ambiguous_reconcile'::text,
        v_existing_event.meeting_id,
        v_existing_event.room_name,
        v_existing_event.participant_identity,
        false;
      RETURN;
    END IF;

    RETURN QUERY
    SELECT 'duplicate'::text, NULL::uuid, v_room_name, v_identity, false;
    RETURN;
  END IF;

  IF v_event_type = 'participant_joined' THEN
    IF v_room_name IS NULL THEN
      v_outcome := 'ignored_unknown_room';
    ELSIF v_identity IS NULL THEN
      v_outcome := 'ignored_non_user_identity';
    ELSIF v_identity LIKE 'rs-bot-%' THEN
      v_outcome := 'ignored_bot';
    ELSIF v_identity !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_outcome := 'ignored_non_user_identity';
    ELSE
      SELECT *
      INTO v_meeting
      FROM public.meetings m
      WHERE m.provider_room = v_room_name
      FOR UPDATE;

      IF NOT FOUND THEN
        v_outcome := 'ignored_unknown_room';
      ELSIF v_meeting.status IN ('ended', 'cancelled') THEN
        -- Kick users joining a closed/cancelled room with an unexpired token.
        v_meeting_id := v_meeting.id;
        v_outcome := 'room_ended_blocked';
        v_should_kick := true;
      ELSIF v_meeting.status <> 'active' THEN
        v_meeting_id := v_meeting.id;
        v_outcome := 'ignored_room_not_active';
      ELSE
        v_meeting_id := v_meeting.id;
        v_target_uid := v_identity::uuid;

        -- Expire stale seat reservations before evaluating capacity.
        UPDATE public.meeting_members mm
        SET state = 'left',
            left_at = coalesce(mm.left_at, now()),
            reserved_until = NULL
        WHERE mm.meeting_id = v_meeting.id
          AND mm.state = 'reserved'
          AND mm.reserved_until <= now();

        SELECT *
        INTO v_member
        FROM public.meeting_members mm
        WHERE mm.meeting_id = v_meeting.id
          AND mm.user_id = v_target_uid
        FOR UPDATE;

        IF NOT FOUND THEN
          v_outcome := 'unauthorized_blocked';
          v_should_kick := true;
        ELSIF v_member.state = 'ejected' THEN
          v_outcome := 'ejected_blocked';
          v_should_kick := true;
        -- Per-SID ledger check eliminates ghost seats and same-second resurrections
        -- even when multiple connections leave/join out of order.
        ELSIF v_sid IS NOT NULL AND EXISTS (
          SELECT 1
          FROM public.livekit_webhook_events e
          WHERE e.meeting_id = v_meeting.id
            AND e.participant_identity = v_identity
            AND e.participant_sid = v_sid
            AND e.event_type = 'participant_left'
        ) THEN
          v_outcome := 'ignored_stale';
        ELSIF p_event_created_at IS NOT NULL
          AND v_member.last_provider_event_at IS NOT NULL
          AND p_event_created_at < v_member.last_provider_event_at
          AND (
            v_sid IS NULL
            OR v_member.last_participant_sid IS NULL
            OR v_sid = v_member.last_participant_sid
          ) THEN
          v_outcome := 'ignored_stale';
        ELSIF v_member.state = 'joined'
          AND p_event_created_at IS NOT NULL
          AND v_member.last_provider_event_at IS NOT NULL
          AND p_event_created_at = v_member.last_provider_event_at
          AND v_sid IS NOT NULL
          AND v_member.last_participant_sid IS NOT NULL
          AND v_sid <> v_member.last_participant_sid THEN
          -- Keep existing last_participant_sid intact on same-second concurrent join.
          v_outcome := 'joined_concurrent_sid';
        ELSIF v_member.state = 'left' THEN
          SELECT count(*)::integer
          INTO v_active_count
          FROM public.meeting_members mm
          WHERE mm.meeting_id = v_meeting.id
            AND mm.user_id <> v_target_uid
            AND (
              mm.state = 'joined'
              OR (mm.state = 'reserved' AND mm.reserved_until > now())
            );

          IF v_active_count >= 10 THEN
            v_outcome := 'room_full_blocked';
            v_should_kick := true;
          ELSE
            UPDATE public.meeting_members mm
            SET
              state = 'joined',
              reserved_until = NULL,
              first_joined_at = coalesce(mm.first_joined_at, now()),
              last_seen_at = now(),
              left_at = NULL,
              last_provider_event_at = CASE
                WHEN p_event_created_at IS NULL THEN mm.last_provider_event_at
                WHEN mm.last_provider_event_at IS NULL THEN p_event_created_at
                ELSE greatest(mm.last_provider_event_at, p_event_created_at)
              END,
              last_provider_event_type = CASE
                WHEN p_event_created_at IS NOT NULL THEN 'participant_joined'
                ELSE mm.last_provider_event_type
              END,
              last_participant_sid = CASE
                WHEN v_sid IS NOT NULL THEN v_sid
                ELSE mm.last_participant_sid
              END
            WHERE mm.meeting_id = v_meeting.id
              AND mm.user_id = v_target_uid;

            v_outcome := 'joined';
          END IF;
        ELSE
          UPDATE public.meeting_members mm
          SET
            state = 'joined',
            reserved_until = NULL,
            first_joined_at = coalesce(mm.first_joined_at, now()),
            last_seen_at = now(),
            left_at = NULL,
            last_provider_event_at = CASE
              WHEN p_event_created_at IS NULL THEN mm.last_provider_event_at
              WHEN mm.last_provider_event_at IS NULL THEN p_event_created_at
              ELSE greatest(mm.last_provider_event_at, p_event_created_at)
            END,
            last_provider_event_type = CASE
              WHEN p_event_created_at IS NOT NULL THEN 'participant_joined'
              ELSE mm.last_provider_event_type
            END,
            last_participant_sid = CASE
              WHEN v_sid IS NOT NULL THEN v_sid
              ELSE mm.last_participant_sid
            END
          WHERE mm.meeting_id = v_meeting.id
            AND mm.user_id = v_target_uid;

          v_outcome := 'joined';
        END IF;
      END IF;
    END IF;

  ELSIF v_event_type = 'participant_left' THEN
    IF v_room_name IS NULL THEN
      v_outcome := 'ignored_unknown_room';
    ELSIF v_identity IS NULL THEN
      v_outcome := 'ignored_non_user_identity';
    ELSIF v_identity LIKE 'rs-bot-%' THEN
      v_outcome := 'ignored_bot';
    ELSIF v_identity !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_outcome := 'ignored_non_user_identity';
    ELSE
      SELECT *
      INTO v_meeting
      FROM public.meetings m
      WHERE m.provider_room = v_room_name
      FOR UPDATE;

      IF NOT FOUND THEN
        v_outcome := 'ignored_unknown_room';
      ELSIF v_meeting.status <> 'active' THEN
        v_meeting_id := v_meeting.id;
        v_outcome := 'ignored_room_not_active';
      ELSE
        v_meeting_id := v_meeting.id;
        v_target_uid := v_identity::uuid;

        SELECT *
        INTO v_member
        FROM public.meeting_members mm
        WHERE mm.meeting_id = v_meeting.id
          AND mm.user_id = v_target_uid
        FOR UPDATE;

        IF NOT FOUND THEN
          v_outcome := 'ignored_unknown_member';
        ELSIF v_member.state = 'ejected' THEN
          v_outcome := 'ignored_ejected';
        ELSIF v_member.state <> 'joined' THEN
          -- Ledger row records meeting_id + participant_sid permanently so a delayed
          -- join for this SID is rejected even if state is reserved/left.
          IF p_event_created_at IS NOT NULL
            AND (
              v_member.last_provider_event_at IS NULL
              OR p_event_created_at > v_member.last_provider_event_at
            ) THEN
            UPDATE public.meeting_members mm
            SET
              last_provider_event_at = p_event_created_at,
              last_provider_event_type = 'participant_left',
              last_participant_sid = coalesce(v_sid, mm.last_participant_sid)
            WHERE mm.meeting_id = v_meeting.id
              AND mm.user_id = v_target_uid;
          END IF;

          v_outcome := 'ignored_not_joined';
        ELSIF p_event_created_at IS NOT NULL
          AND v_member.last_provider_event_at IS NOT NULL
          AND p_event_created_at < v_member.last_provider_event_at
          AND (
            v_sid IS NULL
            OR v_member.last_participant_sid IS NULL
          ) THEN
          v_outcome := 'ignored_stale';
        ELSE
          -- Exact open-connection balance since the last completed leave (v_last_left_seq):
          -- applied_seq is assigned under the meetings FOR UPDATE lock so ordering matches
          -- lock-serialized execution. Both named-SID and null-SID joins are counted, and
          -- only live-concurrent null-SID leaves (outcome = 'left_other_sid_active') reduce
          -- the balance, so timestamp-stale rejects never cancel an active connection.
          SELECT coalesce(max(e.applied_seq), 0)
          INTO v_last_left_seq
          FROM public.livekit_webhook_events e
          WHERE e.meeting_id = v_meeting.id
            AND e.participant_identity = v_identity
            AND e.event_type = 'participant_left'
            AND (
              e.outcome = 'left'
              OR (e.outcome = 'ignored_not_joined' AND e.participant_sid IS NULL)
            );

          SELECT
            count(DISTINCT j.participant_sid)::integer,
            (array_agg(j.participant_sid ORDER BY j.applied_seq DESC))[1]
          INTO v_open_sids, v_other_active_sid
          FROM public.livekit_webhook_events j
          WHERE j.meeting_id = v_meeting.id
            AND j.participant_identity = v_identity
            AND j.applied_seq > v_last_left_seq
            AND j.event_type = 'participant_joined'
            AND j.outcome IN ('joined', 'joined_concurrent_sid')
            AND j.participant_sid IS NOT NULL
            AND (v_sid IS NULL OR j.participant_sid <> v_sid)
            AND NOT EXISTS (
              SELECT 1
              FROM public.livekit_webhook_events l
              WHERE l.meeting_id = v_meeting.id
                AND l.participant_identity = v_identity
                AND l.applied_seq > v_last_left_seq
                AND l.participant_sid = j.participant_sid
                AND l.event_type = 'participant_left'
            );

          SELECT count(*)::integer
          INTO v_open_null_joins
          FROM public.livekit_webhook_events j
          WHERE j.meeting_id = v_meeting.id
            AND j.participant_identity = v_identity
            AND j.applied_seq > v_last_left_seq
            AND j.event_type = 'participant_joined'
            AND j.outcome IN ('joined', 'joined_concurrent_sid')
            AND j.participant_sid IS NULL;

          SELECT count(*)::integer
          INTO v_unmatched_null_leaves
          FROM public.livekit_webhook_events l
          WHERE l.meeting_id = v_meeting.id
            AND l.participant_identity = v_identity
            AND l.applied_seq > v_last_left_seq
            AND l.event_type = 'participant_left'
            AND l.participant_sid IS NULL
            AND l.outcome IN ('left_other_sid_active', 'left_ambiguous_reconcile');

          IF v_sid IS NULL THEN
            v_unmatched_null_leaves := v_unmatched_null_leaves + 1;
          ELSE
            SELECT EXISTS (
              SELECT 1
              FROM public.livekit_webhook_events j
              WHERE j.meeting_id = v_meeting.id
                AND j.participant_identity = v_identity
                AND j.applied_seq > v_last_left_seq
                AND j.event_type = 'participant_joined'
                AND j.outcome IN ('joined', 'joined_concurrent_sid')
                AND j.participant_sid = v_sid
            )
            INTO v_sid_was_joined;
          END IF;

          IF (v_open_sids + v_open_null_joins - v_unmatched_null_leaves) > 0 THEN
            UPDATE public.meeting_members mm
            SET
              last_seen_at = now(),
              last_participant_sid = coalesce(v_other_active_sid, mm.last_participant_sid)
            WHERE mm.meeting_id = v_meeting.id
              AND mm.user_id = v_target_uid;

            -- Signal provider roster reconciliation when connection identity is ambiguous
            -- (null-SID leave, or unseen SID while null-SID joins exist).
            IF v_sid IS NULL OR (v_open_null_joins > 0 AND NOT v_sid_was_joined) THEN
              v_outcome := 'left_ambiguous_reconcile';
            ELSE
              v_outcome := 'left_other_sid_active';
            END IF;
          ELSE
            UPDATE public.meeting_members mm
            SET
              state = 'left',
              reserved_until = NULL,
              left_at = now(),
              last_seen_at = now(),
              last_provider_event_at = CASE
                WHEN p_event_created_at IS NULL THEN mm.last_provider_event_at
                WHEN mm.last_provider_event_at IS NULL THEN p_event_created_at
                ELSE greatest(mm.last_provider_event_at, p_event_created_at)
              END,
              last_provider_event_type = CASE
                WHEN p_event_created_at IS NOT NULL THEN 'participant_left'
                ELSE mm.last_provider_event_type
              END,
              last_participant_sid = CASE
                WHEN v_sid IS NOT NULL THEN v_sid
                ELSE mm.last_participant_sid
              END
            WHERE mm.meeting_id = v_meeting.id
              AND mm.user_id = v_target_uid;

            v_outcome := 'left';
          END IF;
        END IF;
      END IF;
    END IF;

  ELSIF v_event_type = 'room_finished' THEN
    IF v_room_name IS NULL THEN
      v_outcome := 'ignored_unknown_room';
    ELSE
      PERFORM 1
      FROM public.system_capacity sc
      WHERE sc.resource_key = 'global'
      FOR UPDATE;

      SELECT *
      INTO v_meeting
      FROM public.meetings m
      WHERE m.provider_room = v_room_name
      FOR UPDATE;

      IF NOT FOUND THEN
        v_outcome := 'ignored_unknown_room';
      ELSIF v_meeting.status = 'active' THEN
        v_meeting_id := v_meeting.id;

        UPDATE public.meetings m
        SET status = 'ended', ended_at = coalesce(m.ended_at, now())
        WHERE m.id = v_meeting.id;

        UPDATE public.meeting_members mm
        SET
          state = 'left',
          reserved_until = NULL,
          left_at = coalesce(mm.left_at, now())
        WHERE mm.meeting_id = v_meeting.id
          AND mm.state IN ('reserved', 'joined');

        UPDATE public.system_capacity sc
        SET active_room_id = NULL
        WHERE sc.resource_key = 'global'
          AND sc.active_room_id = v_meeting.id;

        v_outcome := 'room_ended';
      ELSE
        v_meeting_id := v_meeting.id;
        v_outcome := 'ignored_room_not_active';
      END IF;
    END IF;
  END IF;

  UPDATE public.livekit_webhook_events e
  SET
    outcome = v_outcome,
    meeting_id = v_meeting_id,
    participant_sid = v_sid,
    should_kick = v_should_kick,
    applied_seq = nextval('public.livekit_webhook_events_applied_seq')
  WHERE e.event_id = v_event_id;

  RETURN QUERY
  SELECT v_outcome, v_meeting_id, v_room_name, v_identity, v_should_kick;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.process_livekit_webhook_event(text, text, text, text, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_livekit_webhook_event(text, text, text, text, timestamptz, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Mark pending webhook kick as completed after SFU removeParticipant (service_role ONLY)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_livekit_webhook_kick_completed(p_event_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.livekit_webhook_events e
  SET kick_completed_at = coalesce(e.kick_completed_at, now())
  WHERE e.event_id = btrim(coalesce(p_event_id, ''))
    AND e.should_kick = true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_livekit_webhook_kick_completed(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_livekit_webhook_kick_completed(text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 3b. Reconcile ambiguous participant_left after LiveKit roster confirms absent (service_role ONLY)
-- Lock order: meetings -> meeting_members -> livekit_webhook_events.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reconcile_livekit_participant_absent(p_event_id text)
RETURNS TABLE (
  outcome text,
  meeting_id uuid,
  participant_identity text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event_id text := btrim(coalesce(p_event_id, ''));
  v_event public.livekit_webhook_events%ROWTYPE;
  v_meeting public.meetings%ROWTYPE;
  v_member public.meeting_members%ROWTYPE;
  v_target_uid uuid;
BEGIN
  IF v_event_id = '' THEN
    RETURN;
  END IF;

  SELECT *
  INTO v_event
  FROM public.livekit_webhook_events e
  WHERE e.event_id = v_event_id;

  IF NOT FOUND
    OR v_event.event_type <> 'participant_left'
    OR v_event.outcome <> 'left_ambiguous_reconcile'
    OR v_event.meeting_id IS NULL
    OR v_event.participant_identity IS NULL
    OR v_event.participant_identity !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN QUERY SELECT 'ignored_not_ambiguous'::text, v_event.meeting_id, v_event.participant_identity;
    RETURN;
  END IF;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = v_event.meeting_id
  FOR UPDATE;

  IF NOT FOUND OR v_meeting.status <> 'active' THEN
    RETURN QUERY SELECT 'ignored_room_not_active'::text, v_event.meeting_id, v_event.participant_identity;
    RETURN;
  END IF;

  v_target_uid := v_event.participant_identity::uuid;

  SELECT *
  INTO v_member
  FROM public.meeting_members mm
  WHERE mm.meeting_id = v_meeting.id
    AND mm.user_id = v_target_uid
  FOR UPDATE;

  IF NOT FOUND OR v_member.state <> 'joined' THEN
    RETURN QUERY SELECT 'ignored_not_joined'::text, v_meeting.id, v_event.participant_identity;
    RETURN;
  END IF;

  -- Guard against a newer join that arrived while the LiveKit roster check was in flight.
  IF EXISTS (
    SELECT 1
    FROM public.livekit_webhook_events j
    WHERE j.meeting_id = v_meeting.id
      AND j.participant_identity = v_event.participant_identity
      AND j.event_type = 'participant_joined'
      AND j.outcome IN ('joined', 'joined_concurrent_sid')
      AND j.applied_seq > v_event.applied_seq
  ) THEN
    RETURN QUERY SELECT 'ignored_newer_join'::text, v_meeting.id, v_event.participant_identity;
    RETURN;
  END IF;

  UPDATE public.meeting_members mm
  SET
    state = 'left',
    reserved_until = NULL,
    left_at = now(),
    last_seen_at = now(),
    last_provider_event_at = CASE
      WHEN v_event.event_created_at IS NULL THEN mm.last_provider_event_at
      WHEN mm.last_provider_event_at IS NULL THEN v_event.event_created_at
      ELSE greatest(mm.last_provider_event_at, v_event.event_created_at)
    END,
    last_provider_event_type = 'participant_left',
    last_participant_sid = coalesce(v_event.participant_sid, mm.last_participant_sid)
  WHERE mm.meeting_id = v_meeting.id
    AND mm.user_id = v_target_uid;

  UPDATE public.livekit_webhook_events e
  SET
    outcome = 'left',
    applied_seq = nextval('public.livekit_webhook_events_applied_seq')
  WHERE e.event_id = v_event_id;

  RETURN QUERY SELECT 'left'::text, v_meeting.id, v_event.participant_identity;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reconcile_livekit_participant_absent(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_livekit_participant_absent(text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Bind provider_room to monotonic room_epoch per start attempt (S2-03)
-- Prevents delayed room_finished/participant webhooks from a rolled-back start
-- attempt from ending or contaminating a newer active session.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.start_meeting_with_lock(
  p_meeting_id uuid,
  p_provider_room text
)
RETURNS TABLE (
  id uuid,
  status text,
  provider_room text,
  room_epoch integer,
  context_id text,
  started_at timestamptz,
  was_already_active boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meeting public.meetings%ROWTYPE;
  v_active_room uuid;
  v_next_epoch integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Lock global capacity row first to guarantee at most 1 active room globally.
  SELECT sc.active_room_id
  INTO v_active_room
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_meeting.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Idempotent if this exact meeting is already active.
  IF v_meeting.status = 'active' THEN
    RETURN QUERY
    SELECT
      v_meeting.id,
      v_meeting.status,
      v_meeting.provider_room,
      v_meeting.room_epoch,
      v_meeting.context_id,
      v_meeting.started_at,
      true;
    RETURN;
  END IF;

  IF v_meeting.status <> 'scheduled' THEN
    RAISE EXCEPTION 'ROOM_NOT_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  IF v_active_room IS NOT NULL AND v_active_room <> p_meeting_id THEN
    RAISE EXCEPTION 'ROOM_BUSY' USING ERRCODE = 'P0001';
  END IF;

  -- Always derive a unique epoch-bound room name server-side (p_provider_room is kept
  -- only for RPC signature compatibility and never trusted).
  v_next_epoch := v_meeting.room_epoch + 1;

  UPDATE public.meetings m
  SET
    status = 'active',
    provider_room = 'rs-room-' || p_meeting_id::text || '-e' || v_next_epoch::text,
    room_epoch = v_next_epoch,
    started_at = coalesce(m.started_at, now())
  WHERE m.id = p_meeting_id
  RETURNING * INTO v_meeting;

  UPDATE public.system_capacity sc
  SET active_room_id = p_meeting_id
  WHERE sc.resource_key = 'global';

  INSERT INTO public.meeting_members (meeting_id, user_id, role, state, reserved_until, last_seen_at)
  VALUES (p_meeting_id, v_uid, 'host', 'reserved', now() + interval '60 seconds', now())
  ON CONFLICT ON CONSTRAINT meeting_members_pkey
  DO UPDATE SET
    role = 'host',
    state = CASE WHEN public.meeting_members.state = 'joined' THEN 'joined' ELSE 'reserved' END,
    reserved_until = now() + interval '60 seconds',
    last_seen_at = now();

  RETURN QUERY
  SELECT
    v_meeting.id,
    v_meeting.status,
    v_meeting.provider_room,
    v_meeting.room_epoch,
    v_meeting.context_id,
    v_meeting.started_at,
    false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.start_meeting_with_lock(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_meeting_with_lock(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rollback_meeting_start(p_meeting_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meeting public.meetings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id
  FOR UPDATE;

  IF NOT FOUND OR v_meeting.host_id <> v_uid OR v_meeting.status <> 'active' THEN
    RETURN;
  END IF;

  -- Never roll back if any participant has reserved/joined or host already joined LiveKit.
  IF EXISTS (
    SELECT 1
    FROM public.meeting_members mm
    WHERE mm.meeting_id = p_meeting_id
      AND (mm.user_id <> v_uid OR mm.first_joined_at IS NOT NULL)
  ) THEN
    RETURN;
  END IF;

  -- Clear provider_room so delayed webhooks from the aborted room instance cannot
  -- match while scheduled, while keeping room_epoch strictly monotonic.
  UPDATE public.meetings m
  SET
    status = 'scheduled',
    provider_room = NULL,
    started_at = NULL
  WHERE m.id = p_meeting_id;

  DELETE FROM public.meeting_members mm
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id = v_uid
    AND mm.state = 'reserved'
    AND mm.first_joined_at IS NULL;

  UPDATE public.system_capacity sc
  SET active_room_id = NULL
  WHERE sc.resource_key = 'global'
    AND sc.active_room_id = p_meeting_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rollback_meeting_start(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rollback_meeting_start(uuid) TO authenticated;
