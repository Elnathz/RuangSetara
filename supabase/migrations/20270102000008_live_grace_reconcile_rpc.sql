-- Atomic grace-period reconciliation for empty Live rooms (TDD §7.1 line 312, PR #47).
-- Checks status='active', matching room_epoch, 0 joined humans, and 0 unexpired reservations
-- inside one transaction (locking system_capacity -> meetings -> meeting_members) before
-- transitioning the meeting to 'ended' and releasing the single active_room_id slot.

CREATE OR REPLACE FUNCTION public.reconcile_empty_meeting_after_grace(
  p_meeting_id uuid,
  p_expected_epoch integer DEFAULT NULL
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
  IF p_meeting_id IS NULL OR (p_expected_epoch IS NOT NULL AND p_expected_epoch < 1) THEN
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

  IF p_expected_epoch IS NOT NULL AND v_meeting.room_epoch <> p_expected_epoch THEN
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
