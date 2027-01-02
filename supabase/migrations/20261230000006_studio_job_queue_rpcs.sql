-- RuangSetara P0 — Studio Job Queue, Lease/Heartbeat, Live Priority & Recovery RPCs (WBS S2-11)
-- Implements TDD §12.2, §19, and packages/contracts/studio-v1.md:
--   - PostgreSQL-backed FIFO queue with FOR UPDATE SKIP LOCKED
--   - Global concurrency limit (STUDIO_MAX_RUNNING = 1) & 1 active job per owner
--   - Live room priority via system_capacity.active_room_id (pause/resume)
--   - 60s lease / heartbeat / stale lease recovery (max 2 auto-attempts)
--   - Atomic result + segments commit (cancelled/deleting jobs never commit)
--   - Manual retry with Idempotency-Key & fail-closed eligibility checks
--   - Exact-once disk capacity release tracking via studio_assets.capacity_released_at
--
-- Global lock order across all Studio RPCs (prevents deadlocks):
--   system_capacity('global') -> studio_assets -> studio_jobs -> studio_results -> studio_segments

ALTER TABLE public.studio_assets
  ADD COLUMN IF NOT EXISTS capacity_released_at timestamptz;

ALTER TABLE public.studio_jobs
  ADD COLUMN IF NOT EXISTS claim_token uuid;

-- Upgrade backfill for pre-000006 rows whose disk reservation was already released
-- by 20261229000004 (expired unverified uploads or uploading assets soft-deleted before 000006).
-- Because 000004 soft_delete_studio_asset clears source_verified_at even for previously verified assets,
-- restrict backfill to assets that were never verified/enqueued (no duration_ms, no result, no jobs).
UPDATE public.studio_assets a
SET capacity_released_at = coalesce(a.deleted_at, a.updated_at, now())
WHERE a.capacity_released_at IS NULL
  AND a.source_verified_at IS NULL
  AND a.status IN ('failed', 'deleting')
  AND a.duration_ms IS NULL
  AND a.current_result_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.studio_jobs j WHERE j.asset_id = a.id
  );

-- Partial index for fast worker claim (paused first, then queued FIFO) and lease recovery.
CREATE INDEX IF NOT EXISTS idx_studio_jobs_claimable
  ON public.studio_jobs (status, created_at)
  WHERE status IN ('queued', 'paused');

CREATE INDEX IF NOT EXISTS idx_studio_jobs_running_lease
  ON public.studio_jobs (lease_until)
  WHERE status = 'running';

-- ---------------------------------------------------------------------------
-- 1. Enqueue verified upload (service_role ONLY — called by upload receiver)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enqueue_studio_upload(
  p_asset_id uuid,
  p_owner_id uuid,
  p_source_key text,
  p_bytes bigint,
  p_duration_ms integer,
  p_idempotency_key text
)
RETURNS TABLE (
  job_id uuid,
  asset_id uuid,
  status text,
  context_id text,
  was_existing boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source_key text := btrim(coalesce(p_source_key, ''));
  v_idem text := btrim(coalesce(p_idempotency_key, ''));
  v_asset public.studio_assets%ROWTYPE;
  v_existing public.studio_jobs%ROWTYPE;
  v_job public.studio_jobs%ROWTYPE;
  v_bytes_delta bigint;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF v_source_key = '' OR char_length(v_source_key) > 512 THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF v_idem = '' OR char_length(v_idem) > 128 THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF p_bytes IS NULL OR p_bytes <= 0 OR p_bytes > 150000000 THEN
    RAISE EXCEPTION 'UPLOAD_TOO_LARGE' USING ERRCODE = '22023';
  END IF;

  IF p_duration_ms IS NULL OR p_duration_ms <= 0 OR p_duration_ms > 600000 THEN
    RAISE EXCEPTION 'DURATION_LIMIT' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = p_asset_id
    AND a.owner_id = p_owner_id
    AND a.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.studio_jobs j
  WHERE j.owner_id = p_owner_id
    AND j.idempotency_key = v_idem;

  IF FOUND THEN
    IF v_existing.asset_id = p_asset_id AND v_existing.kind = 'initial' THEN
      RETURN QUERY
      SELECT v_existing.id, v_asset.id, v_existing.status, v_asset.context_id, true;
      RETURN;
    END IF;
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  IF v_asset.status <> 'uploading' THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = 'P0001';
  END IF;

  IF p_bytes > v_asset.bytes THEN
    RAISE EXCEPTION 'UPLOAD_TOO_LARGE' USING ERRCODE = '22023';
  END IF;

  -- Keep reserved_bytes exact if actual uploaded bytes < initially reserved bytes.
  v_bytes_delta := (v_asset.bytes - p_bytes) * 3;
  IF v_bytes_delta > 0 THEN
    UPDATE public.system_capacity sc
    SET reserved_bytes = greatest(0, sc.reserved_bytes - v_bytes_delta)
    WHERE sc.resource_key = 'global';
  END IF;

  UPDATE public.studio_assets a
  SET
    source_key = v_source_key,
    bytes = p_bytes,
    duration_ms = p_duration_ms,
    source_verified_at = now(),
    status = 'queued'
  WHERE a.id = p_asset_id
  RETURNING * INTO v_asset;

  INSERT INTO public.studio_jobs (
    asset_id,
    owner_id,
    kind,
    status,
    stage,
    progress,
    attempt,
    idempotency_key
  )
  VALUES (
    p_asset_id,
    p_owner_id,
    'initial',
    'queued',
    NULL,
    NULL,
    1,
    v_idem
  )
  RETURNING * INTO v_job;

  RETURN QUERY
  SELECT v_job.id, v_asset.id, v_job.status, v_asset.context_id, false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enqueue_studio_upload(uuid, uuid, text, bigint, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_studio_upload(uuid, uuid, text, bigint, integer, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Mark failed upload validation and release reservation (service_role ONLY)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fail_studio_upload(
  p_asset_id uuid,
  p_owner_id uuid
)
RETURNS TABLE (
  asset_id uuid,
  status text,
  released_bytes bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_asset public.studio_assets%ROWTYPE;
  v_release bigint := 0;
BEGIN
  IF p_asset_id IS NULL OR p_owner_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = p_asset_id
    AND a.owner_id = p_owner_id
    AND a.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_asset.status <> 'uploading' THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = 'P0001';
  END IF;

  IF v_asset.capacity_released_at IS NULL THEN
    v_release := (v_asset.bytes * 3) + 100000000;
    UPDATE public.system_capacity sc
    SET reserved_bytes = greatest(0, sc.reserved_bytes - v_release)
    WHERE sc.resource_key = 'global';
  END IF;

  UPDATE public.studio_assets a
  SET
    status = 'failed',
    source_verified_at = NULL,
    capacity_released_at = coalesce(a.capacity_released_at, now())
  WHERE a.id = p_asset_id
  RETURNING * INTO v_asset;

  RETURN QUERY
  SELECT v_asset.id, v_asset.status, v_release;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fail_studio_upload(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_studio_upload(uuid, uuid)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Manual retry for failed Studio asset (service_role ONLY — trusted web server
-- verifies actual source availability on the volume-owning AI service first)
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.retry_studio_asset(uuid, text);

CREATE OR REPLACE FUNCTION public.retry_studio_asset(
  p_asset_id uuid,
  p_owner_id uuid,
  p_idempotency_key text
)
RETURNS TABLE (
  job_id uuid,
  asset_id uuid,
  status text,
  context_id text,
  was_existing boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := p_owner_id;
  v_idem text := btrim(coalesce(p_idempotency_key, ''));
  v_asset public.studio_assets%ROWTYPE;
  v_existing public.studio_jobs%ROWTYPE;
  v_latest public.studio_jobs%ROWTYPE;
  v_job public.studio_jobs%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF p_asset_id IS NULL OR v_idem = '' OR char_length(v_idem) > 128 THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  -- Lock global capacity first to honor global lock ordering and serialize owner job checks.
  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = p_asset_id
    AND a.owner_id = v_uid
    AND a.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotency replay check scoped to owner.
  SELECT *
  INTO v_existing
  FROM public.studio_jobs j
  WHERE j.owner_id = v_uid
    AND j.idempotency_key = v_idem;

  IF FOUND THEN
    IF v_existing.asset_id = p_asset_id AND v_existing.kind = 'retry' THEN
      RETURN QUERY
      SELECT v_existing.id, v_asset.id, v_existing.status, v_asset.context_id, true;
      RETURN;
    END IF;
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
  END IF;

  IF v_asset.status <> 'failed' THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = 'P0001';
  END IF;

  IF v_asset.source_verified_at IS NULL THEN
    RAISE EXCEPTION 'SOURCE_UNAVAILABLE' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_latest
  FROM public.studio_jobs j
  WHERE j.asset_id = p_asset_id
    AND j.owner_id = v_uid
  ORDER BY j.created_at DESC, j.id DESC
  LIMIT 1;

  IF NOT FOUND
    OR v_latest.status <> 'failed'
    OR v_latest.error_code IS NULL
    OR v_latest.error_code NOT IN (
      'PROVIDER_UNAVAILABLE',
      'WORKER_RESTART',
      'TRANSIENT_FAILURE',
      'INTERNAL_ERROR'
    ) THEN
    RAISE EXCEPTION 'RETRY_NOT_ALLOWED' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.studio_jobs j
    WHERE j.owner_id = v_uid
      AND j.status IN ('queued', 'running', 'paused')
  ) THEN
    RAISE EXCEPTION 'CONFLICT_ACTIVE_JOB' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.studio_jobs (
    asset_id,
    owner_id,
    kind,
    status,
    stage,
    progress,
    attempt,
    idempotency_key
  )
  VALUES (
    p_asset_id,
    v_uid,
    'retry',
    'queued',
    NULL,
    NULL,
    1,
    v_idem
  )
  RETURNING * INTO v_job;

  UPDATE public.studio_assets a
  SET status = 'queued'
  WHERE a.id = p_asset_id;

  RETURN QUERY
  SELECT v_job.id, v_asset.id, v_job.status, v_asset.context_id, false;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.retry_studio_asset(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_studio_asset(uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Claim next eligible Studio job with FOR UPDATE SKIP LOCKED (service_role ONLY)
-- Honors Live priority (active_room_id IS NULL), STUDIO_MAX_RUNNING = 1, and
-- 1 active running/paused job per owner. Resumes paused jobs ahead of queued.
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.claim_next_studio_job(integer);

CREATE OR REPLACE FUNCTION public.claim_next_studio_job(
  p_lease_seconds integer DEFAULT 60
)
RETURNS TABLE (
  job_id uuid,
  claim_token uuid,
  asset_id uuid,
  owner_id uuid,
  context_id text,
  source_key text,
  source_format text,
  duration_ms integer,
  checkpoint_key text,
  attempt smallint,
  stage text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease_secs integer := least(300, greatest(15, coalesce(p_lease_seconds, 60)));
  v_capacity public.system_capacity%ROWTYPE;
  v_cand RECORD;
  v_job public.studio_jobs%ROWTYPE;
  v_asset public.studio_assets%ROWTYPE;
  v_claim_token uuid;
  v_now timestamptz;
BEGIN
  SELECT *
  INTO v_capacity
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Live priority: never start or resume Studio processing while a Live room is active.
  IF v_capacity.active_room_id IS NOT NULL THEN
    RETURN;
  END IF;

  -- Global Studio concurrency limit: strictly at most 1 running job globally
  -- (expired running leases must be reaped via recover_expired_studio_jobs first).
  IF EXISTS (
    SELECT 1
    FROM public.studio_jobs j
    WHERE j.status = 'running'
  ) THEN
    RETURN;
  END IF;

  -- Select candidate job IDs without holding row locks, then lock in global order
  -- (system_capacity -> studio_assets -> studio_jobs) with SKIP LOCKED to prevent AB-BA deadlocks.
  FOR v_cand IN
    SELECT j.id AS job_id, j.asset_id
    FROM public.studio_jobs j
    JOIN public.studio_assets a ON a.id = j.asset_id
    WHERE j.status IN ('paused', 'queued')
      AND a.deleted_at IS NULL
      AND a.status IN ('queued', 'processing')
      AND a.source_verified_at IS NOT NULL
      AND (
        j.status = 'paused'
        OR NOT EXISTS (
          SELECT 1
          FROM public.studio_jobs other_j
          WHERE other_j.owner_id = j.owner_id
            AND other_j.id <> j.id
            AND other_j.status IN ('running', 'paused')
        )
      )
    ORDER BY
      CASE WHEN j.status = 'paused' THEN 0 ELSE 1 END ASC,
      j.created_at ASC,
      j.id ASC
    LIMIT 20
  LOOP
    SELECT *
    INTO v_asset
    FROM public.studio_assets a
    WHERE a.id = v_cand.asset_id
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT *
    INTO v_job
    FROM public.studio_jobs j
    WHERE j.id = v_cand.job_id
      AND j.status IN ('paused', 'queued')
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_now := clock_timestamp();

    IF v_asset.deleted_at IS NOT NULL OR v_asset.status = 'deleting' THEN
      UPDATE public.studio_jobs j
      SET
        status = 'cancelled',
        lease_until = NULL,
        heartbeat_at = NULL,
        finished_at = coalesce(j.finished_at, v_now)
      WHERE j.id = v_job.id;
      CONTINUE;
    END IF;

    IF v_asset.source_verified_at IS NULL OR v_asset.status NOT IN ('queued', 'processing') THEN
      CONTINUE;
    END IF;

    IF v_job.status = 'queued' AND EXISTS (
      SELECT 1
      FROM public.studio_jobs other_j
      WHERE other_j.owner_id = v_job.owner_id
        AND other_j.id <> v_job.id
        AND other_j.status IN ('running', 'paused')
    ) THEN
      CONTINUE;
    END IF;

    v_claim_token := gen_random_uuid();

    UPDATE public.studio_jobs j
    SET
      status = 'running',
      claim_token = v_claim_token,
      stage = coalesce(j.stage, 'validating'),
      lease_until = v_now + make_interval(secs => v_lease_secs),
      heartbeat_at = v_now,
      started_at = coalesce(j.started_at, v_now)
    WHERE j.id = v_job.id
    RETURNING * INTO v_job;

    UPDATE public.studio_assets a
    SET status = 'processing'
    WHERE a.id = v_asset.id;

    RETURN QUERY
    SELECT
      v_job.id,
      v_job.claim_token,
      v_asset.id,
      v_job.owner_id,
      v_asset.context_id,
      v_asset.source_key,
      v_asset.source_format,
      v_asset.duration_ms,
      v_job.checkpoint_key,
      v_job.attempt,
      v_job.stage;
    RETURN;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_next_studio_job(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_studio_job(integer)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Heartbeat & progress update with Live-pause signal (service_role ONLY)
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.heartbeat_studio_job(uuid, text, smallint, text, integer);

CREATE OR REPLACE FUNCTION public.heartbeat_studio_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_stage text DEFAULT NULL,
  p_progress smallint DEFAULT NULL,
  p_checkpoint_key text DEFAULT NULL,
  p_lease_seconds integer DEFAULT 60
)
RETURNS TABLE (
  ok boolean,
  should_pause boolean,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease_secs integer := least(300, greatest(15, coalesce(p_lease_seconds, 60)));
  v_stage text := nullif(btrim(coalesce(p_stage, '')), '');
  v_checkpoint text := nullif(btrim(coalesce(p_checkpoint_key, '')), '');
  v_live_active boolean := false;
  v_job public.studio_jobs%ROWTYPE;
  v_asset public.studio_assets%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_claim_token IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF v_stage IS NOT NULL AND v_stage NOT IN (
    'validating', 'extracting_audio', 'stt', 'translating', 'saving_manifest'
  ) THEN
    RAISE EXCEPTION 'INVALID_STAGE' USING ERRCODE = '22023';
  END IF;

  SELECT (sc.active_room_id IS NOT NULL)
  INTO v_live_active
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global';

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, 'missing'::text;
    RETURN;
  END IF;

  v_now := clock_timestamp();

  IF v_job.status <> 'running' THEN
    RETURN QUERY SELECT false, false, v_job.status;
    RETURN;
  END IF;

  IF v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RETURN QUERY SELECT false, false, 'stale_claim'::text;
    RETURN;
  END IF;

  IF v_job.lease_until IS NULL OR v_job.lease_until <= v_now THEN
    RETURN QUERY SELECT false, false, 'lease_expired'::text;
    RETURN;
  END IF;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = v_job.asset_id;

  IF NOT FOUND OR v_asset.deleted_at IS NOT NULL OR v_asset.status = 'deleting' THEN
    UPDATE public.studio_jobs j
    SET
      status = 'cancelled',
      claim_token = NULL,
      lease_until = NULL,
      heartbeat_at = NULL,
      finished_at = coalesce(j.finished_at, v_now)
    WHERE j.id = p_job_id;
    RETURN QUERY SELECT false, false, 'cancelled'::text;
    RETURN;
  END IF;

  UPDATE public.studio_jobs j
  SET
    lease_until = v_now + make_interval(secs => v_lease_secs),
    heartbeat_at = v_now,
    stage = coalesce(v_stage, j.stage),
    -- studio-v1.md: never report progress = 100 before atomic commit.
    progress = CASE
      WHEN p_progress IS NULL THEN j.progress
      ELSE least(99, greatest(0, p_progress))::smallint
    END,
    checkpoint_key = coalesce(v_checkpoint, j.checkpoint_key)
  WHERE j.id = p_job_id;

  RETURN QUERY SELECT true, coalesce(v_live_active, false), 'running'::text;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.heartbeat_studio_job(uuid, uuid, text, smallint, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_studio_job(uuid, uuid, text, smallint, text, integer)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Pause running Studio job for Live priority (service_role ONLY)
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.pause_studio_job_for_live(uuid, text, smallint);

CREATE OR REPLACE FUNCTION public.pause_studio_job_for_live(
  p_job_id uuid,
  p_claim_token uuid,
  p_checkpoint_key text DEFAULT NULL,
  p_progress smallint DEFAULT NULL
)
RETURNS TABLE (
  job_id uuid,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_checkpoint text := nullif(btrim(coalesce(p_checkpoint_key, '')), '');
  v_job public.studio_jobs%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_claim_token IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_now := clock_timestamp();

  IF v_job.status <> 'running' THEN
    RETURN QUERY SELECT v_job.id, v_job.status;
    RETURN;
  END IF;

  IF v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'STALE_CLAIM' USING ERRCODE = 'P0001';
  END IF;

  IF v_job.lease_until IS NULL OR v_job.lease_until <= v_now THEN
    RAISE EXCEPTION 'LEASE_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.studio_jobs j
  SET
    status = 'paused',
    claim_token = NULL,
    lease_until = NULL,
    heartbeat_at = v_now,
    checkpoint_key = coalesce(v_checkpoint, j.checkpoint_key),
    progress = CASE
      WHEN p_progress IS NULL THEN j.progress
      ELSE least(99, greatest(0, p_progress))::smallint
    END
  WHERE j.id = p_job_id
  RETURNING * INTO v_job;

  RETURN QUERY SELECT v_job.id, v_job.status;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pause_studio_job_for_live(uuid, uuid, text, smallint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pause_studio_job_for_live(uuid, uuid, text, smallint)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Recover expired running leases after worker crash/restart (service_role ONLY)
-- Max 2 automatic attempts (attempt 1 -> requeued as attempt 2; attempt >= 2 -> failed WORKER_RESTART).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.recover_expired_studio_jobs(
  p_max_auto_attempts smallint DEFAULT 2
)
RETURNS TABLE (
  job_id uuid,
  asset_id uuid,
  action text,
  new_attempt smallint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_max_attempts smallint := greatest(1, coalesce(p_max_auto_attempts, 2))::smallint;
  v_cand RECORD;
  v_job public.studio_jobs%ROWTYPE;
  v_asset public.studio_assets%ROWTYPE;
  v_now timestamptz;
BEGIN
  -- Select candidate IDs without holding locks, then lock in global order
  -- (studio_assets -> studio_jobs) with SKIP LOCKED to prevent AB-BA deadlocks.
  FOR v_cand IN
    SELECT j.id AS job_id, j.asset_id
    FROM public.studio_jobs j
    WHERE j.status = 'running'
      AND j.lease_until IS NOT NULL
      AND j.lease_until <= clock_timestamp()
    ORDER BY j.lease_until ASC
    LIMIT 100
  LOOP
    SELECT *
    INTO v_asset
    FROM public.studio_assets a
    WHERE a.id = v_cand.asset_id
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT *
    INTO v_job
    FROM public.studio_jobs j
    WHERE j.id = v_cand.job_id
      AND j.status = 'running'
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_now := clock_timestamp();
    IF v_job.lease_until IS NULL OR v_job.lease_until > v_now THEN
      CONTINUE;
    END IF;

    IF v_asset.deleted_at IS NOT NULL OR v_asset.status = 'deleting' THEN
      UPDATE public.studio_jobs j
      SET
        status = 'cancelled',
        claim_token = NULL,
        lease_until = NULL,
        heartbeat_at = NULL,
        finished_at = coalesce(j.finished_at, v_now)
      WHERE j.id = v_job.id;

      job_id := v_job.id;
      asset_id := v_job.asset_id;
      action := 'cancelled';
      new_attempt := v_job.attempt;
      RETURN NEXT;
    ELSIF v_job.attempt < v_max_attempts THEN
      UPDATE public.studio_jobs j
      SET
        status = 'queued',
        claim_token = NULL,
        attempt = (j.attempt + 1)::smallint,
        lease_until = NULL,
        heartbeat_at = NULL
      WHERE j.id = v_job.id;

      UPDATE public.studio_assets a
      SET status = 'queued'
      WHERE a.id = v_job.asset_id;

      job_id := v_job.id;
      asset_id := v_job.asset_id;
      action := 'requeued';
      new_attempt := (v_job.attempt + 1)::smallint;
      RETURN NEXT;
    ELSE
      UPDATE public.studio_jobs j
      SET
        status = 'failed',
        claim_token = NULL,
        error_code = 'WORKER_RESTART',
        lease_until = NULL,
        heartbeat_at = NULL,
        finished_at = v_now
      WHERE j.id = v_job.id;

      UPDATE public.studio_assets a
      SET status = 'failed'
      WHERE a.id = v_job.asset_id;

      job_id := v_job.id;
      asset_id := v_job.asset_id;
      action := 'failed';
      new_attempt := v_job.attempt;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recover_expired_studio_jobs(smallint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recover_expired_studio_jobs(smallint)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 8. Atomic result & segments commit (service_role ONLY)
-- Refuses to commit if job was cancelled or asset is deleting/deleted.
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.commit_studio_job_result(uuid, text, text, text, text, text, text, integer, jsonb);

CREATE OR REPLACE FUNCTION public.commit_studio_job_result(
  p_job_id uuid,
  p_claim_token uuid,
  p_engine_version text,
  p_glossary_version text,
  p_library_version text,
  p_rig_version text,
  p_manifest_key text,
  p_checksum text,
  p_duration_ms integer,
  p_segments jsonb
)
RETURNS TABLE (
  result_id uuid,
  result_version integer,
  asset_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_job public.studio_jobs%ROWTYPE;
  v_asset public.studio_assets%ROWTYPE;
  v_next_version integer;
  v_result_id uuid;
  v_seg jsonb;
  v_cue jsonb;
  v_seq integer;
  v_start_ms integer;
  v_end_ms integer;
  v_prev_seg_end_ms integer := 0;
  v_cue_start_ms integer;
  v_cue_end_ms integer;
  v_cue_transition_ms integer;
  v_prev_cue_end_ms integer;
  v_mode text;
  v_cues jsonb;
  v_now timestamptz;
BEGIN
  IF p_job_id IS NULL
    OR p_claim_token IS NULL
    OR btrim(coalesce(p_engine_version, '')) = ''
    OR btrim(coalesce(p_glossary_version, '')) = ''
    OR btrim(coalesce(p_library_version, '')) = ''
    OR btrim(coalesce(p_rig_version, '')) = ''
    OR btrim(coalesce(p_manifest_key, '')) = ''
    OR btrim(coalesce(p_checksum, '')) = ''
    OR p_duration_ms IS NULL OR p_duration_ms <= 0 OR p_duration_ms > 600000
    OR p_segments IS NULL OR jsonb_typeof(p_segments) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_segments) = 0 THEN
    RAISE EXCEPTION 'EMPTY_SEGMENTS' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Lock studio_assets before studio_jobs to match global lock order.
  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = v_job.asset_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  IF v_asset.deleted_at IS NOT NULL OR v_asset.status = 'deleting' THEN
    RAISE EXCEPTION 'ASSET_DELETING' USING ERRCODE = 'P0001';
  END IF;

  v_now := clock_timestamp();

  IF v_job.status <> 'running' THEN
    RAISE EXCEPTION 'JOB_NOT_RUNNING' USING ERRCODE = 'P0001';
  END IF;

  IF v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'STALE_CLAIM' USING ERRCODE = 'P0001';
  END IF;

  IF v_job.lease_until IS NULL OR v_job.lease_until <= v_now THEN
    RAISE EXCEPTION 'LEASE_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(max(r.version), 0) + 1
  INTO v_next_version
  FROM public.studio_results r
  WHERE r.asset_id = v_asset.id;

  INSERT INTO public.studio_results (
    asset_id,
    version,
    engine_version,
    glossary_version,
    library_version,
    rig_version,
    manifest_key,
    checksum,
    duration_ms
  )
  VALUES (
    v_asset.id,
    v_next_version,
    btrim(p_engine_version),
    btrim(p_glossary_version),
    btrim(p_library_version),
    btrim(p_rig_version),
    btrim(p_manifest_key),
    btrim(p_checksum),
    p_duration_ms
  )
  RETURNING id INTO v_result_id;

  v_seq := 0;
  v_prev_seg_end_ms := 0;
  FOR v_seg IN SELECT * FROM jsonb_array_elements(p_segments)
  LOOP
    v_seq := v_seq + 1;
    IF jsonb_typeof(v_seg) <> 'object'
      OR jsonb_typeof(v_seg->'start_ms') <> 'number'
      OR jsonb_typeof(v_seg->'end_ms') <> 'number'
      OR trunc((v_seg->>'start_ms')::numeric) <> (v_seg->>'start_ms')::numeric
      OR trunc((v_seg->>'end_ms')::numeric) <> (v_seg->>'end_ms')::numeric THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_TIMING' USING ERRCODE = '22023';
    END IF;

    v_start_ms := (v_seg->>'start_ms')::integer;
    v_end_ms := (v_seg->>'end_ms')::integer;
    v_mode := btrim(coalesce(v_seg->>'mode', ''));
    v_cues := coalesce(v_seg->'cues', v_seg->'timeline_json', '[]'::jsonb);

    IF v_start_ms IS NULL OR v_end_ms IS NULL OR v_start_ms < 0 OR v_end_ms <= v_start_ms OR v_end_ms > p_duration_ms THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_TIMING' USING ERRCODE = '22023';
    END IF;

    -- studio-v1.md:134: half-open [start_ms, end_ms), ordered and non-overlapping (touching allowed).
    IF v_start_ms < v_prev_seg_end_ms THEN
      RAISE EXCEPTION 'OVERLAPPING_SEGMENTS' USING ERRCODE = '22023';
    END IF;
    v_prev_seg_end_ms := v_end_ms;

    IF v_mode NOT IN ('supported', 'partial', 'text_only', 'unrecognized') THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_MODE' USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_cues) <> 'array' THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_CUES' USING ERRCODE = '22023';
    END IF;

    IF v_mode IN ('text_only', 'unrecognized') AND jsonb_array_length(v_cues) > 0 THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_CUES' USING ERRCODE = '22023';
    END IF;

    IF v_mode IN ('supported', 'partial') AND jsonb_array_length(v_cues) = 0 THEN
      RAISE EXCEPTION 'INVALID_SEGMENT_CUES' USING ERRCODE = '22023';
    END IF;

    -- studio-v1.md:134: every cue must stay inside [v_start_ms, v_end_ms), ordered, non-overlapping, numeric integer ms.
    v_prev_cue_end_ms := v_start_ms;
    FOR v_cue IN SELECT * FROM jsonb_array_elements(v_cues)
    LOOP
      IF jsonb_typeof(v_cue) <> 'object'
        OR jsonb_typeof(v_cue->'clip_id') <> 'string'
        OR btrim(coalesce(v_cue->>'clip_id', '')) = ''
        OR jsonb_typeof(v_cue->'t_start_ms') <> 'number'
        OR jsonb_typeof(v_cue->'t_end_ms') <> 'number'
        OR trunc((v_cue->>'t_start_ms')::numeric) <> (v_cue->>'t_start_ms')::numeric
        OR trunc((v_cue->>'t_end_ms')::numeric) <> (v_cue->>'t_end_ms')::numeric
        OR (v_cue ? 'transition_ms' AND (
          jsonb_typeof(v_cue->'transition_ms') <> 'number'
          OR trunc((v_cue->>'transition_ms')::numeric) <> (v_cue->>'transition_ms')::numeric
        )) THEN
        RAISE EXCEPTION 'INVALID_CUE_TIMING' USING ERRCODE = '22023';
      END IF;
      v_cue_start_ms := (v_cue->>'t_start_ms')::integer;
      v_cue_end_ms := (v_cue->>'t_end_ms')::integer;
      v_cue_transition_ms := coalesce((v_cue->>'transition_ms')::integer, 0);

      IF v_cue_start_ms IS NULL
        OR v_cue_end_ms IS NULL
        OR v_cue_start_ms < v_start_ms
        OR v_cue_end_ms > v_end_ms
        OR v_cue_end_ms <= v_cue_start_ms
        OR v_cue_start_ms < v_prev_cue_end_ms
        OR v_cue_transition_ms < 0 THEN
        RAISE EXCEPTION 'INVALID_CUE_TIMING' USING ERRCODE = '22023';
      END IF;
      v_prev_cue_end_ms := v_cue_end_ms;
    END LOOP;

    INSERT INTO public.studio_segments (
      result_id,
      seq,
      start_ms,
      end_ms,
      text_id,
      mode,
      timeline_json
    )
    VALUES (
      v_result_id,
      v_seq,
      v_start_ms,
      v_end_ms,
      coalesce(v_seg->>'text_id', ''),
      v_mode,
      v_cues
    );
  END LOOP;

  UPDATE public.studio_assets a
  SET
    current_result_id = v_result_id,
    duration_ms = p_duration_ms,
    status = 'ready'
  WHERE a.id = v_asset.id;

  UPDATE public.studio_jobs j
  SET
    status = 'ready',
    claim_token = NULL,
    stage = 'saving_manifest',
    progress = 100,
    lease_until = NULL,
    heartbeat_at = v_now,
    finished_at = v_now
  WHERE j.id = p_job_id;

  RETURN QUERY SELECT v_result_id, v_next_version, v_asset.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.commit_studio_job_result(uuid, uuid, text, text, text, text, text, text, integer, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_studio_job_result(uuid, uuid, text, text, text, text, text, text, integer, jsonb)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 9. Fail Studio job (auto-requeue transient errors up to max attempts, never permanent)
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.fail_studio_job(uuid, text, boolean, smallint);

CREATE OR REPLACE FUNCTION public.fail_studio_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_is_transient boolean DEFAULT false,
  p_max_auto_attempts smallint DEFAULT 2
)
RETURNS TABLE (
  job_id uuid,
  asset_id uuid,
  final_status text,
  attempt smallint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p_error_code, '')));
  v_max_attempts smallint := greatest(1, coalesce(p_max_auto_attempts, 2))::smallint;
  v_is_permanent boolean;
  v_job public.studio_jobs%ROWTYPE;
  v_asset public.studio_assets%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_job_id IS NULL OR p_claim_token IS NULL OR v_code = '' OR char_length(v_code) > 64 THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = v_job.asset_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_job
  FROM public.studio_jobs j
  WHERE j.id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESOURCE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_now := clock_timestamp();

  IF v_job.status <> 'running' THEN
    RETURN QUERY SELECT v_job.id, v_job.asset_id, v_job.status, v_job.attempt;
    RETURN;
  END IF;

  IF v_job.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'STALE_CLAIM' USING ERRCODE = 'P0001';
  END IF;

  IF v_job.lease_until IS NULL OR v_job.lease_until <= v_now THEN
    RAISE EXCEPTION 'LEASE_EXPIRED' USING ERRCODE = 'P0001';
  END IF;

  IF v_asset.deleted_at IS NOT NULL OR v_asset.status = 'deleting' THEN
    UPDATE public.studio_jobs j
    SET
      status = 'cancelled',
      claim_token = NULL,
      lease_until = NULL,
      heartbeat_at = NULL,
      finished_at = coalesce(j.finished_at, v_now)
    WHERE j.id = p_job_id
    RETURNING * INTO v_job;
    RETURN QUERY SELECT v_job.id, v_job.asset_id, v_job.status, v_job.attempt;
    RETURN;
  END IF;

  v_is_permanent := v_code IN (
    'NO_SPEECH',
    'UNSUPPORTED_MEDIA',
    'DURATION_LIMIT',
    'UPLOAD_TOO_LARGE'
  );

  IF p_is_transient AND NOT v_is_permanent AND v_job.attempt < v_max_attempts THEN
    UPDATE public.studio_jobs j
    SET
      status = 'queued',
      claim_token = NULL,
      attempt = (j.attempt + 1)::smallint,
      lease_until = NULL,
      heartbeat_at = NULL
    WHERE j.id = p_job_id
    RETURNING * INTO v_job;

    UPDATE public.studio_assets a
    SET status = 'queued'
    WHERE a.id = v_asset.id;
  ELSE
    UPDATE public.studio_jobs j
    SET
      status = 'failed',
      claim_token = NULL,
      error_code = v_code,
      lease_until = NULL,
      heartbeat_at = NULL,
      finished_at = v_now
    WHERE j.id = p_job_id
    RETURNING * INTO v_job;

    UPDATE public.studio_assets a
    SET status = 'failed'
    WHERE a.id = v_asset.id;
  END IF;

  RETURN QUERY SELECT v_job.id, v_job.asset_id, v_job.status, v_job.attempt;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fail_studio_job(uuid, uuid, text, boolean, smallint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_studio_job(uuid, uuid, text, boolean, smallint)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 10. Exact-once capacity release overrides + finalize_deleted_studio_asset
-- ---------------------------------------------------------------------------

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
  v_budget_bytes constant bigint := 15000000000;
  v_upload_ttl constant interval := interval '20 minutes';
  v_max_active_uploads_per_user constant integer := 3;
  v_active_uploads integer;
  v_worst_case_bytes bigint;
  v_media_type text;
  v_asset_id uuid := gen_random_uuid();
  v_source_key text;
  v_now timestamptz;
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
  v_worst_case_bytes := (p_bytes * 3) + 100000000;

  SELECT sc.reserved_bytes
  INTO v_reserved
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'STORAGE_CAPACITY' USING ERRCODE = 'P0001';
  END IF;

  v_now := clock_timestamp();

  -- Atomically expire stale uploading reservations (>20 min) with exact-once release marker.
  WITH expired AS (
    UPDATE public.studio_assets a
    SET
      status = 'failed',
      source_verified_at = NULL,
      capacity_released_at = coalesce(a.capacity_released_at, v_now)
    WHERE a.status = 'uploading'
      AND a.source_verified_at IS NULL
      AND a.capacity_released_at IS NULL
      AND a.created_at <= v_now - v_upload_ttl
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
  v_now timestamptz;
BEGIN
  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  v_now := clock_timestamp();

  WITH expired AS (
    UPDATE public.studio_assets a
    SET
      status = 'failed',
      source_verified_at = NULL,
      capacity_released_at = coalesce(a.capacity_released_at, v_now)
    WHERE a.status = 'uploading'
      AND a.source_verified_at IS NULL
      AND a.capacity_released_at IS NULL
      AND a.created_at <= v_now - make_interval(mins => v_ttl_mins)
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

  RETURN QUERY SELECT v_count, v_bytes;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.release_expired_studio_uploads(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_expired_studio_uploads(integer)
  TO service_role;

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
  v_was_unreleased boolean;
  v_release_bytes bigint := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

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
  v_was_unreleased := v_asset.capacity_released_at IS NULL;

  IF v_asset.status <> 'deleting' OR v_asset.deleted_at IS NULL THEN
    UPDATE public.studio_assets a
    SET
      status = 'deleting',
      deleted_at = coalesce(a.deleted_at, now()),
      source_verified_at = NULL,
      capacity_released_at = CASE
        WHEN v_prev_status = 'uploading' THEN coalesce(a.capacity_released_at, now())
        ELSE a.capacity_released_at
      END
    WHERE a.id = p_asset_id
    RETURNING * INTO v_asset;

    IF v_prev_status = 'uploading' AND v_was_unreleased THEN
      v_release_bytes := (v_asset.bytes * 3) + 100000000;
      UPDATE public.system_capacity sc
      SET reserved_bytes = greatest(0, sc.reserved_bytes - v_release_bytes)
      WHERE sc.resource_key = 'global';
    END IF;
  END IF;

  UPDATE public.studio_jobs j
  SET
    status = 'cancelled',
    claim_token = NULL,
    lease_until = NULL,
    heartbeat_at = NULL,
    finished_at = coalesce(j.finished_at, now())
  WHERE j.asset_id = p_asset_id
    AND j.status IN ('queued', 'running', 'paused');

  RETURN QUERY SELECT v_asset.id, v_asset.status;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.soft_delete_studio_asset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_studio_asset(uuid) TO authenticated;

-- Partial index for worker pending-deletion sweep (all status='deleting' rows
-- remain pending file cleanup + finalization regardless of capacity_released_at).
CREATE INDEX IF NOT EXISTS idx_studio_assets_pending_delete
  ON public.studio_assets (deleted_at)
  WHERE status = 'deleting';

CREATE OR REPLACE FUNCTION public.finalize_deleted_studio_asset(p_asset_id uuid)
RETURNS TABLE (
  asset_id uuid,
  released_bytes bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_asset public.studio_assets%ROWTYPE;
  v_release bigint := 0;
BEGIN
  IF p_asset_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.system_capacity sc
  WHERE sc.resource_key = 'global'
  FOR UPDATE;

  SELECT *
  INTO v_asset
  FROM public.studio_assets a
  WHERE a.id = p_asset_id
  FOR UPDATE;

  -- Idempotent: if already finalized and purged, return 0 released bytes.
  IF NOT FOUND THEN
    RETURN QUERY SELECT p_asset_id, 0::bigint;
    RETURN;
  END IF;

  IF v_asset.status <> 'deleting' THEN
    RAISE EXCEPTION 'INVALID_STATE' USING ERRCODE = 'P0001';
  END IF;

  -- Release reserved capacity at most once (independent of file cleanup retries).
  IF v_asset.capacity_released_at IS NULL THEN
    v_release := (v_asset.bytes * 3) + 100000000;
    UPDATE public.system_capacity sc
    SET reserved_bytes = greatest(0, sc.reserved_bytes - v_release)
    WHERE sc.resource_key = 'global';
  END IF;

  -- Break circular current_result_id FK, then purge asset + cascade delete
  -- studio_results, studio_segments (transcripts), and studio_jobs atomically (TDD §12.3, FR-10/T11).
  UPDATE public.studio_assets a
  SET current_result_id = NULL
  WHERE a.id = p_asset_id
    AND a.current_result_id IS NOT NULL;

  DELETE FROM public.studio_assets a
  WHERE a.id = p_asset_id;

  RETURN QUERY SELECT v_asset.id, v_release;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finalize_deleted_studio_asset(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_deleted_studio_asset(uuid)
  TO service_role;
