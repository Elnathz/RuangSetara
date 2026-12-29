-- RuangSetara P0 Atomic Meeting Lifecycle RPC Helpers
-- WBS S2-02, S1-14 | FR-03, FR-04, FR-13 | Acuan: TDD v1.1 §5.3, §7.1, §15.2

-- ---------------------------------------------------------------------------
-- 1. Resolve meeting by code (authenticated, minimal non-private metadata)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.resolve_meeting_by_code(p_code text)
RETURNS TABLE (
  id uuid,
  code text,
  title text,
  context_id text,
  scheduled_at timestamptz,
  planned_minutes integer,
  status text,
  is_host boolean,
  participant_count integer,
  max_participants integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_norm text := upper(btrim(coalesce(p_code, '')));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    m.id,
    m.code,
    m.title,
    m.context_id,
    m.scheduled_at,
    m.planned_minutes,
    m.status,
    (m.host_id = v_uid) AS is_host,
    (
      SELECT count(*)::integer
      FROM public.meeting_members mm
      WHERE mm.meeting_id = m.id
        AND (
          mm.state = 'joined'
          OR (mm.state = 'reserved' AND mm.reserved_until > now())
        )
    ) AS participant_count,
    10 AS max_participants
  FROM public.meetings m
  WHERE m.code = v_norm
  LIMIT 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.resolve_meeting_by_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_meeting_by_code(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Start meeting with atomic global 1-active-room lock (TDD §7.1)
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.start_meeting_with_lock(uuid, text);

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

  UPDATE public.meetings m
  SET
    status = 'active',
    provider_room = coalesce(m.provider_room, p_provider_room),
    room_epoch = m.room_epoch + 1,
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

-- ---------------------------------------------------------------------------
-- 2b. Roll back a failed start back to scheduled (never permanently end it)
-- ---------------------------------------------------------------------------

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

  -- Preserve room_epoch monotonically so subsequent start attempts always get a strictly higher epoch.
  UPDATE public.meetings m
  SET
    status = 'scheduled',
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

-- ---------------------------------------------------------------------------
-- 3. Atomic seat reservation (max 10 humans, 60s reservation, eject guard)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reserve_meeting_seat(p_meeting_id uuid)
RETURNS TABLE (
  meeting_id uuid,
  role text,
  provider_room text,
  room_epoch integer,
  context_id text,
  reserved_until timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meeting public.meetings%ROWTYPE;
  v_existing public.meeting_members%ROWTYPE;
  v_active_count integer;
  v_role text;
  v_reserved_until timestamptz := now() + interval '60 seconds';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_meeting.status <> 'active' THEN
    RAISE EXCEPTION 'ROOM_NOT_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  -- Clean up expired seat reservations for this meeting.
  UPDATE public.meeting_members mm
  SET state = 'left', left_at = coalesce(mm.left_at, now()), reserved_until = NULL
  WHERE mm.meeting_id = p_meeting_id
    AND mm.state = 'reserved'
    AND mm.reserved_until <= now();

  SELECT *
  INTO v_existing
  FROM public.meeting_members mm
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id = v_uid;

  IF FOUND AND v_existing.state = 'ejected' THEN
    RAISE EXCEPTION 'ROOM_EJECTED' USING ERRCODE = '42501';
  END IF;

  v_role := CASE WHEN v_meeting.host_id = v_uid THEN 'host' ELSE 'participant' END;

  -- Count other occupied seats (same user rejoining does not consume a second seat).
  SELECT count(*)::integer
  INTO v_active_count
  FROM public.meeting_members mm
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id <> v_uid
    AND (
      mm.state = 'joined'
      OR (mm.state = 'reserved' AND mm.reserved_until > now())
    );

  IF v_active_count >= 10 THEN
    RAISE EXCEPTION 'ROOM_FULL' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.meeting_members (
    meeting_id, user_id, role, state, reserved_until, last_seen_at
  )
  VALUES (
    p_meeting_id, v_uid, v_role, 'reserved', v_reserved_until, now()
  )
  ON CONFLICT ON CONSTRAINT meeting_members_pkey
  DO UPDATE SET
    role = v_role,
    state = CASE WHEN public.meeting_members.state = 'joined' THEN 'joined' ELSE 'reserved' END,
    reserved_until = v_reserved_until,
    last_seen_at = now(),
    left_at = NULL;

  RETURN QUERY
  SELECT
    v_meeting.id,
    v_role,
    v_meeting.provider_room,
    v_meeting.room_epoch,
    v_meeting.context_id,
    v_reserved_until;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reserve_meeting_seat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_meeting_seat(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. End meeting idempotently and release global capacity lock
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.end_meeting_with_unlock(p_meeting_id uuid)
RETURNS TABLE (
  id uuid,
  status text,
  provider_room text,
  ended_at timestamptz
)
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_meeting.host_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF v_meeting.status IN ('scheduled', 'cancelled') THEN
    RAISE EXCEPTION 'ROOM_NOT_ACTIVE' USING ERRCODE = 'P0001';
  END IF;

  IF v_meeting.status <> 'ended' THEN
    UPDATE public.meetings m
    SET status = 'ended', ended_at = coalesce(m.ended_at, now())
    WHERE m.id = p_meeting_id
    RETURNING * INTO v_meeting;

    UPDATE public.meeting_members mm
    SET state = CASE WHEN mm.state = 'ejected' THEN 'ejected' ELSE 'left' END,
        reserved_until = NULL,
        left_at = coalesce(mm.left_at, now())
    WHERE mm.meeting_id = p_meeting_id
      AND mm.state IN ('reserved', 'joined');
  END IF;

  UPDATE public.system_capacity sc
  SET active_room_id = NULL
  WHERE sc.resource_key = 'global'
    AND sc.active_room_id = p_meeting_id;

  RETURN QUERY
  SELECT v_meeting.id, v_meeting.status, v_meeting.provider_room, v_meeting.ended_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.end_meeting_with_unlock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_meeting_with_unlock(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Leave meeting (updates caller's own membership row only)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.leave_meeting_self(p_meeting_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  UPDATE public.meeting_members mm
  SET
    state = CASE WHEN mm.state = 'ejected' THEN 'ejected' ELSE 'left' END,
    reserved_until = NULL,
    left_at = now(),
    last_seen_at = now()
  WHERE mm.meeting_id = p_meeting_id
    AND mm.user_id = v_uid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.leave_meeting_self(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_meeting_self(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Hide meeting from caller's own history (never deletes room for others)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.hide_meeting_history_self(p_meeting_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_meeting public.meetings%ROWTYPE;
  v_is_member boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_meeting
  FROM public.meetings m
  WHERE m.id = p_meeting_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.meeting_members mm
    WHERE mm.meeting_id = p_meeting_id
      AND mm.user_id = v_uid
  ) INTO v_is_member;

  IF v_meeting.host_id <> v_uid AND NOT v_is_member THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_meeting.status = 'active' THEN
    RAISE EXCEPTION 'CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.meeting_members (meeting_id, user_id, role, state, hidden_at, last_seen_at)
  VALUES (
    p_meeting_id,
    v_uid,
    CASE WHEN v_meeting.host_id = v_uid THEN 'host' ELSE 'participant' END,
    'left',
    now(),
    now()
  )
  ON CONFLICT ON CONSTRAINT meeting_members_pkey
  DO UPDATE SET
    hidden_at = coalesce(public.meeting_members.hidden_at, now());
END;
$$;

REVOKE EXECUTE ON FUNCTION public.hide_meeting_history_self(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_meeting_history_self(uuid) TO authenticated;
