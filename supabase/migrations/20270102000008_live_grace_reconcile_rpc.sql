-- Atomic grace-period reconciliation for empty Live rooms + epoch-returning webhook wrappers
-- (TDD §7.1 line 312, PR #47).
--
-- 1. public.reconcile_empty_meeting_after_grace(p_meeting_id, p_expected_epoch):
--    Strictly requires a positive p_expected_epoch (never NULL). Inside one transaction
--    (locking system_capacity -> meetings -> meeting_members), verifies status='active',
--    room_epoch = p_expected_epoch, 0 joined humans, and 0 unexpired reservations (using
--    clock_timestamp() after lock acquisition) before ending the meeting and unlocking
--    system_capacity.active_room_id.
--
-- 2. public.process_livekit_webhook_event_with_epoch(...) and
--    public.reconcile_livekit_participant_absent_with_epoch(...):
--    Run the existing webhook RPCs inside the same transaction (while the meetings FOR UPDATE
--    row lock is still held) and return the authoritative room_epoch of the associated meeting
--    so fallback grace timers always pin the exact epoch of the leave event.

DROP FUNCTION IF EXISTS public.reconcile_empty_meeting_after_grace(uuid, integer);

CREATE OR REPLACE FUNCTION public.reconcile_empty_meeting_after_grace(
  p_meeting_id uuid,
  p_expected_epoch integer
)
RETURNS TABLE (
  outcome text,
  provider_room text,
  joined_count integer,
  latest_reserved_until timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_meeting public.meetings%ROWTYPE;
  v_now timestamptz;
  v_joined integer := 0;
  v_reserved integer := 0;
  v_latest_reserved timestamptz := NULL;
BEGIN
  IF p_meeting_id IS NULL OR p_expected_epoch IS NULL OR p_expected_epoch < 1 THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  -- Global lock order: system_capacity -> meetings -> meeting_members.
  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id
  FOR UPDATE;

  IF NOT FOUND OR v_meeting.status <> 'active' THEN
    RETURN QUERY SELECT 'skip_not_active'::text, NULL::text, 0, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_meeting.room_epoch <> p_expected_epoch THEN
    RETURN QUERY SELECT 'skip_epoch_mismatch'::text, v_meeting.provider_room, 0, NULL::timestamptz;
    RETURN;
  END IF;

  -- Measure wall-clock time AFTER acquiring row locks to avoid stale transaction start time.
  v_now := clock_timestamp();

  SELECT
    count(*) FILTER (WHERE mm.state = 'joined')::integer,
    count(*) FILTER (WHERE mm.state = 'reserved' AND mm.reserved_until > v_now)::integer,
    max(mm.reserved_until) FILTER (WHERE mm.state = 'reserved' AND mm.reserved_until > v_now)
  INTO v_joined, v_reserved, v_latest_reserved
  FROM public.meeting_members mm
  WHERE mm.meeting_id = v_meeting.id;

  IF v_joined > 0 THEN
    RETURN QUERY SELECT 'skip_humans_present'::text, v_meeting.provider_room, v_joined, v_latest_reserved;
    RETURN;
  END IF;

  IF v_reserved > 0 THEN
    RETURN QUERY SELECT 'pending_reservation'::text, v_meeting.provider_room, 0, v_latest_reserved;
    RETURN;
  END IF;

  -- Atomically end meeting, expire stale seats, and unlock the global active room slot.
  UPDATE public.meetings m
  SET
    status = 'ended',
    ended_at = coalesce(m.ended_at, v_now)
  WHERE m.id = v_meeting.id;

  UPDATE public.meeting_members mm
  SET
    state = 'left',
    reserved_until = NULL,
    left_at = coalesce(mm.left_at, v_now)
  WHERE mm.meeting_id = v_meeting.id
    AND mm.state IN ('reserved', 'joined');

  UPDATE public.system_capacity sc
  SET active_room_id = NULL
  WHERE sc.resource_key = 'global'
    AND sc.active_room_id = v_meeting.id;

  RETURN QUERY SELECT 'ended'::text, v_meeting.provider_room, 0, NULL::timestamptz;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reconcile_empty_meeting_after_grace(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_empty_meeting_after_grace(uuid, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.process_livekit_webhook_event_with_epoch(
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
  should_kick boolean,
  room_epoch integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_res record;
  v_epoch integer := NULL;
BEGIN
  SELECT *
  INTO v_res
  FROM public.process_livekit_webhook_event(
    p_event_id,
    p_event_type,
    p_room_name,
    p_participant_identity,
    p_event_created_at,
    p_participant_sid
  )
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Outer transaction still holds meetings FOR UPDATE lock acquired by process_livekit_webhook_event,
  -- so m.room_epoch reflects the exact epoch of the processed leave/join/end event.
  IF v_res.meeting_id IS NOT NULL THEN
    SELECT m.room_epoch
    INTO v_epoch
    FROM public.meetings m
    WHERE m.id = v_res.meeting_id;
  END IF;

  RETURN QUERY
  SELECT
    v_res.outcome,
    v_res.meeting_id,
    v_res.room_name,
    v_res.participant_identity,
    v_res.should_kick,
    v_epoch;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.process_livekit_webhook_event_with_epoch(text, text, text, text, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_livekit_webhook_event_with_epoch(text, text, text, text, timestamptz, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_livekit_participant_absent_with_epoch(
  p_event_id text
)
RETURNS TABLE (
  outcome text,
  meeting_id uuid,
  participant_identity text,
  room_epoch integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_res record;
  v_epoch integer := NULL;
BEGIN
  SELECT *
  INTO v_res
  FROM public.reconcile_livekit_participant_absent(p_event_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_res.meeting_id IS NOT NULL THEN
    SELECT m.room_epoch
    INTO v_epoch
    FROM public.meetings m
    WHERE m.id = v_res.meeting_id;
  END IF;

  RETURN QUERY
  SELECT
    v_res.outcome,
    v_res.meeting_id,
    v_res.participant_identity,
    v_epoch;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reconcile_livekit_participant_absent_with_epoch(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_livekit_participant_absent_with_epoch(text)
  TO service_role;
