-- RuangSetara P0 Studio Upload Atomic Disk Reservation RPCs
-- WBS S2-05 | FR-08, FR-13 | Acuan: TDD v1.1 §5.2–5.3, §12.1–12.3, §15.2, §18.2

-- Server-only source verification timestamp (never granted for authenticated UPDATE).
-- Remains NULL until the upload/volume service verifies the file exists on disk.
ALTER TABLE public.studio_assets
  ADD COLUMN IF NOT EXISTS source_verified_at timestamptz;

-- Force all soft-deletes through soft_delete_studio_asset() so disk reservations
-- are released and active jobs cancelled atomically.
REVOKE UPDATE (deleted_at) ON public.studio_assets FROM authenticated;

CREATE INDEX IF NOT EXISTS idx_studio_assets_uploading_created_at
  ON public.studio_assets (created_at)
  WHERE status = 'uploading';

DROP FUNCTION IF EXISTS public.reserve_studio_upload(text, text, text, text, text, text, text, bigint, bigint, bigint);

CREATE OR REPLACE FUNCTION public.reserve_studio_upload(
  p_title text,
  p_topic text,
  p_description text,
  p_context_id text,
  p_original_name text,
  p_source_format text,
  p_bytes bigint
)
RETURNS TABLE (
  asset_id uuid,
  context_id text,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reserved bigint;
  v_released_bytes bigint := 0;
  v_budget_bytes constant bigint := 15000000000; -- 15 GB media budget (TDD §18.2)
  v_upload_ttl constant interval := interval '20 minutes'; -- 5m token start + 10m transfer + 5m buffer
  v_max_active_uploads_per_user constant integer := 3;
  v_active_uploads integer;
  v_worst_case_bytes bigint;
  v_media_type text;
  v_asset_id uuid := gen_random_uuid();
  v_source_key text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_bytes IS NULL OR p_bytes < 1 OR p_bytes > 150000000 THEN
    RAISE EXCEPTION 'UPLOAD_TOO_LARGE' USING ERRCODE = 'P0001';
  END IF;

  IF p_source_format IS NULL OR p_source_format NOT IN ('mp4', 'mp3', 'wav') THEN
    RAISE EXCEPTION 'UNSUPPORTED_MEDIA' USING ERRCODE = 'P0001';
  END IF;

  v_media_type := CASE WHEN p_source_format = 'mp4' THEN 'video' ELSE 'audio' END;
  v_worst_case_bytes := (p_bytes * 3) + 100000000; -- 3x source + 100 MB headroom (TDD §18.2)

  -- Consistent lock order: system_capacity -> studio_assets.
  SELECT sc.reserved_bytes
  INTO v_reserved
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_CAPACITY' USING ERRCODE = 'P0001';
  END IF;

  -- Atomically expire stale uploading reservations (>20 min) and return their budget.
  WITH expired AS (
    UPDATE public.studio_assets a
    SET
      status = 'failed',
      source_verified_at = NULL
    WHERE a.status = 'uploading'
      AND a.source_verified_at IS NULL
      AND a.created_at <= now() - v_upload_ttl
    RETURNING a.bytes
  )
  SELECT coalesce(sum((e.bytes * 3) + 100000000), 0)::bigint
  INTO v_released_bytes
  FROM expired e;

  IF v_released_bytes > 0 THEN
    v_reserved := greatest(0, coalesce(v_reserved, 0) - v_released_bytes);
    UPDATE public.system_capacity sc
    SET reserved_bytes = v_reserved
    WHERE sc.resource_key = 'global';
  END IF;

  -- Prevent a single account from exhausting the global 15 GB media budget.
  SELECT count(*)::integer
  INTO v_active_uploads
  FROM public.studio_assets a
  WHERE a.owner_id = v_uid
    AND a.status = 'uploading';

  IF v_active_uploads >= v_max_active_uploads_per_user THEN
    RAISE EXCEPTION 'UPLOAD_LIMIT_REACHED' USING ERRCODE = 'P0001';
  END IF;

  IF coalesce(v_reserved, 0) + v_worst_case_bytes > v_budget_bytes THEN
    RAISE EXCEPTION 'STORAGE_CAPACITY' USING ERRCODE = 'P0001';
  END IF;

  v_source_key := 'staging/' || v_uid::text || '/' || v_asset_id::text || '.' || p_source_format;

  INSERT INTO public.studio_assets (
    id,
    owner_id,
    title,
    topic,
    description,
    context_id,
    original_name,
    media_type,
    source_format,
    source_key,
    bytes,
    status,
    source_verified_at
  )
  VALUES (
    v_asset_id,
    v_uid,
    p_title,
    p_topic,
    p_description,
    p_context_id,
    p_original_name,
    v_media_type,
    p_source_format,
    v_source_key,
    p_bytes,
    'uploading',
    NULL
  );

  UPDATE public.system_capacity sc
  SET reserved_bytes = greatest(0, coalesce(sc.reserved_bytes, 0) + v_worst_case_bytes)
  WHERE sc.resource_key = 'global';

  RETURN QUERY
  SELECT v_asset_id, p_context_id, 'uploading'::text;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reserve_studio_upload(text, text, text, text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_studio_upload(text, text, text, text, text, text, bigint) TO authenticated;

-- Dedicated reconciler RPC for expired uploading reservations (service_role ONLY).
CREATE OR REPLACE FUNCTION public.release_expired_studio_uploads(
  p_ttl_minutes integer DEFAULT 20
)
RETURNS TABLE (
  released_count integer,
  released_bytes bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ttl_mins integer := greatest(1, coalesce(p_ttl_minutes, 20));
  v_count integer := 0;
  v_bytes bigint := 0;
BEGIN
  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  WITH expired AS (
    UPDATE public.studio_assets a
    SET
      status = 'failed',
      source_verified_at = NULL
    WHERE a.status = 'uploading'
      AND a.source_verified_at IS NULL
      AND a.created_at <= now() - make_interval(mins => v_ttl_mins)
    RETURNING a.bytes
  )
  SELECT
    count(*)::integer,
    coalesce(sum((e.bytes * 3) + 100000000), 0)::bigint
  INTO v_count, v_bytes
  FROM expired e;

  IF v_bytes > 0 THEN
    UPDATE public.system_capacity sc
    SET reserved_bytes = greatest(0, sc.reserved_bytes - v_bytes)
    WHERE sc.resource_key = 'global';
  END IF;

  RETURN QUERY
  SELECT v_count, v_bytes;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.release_expired_studio_uploads(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_expired_studio_uploads(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.soft_delete_studio_asset(p_asset_id uuid)
RETURNS TABLE (
  asset_id uuid,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_asset public.studio_assets%ROWTYPE;
  v_prev_status text;
  v_release_bytes bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  -- Lock system_capacity first to match reserve_studio_upload lock order.
  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = p_asset_id
    AND a.owner_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_prev_status := v_asset.status;

  IF v_asset.status <> 'deleting' OR v_asset.deleted_at IS NULL THEN
    UPDATE public.studio_assets a
    SET
      status = 'deleting',
      deleted_at = coalesce(a.deleted_at, now()),
      source_verified_at = NULL
    WHERE a.id = p_asset_id
    RETURNING * INTO v_asset;

    -- Release disk reservation immediately when deleting an unfinished upload.
    IF v_prev_status = 'uploading' THEN
      v_release_bytes := (v_asset.bytes * 3) + 100000000;
      UPDATE public.system_capacity sc
      SET reserved_bytes = greatest(0, sc.reserved_bytes - v_release_bytes)
      WHERE sc.resource_key = 'global';
    END IF;

    -- Clear lease and heartbeat when cancelling active jobs (TDD §12.3).
    UPDATE public.studio_jobs j
    SET
      status = 'cancelled',
      lease_until = NULL,
      heartbeat_at = NULL,
      finished_at = coalesce(j.finished_at, now())
    WHERE j.asset_id = p_asset_id
      AND j.status IN ('queued', 'running', 'paused');
  END IF;

  RETURN QUERY
  SELECT v_asset.id, v_asset.status;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.soft_delete_studio_asset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_studio_asset(uuid) TO authenticated;
