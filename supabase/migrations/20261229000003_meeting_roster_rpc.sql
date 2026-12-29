-- RuangSetara P0 Minimal Meeting Roster RPC (TDD §5.3)
-- WBS S2-04 / S2-03 | Returns only { id, display_name, role } for authorized members.

CREATE OR REPLACE FUNCTION public.get_meeting_roster(p_meeting_id uuid)
RETURNS TABLE (
  id uuid,
  display_name text,
  role text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_authorized boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.meetings m
    WHERE m.id = p_meeting_id
      AND m.status = 'active'
      AND (
        m.host_id = v_uid
        OR EXISTS (
          SELECT 1
          FROM public.meeting_members mm
          WHERE mm.meeting_id = m.id
            AND mm.user_id = v_uid
            AND (
              mm.state = 'joined'
              OR (mm.state = 'reserved' AND mm.reserved_until > now())
            )
        )
      )
  ) INTO v_authorized;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    mm.user_id AS id,
    coalesce(p.display_name, 'Peserta RuangSetara') AS display_name,
    mm.role
  FROM public.meeting_members mm
  LEFT JOIN public.profiles p ON p.id = mm.user_id
  WHERE mm.meeting_id = p_meeting_id
    AND (
      mm.state = 'joined'
      OR (mm.state = 'reserved' AND mm.reserved_until > now())
    )
  ORDER BY
    CASE WHEN mm.role = 'host' THEN 0 ELSE 1 END,
    mm.created_at ASC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_meeting_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_meeting_roster(uuid) TO authenticated;
