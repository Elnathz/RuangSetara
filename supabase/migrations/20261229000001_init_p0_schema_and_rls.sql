-- RuangSetara P0 Initial Schema, Constraints, Triggers, and Default-Deny RLS
-- WBS S1-13 | FR-01, FR-13 | Acuan: TDD v1.1 §5.2–5.4, §6.1, §17.1

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Helper trigger functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_meeting_context_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.context_id IS DISTINCT FROM OLD.context_id AND OLD.status <> 'scheduled' THEN
    RAISE EXCEPTION 'context_id cannot be changed after meeting leaves scheduled status'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_studio_asset_context_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.context_id IS DISTINCT FROM OLD.context_id AND OLD.status <> 'uploading' THEN
    RAISE EXCEPTION 'context_id cannot be changed after studio asset is enqueued'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Core P0 Tables (UTC timestamptz, UUID PKs, strict CHECK constraints)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL
    CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80),
  avatar_path text,
  preferred_avatar text NOT NULL DEFAULT 'character_1'
    CHECK (preferred_avatar IN ('character_1', 'character_2')),
  avatar_enabled boolean NOT NULL DEFAULT true,
  captions_enabled boolean NOT NULL DEFAULT true,
  avatar_size smallint NOT NULL DEFAULT 1
    CHECK (avatar_size BETWEEN 1 AND 2),
  caption_size smallint NOT NULL DEFAULT 1
    CHECK (caption_size BETWEEN 1 AND 2),
  sound_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  code text NOT NULL UNIQUE
    CHECK (code ~ '^[A-Z0-9]{6,12}$'),
  title text NOT NULL
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description text
    CHECK (description IS NULL OR char_length(description) <= 500),
  context_id text NOT NULL DEFAULT 'general'
    CHECK (context_id IN ('general', 'ipa_wujud', 'math_bangun_datar', 'db_basic')),
  scheduled_at timestamptz,
  planned_minutes integer
    CHECK (planned_minutes IS NULL OR planned_minutes BETWEEN 5 AND 240),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'active', 'ended', 'cancelled')),
  provider_room text UNIQUE,
  room_epoch integer NOT NULL DEFAULT 0
    CHECK (room_epoch >= 0),
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.meeting_members (
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL
    CHECK (role IN ('host', 'participant')),
  state text NOT NULL
    CHECK (state IN ('reserved', 'joined', 'left', 'ejected')),
  reserved_until timestamptz,
  first_joined_at timestamptz,
  last_seen_at timestamptz,
  left_at timestamptz,
  hidden_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.studio_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  topic text
    CHECK (topic IS NULL OR char_length(topic) <= 100),
  description text
    CHECK (description IS NULL OR char_length(description) <= 500),
  context_id text NOT NULL DEFAULT 'general'
    CHECK (context_id IN ('general', 'ipa_wujud', 'math_bangun_datar', 'db_basic')),
  original_name text NOT NULL
    CHECK (char_length(btrim(original_name)) BETWEEN 1 AND 255),
  media_type text NOT NULL
    CHECK (media_type IN ('audio', 'video')),
  source_format text NOT NULL
    CHECK (source_format IN ('mp4', 'mp3', 'wav')),
  source_key text NOT NULL UNIQUE,
  playback_key text,
  bytes bigint NOT NULL
    CHECK (bytes BETWEEN 1 AND 150000000),
  duration_ms integer
    CHECK (duration_ms IS NULL OR duration_ms BETWEEN 1 AND 600000),
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'queued', 'processing', 'ready', 'failed', 'deleting')),
  current_result_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.studio_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.studio_assets(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'initial'
    CHECK (kind IN ('initial', 'retry', 'correction')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'paused', 'ready', 'failed', 'cancelled')),
  stage text
    CHECK (stage IS NULL OR stage IN ('validating', 'extracting_audio', 'stt', 'translating', 'saving_manifest')),
  progress smallint
    CHECK (progress IS NULL OR progress BETWEEN 0 AND 100),
  attempt smallint NOT NULL DEFAULT 1
    CHECK (attempt >= 1),
  idempotency_key text NOT NULL,
  lease_until timestamptz,
  heartbeat_at timestamptz,
  checkpoint_key text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (owner_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.studio_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.studio_assets(id) ON DELETE CASCADE,
  version integer NOT NULL
    CHECK (version >= 1),
  engine_version text NOT NULL,
  glossary_version text NOT NULL DEFAULT 'v1',
  library_version text NOT NULL,
  rig_version text NOT NULL DEFAULT 'rs-humanoid-v1',
  manifest_key text NOT NULL,
  checksum text NOT NULL,
  duration_ms integer NOT NULL
    CHECK (duration_ms > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, version),
  UNIQUE (id, asset_id)
);

-- Ensure current_result_id always points to a result owned by the same asset.
ALTER TABLE public.studio_assets
  DROP CONSTRAINT IF EXISTS studio_assets_current_result_fk;

ALTER TABLE public.studio_assets
  ADD CONSTRAINT studio_assets_current_result_fk
  FOREIGN KEY (current_result_id, id)
  REFERENCES public.studio_results (id, asset_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE IF NOT EXISTS public.studio_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id uuid NOT NULL REFERENCES public.studio_results(id) ON DELETE CASCADE,
  seq integer NOT NULL
    CHECK (seq >= 1),
  start_ms integer NOT NULL
    CHECK (start_ms >= 0),
  end_ms integer NOT NULL
    CHECK (end_ms > start_ms),
  text_id text NOT NULL,
  mode text NOT NULL
    CHECK (mode IN ('supported', 'partial', 'text_only', 'unrecognized')),
  timeline_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (result_id, seq)
);

CREATE TABLE IF NOT EXISTS public.system_capacity (
  resource_key text PRIMARY KEY,
  reserved_bytes bigint NOT NULL DEFAULT 0
    CHECK (reserved_bytes >= 0),
  active_room_id uuid REFERENCES public.meetings(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.system_capacity (resource_key, reserved_bytes, active_room_id)
VALUES ('global', 0, NULL)
ON CONFLICT (resource_key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Indexes (TDD §5.3)
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_meetings_host_scheduled
  ON public.meetings (host_id, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_meeting_members_user_last_seen
  ON public.meeting_members (user_id, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_studio_assets_owner_created
  ON public.studio_assets (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_studio_assets_owner_status
  ON public.studio_assets (owner_id, status);

CREATE INDEX IF NOT EXISTS idx_studio_jobs_status_created
  ON public.studio_jobs (status, created_at);

CREATE INDEX IF NOT EXISTS idx_studio_jobs_owner_status
  ON public.studio_jobs (owner_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_jobs_one_active_per_owner
  ON public.studio_jobs (owner_id)
  WHERE status IN ('running', 'paused');

-- ---------------------------------------------------------------------------
-- 4. Triggers (updated_at, context immutability, idempotent profile sync)
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_meetings_updated_at ON public.meetings;
CREATE TRIGGER trg_meetings_updated_at
  BEFORE UPDATE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_meetings_context_immutable ON public.meetings;
CREATE TRIGGER trg_meetings_context_immutable
  BEFORE UPDATE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.guard_meeting_context_immutable();

DROP TRIGGER IF EXISTS trg_meeting_members_updated_at ON public.meeting_members;
CREATE TRIGGER trg_meeting_members_updated_at
  BEFORE UPDATE ON public.meeting_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_studio_assets_updated_at ON public.studio_assets;
CREATE TRIGGER trg_studio_assets_updated_at
  BEFORE UPDATE ON public.studio_assets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_studio_assets_context_immutable ON public.studio_assets;
CREATE TRIGGER trg_studio_assets_context_immutable
  BEFORE UPDATE ON public.studio_assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_studio_asset_context_immutable();

DROP TRIGGER IF EXISTS trg_system_capacity_updated_at ON public.system_capacity;
CREATE TRIGGER trg_system_capacity_updated_at
  BEFORE UPDATE ON public.system_capacity
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  raw_name text;
  safe_name text;
BEGIN
  raw_name := btrim(coalesce(NEW.raw_user_meta_data ->> 'display_name', ''));
  IF raw_name = '' THEN
    safe_name := 'Pengguna RuangSetara';
  ELSE
    safe_name := left(raw_name, 80);
  END IF;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, safe_name)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 5. Row Level Security (Default-Deny on all P0 tables, TDD §5.3 & §6.2)
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meetings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_members FORCE ROW LEVEL SECURITY;

ALTER TABLE public.studio_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_assets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.studio_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_jobs FORCE ROW LEVEL SECURITY;

ALTER TABLE public.studio_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_results FORCE ROW LEVEL SECURITY;

ALTER TABLE public.studio_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_segments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.system_capacity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_capacity FORCE ROW LEVEL SECURITY;

-- system_capacity is strictly server-side (service_role only).
REVOKE ALL ON public.system_capacity FROM anon, authenticated;

-- Least-privilege table/column grants for authenticated role (enforced by RLS policies below).
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
REVOKE INSERT, UPDATE ON public.meetings FROM authenticated;
GRANT SELECT ON public.meetings TO authenticated;
GRANT INSERT (host_id, code, title, description, context_id, scheduled_at, planned_minutes)
  ON public.meetings TO authenticated;
GRANT UPDATE (title, description, context_id, scheduled_at, planned_minutes, status)
  ON public.meetings TO authenticated;
GRANT SELECT ON public.meeting_members TO authenticated;
REVOKE INSERT, UPDATE ON public.studio_assets FROM authenticated;
GRANT SELECT ON public.studio_assets TO authenticated;
GRANT UPDATE (title, topic, description, context_id, deleted_at)
  ON public.studio_assets TO authenticated;
GRANT SELECT ON public.studio_jobs, public.studio_results, public.studio_segments TO authenticated;

-- profiles: owner-only SELECT, INSERT, UPDATE
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- meetings: host or authorized non-ejected member can read; only host can insert/update
DROP POLICY IF EXISTS meetings_select_authorized ON public.meetings;
CREATE POLICY meetings_select_authorized
  ON public.meetings FOR SELECT
  TO authenticated
  USING (
    host_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.meeting_members mm
      WHERE mm.meeting_id = meetings.id
        AND mm.user_id = auth.uid()
        AND mm.state <> 'ejected'
    )
  );

DROP POLICY IF EXISTS meetings_insert_host ON public.meetings;
CREATE POLICY meetings_insert_host
  ON public.meetings FOR INSERT
  TO authenticated
  WITH CHECK (
    host_id = auth.uid()
    AND status = 'scheduled'
    AND room_epoch = 0
    AND provider_room IS NULL
    AND started_at IS NULL
    AND ended_at IS NULL
  );

DROP POLICY IF EXISTS meetings_update_host ON public.meetings;
CREATE POLICY meetings_update_host
  ON public.meetings FOR UPDATE
  TO authenticated
  USING (host_id = auth.uid() AND status = 'scheduled')
  WITH CHECK (host_id = auth.uid() AND status IN ('scheduled', 'cancelled'));

-- Helper to break RLS mutual recursion between meetings and meeting_members.
CREATE OR REPLACE FUNCTION public.is_meeting_host(p_meeting_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.meetings m
    WHERE m.id = p_meeting_id
      AND m.host_id = auth.uid()
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_meeting_host(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_meeting_host(uuid) TO authenticated;

-- meeting_members: user can read own rows, host can read members of own meetings
-- state/reservation mutations happen through server-side RPC/service_role only
DROP POLICY IF EXISTS meeting_members_select_authorized ON public.meeting_members;
CREATE POLICY meeting_members_select_authorized
  ON public.meeting_members FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_meeting_host(meeting_id)
  );

-- studio_assets: strict owner-only access (soft-deleted rows hidden on SELECT;
-- inserts happen exclusively via server-side atomic disk-reservation RPC / service_role)
DROP POLICY IF EXISTS studio_assets_select_own ON public.studio_assets;
CREATE POLICY studio_assets_select_own
  ON public.studio_assets FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() AND deleted_at IS NULL);

DROP POLICY IF EXISTS studio_assets_insert_own ON public.studio_assets;

DROP POLICY IF EXISTS studio_assets_update_own ON public.studio_assets;
CREATE POLICY studio_assets_update_own
  ON public.studio_assets FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid() AND deleted_at IS NULL)
  WITH CHECK (owner_id = auth.uid());

-- studio_jobs / studio_results / studio_segments: read-only for asset owner; worker/server writes only
DROP POLICY IF EXISTS studio_jobs_select_own ON public.studio_jobs;
CREATE POLICY studio_jobs_select_own
  ON public.studio_jobs FOR SELECT
  TO authenticated
  USING (
    owner_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.studio_assets a
      WHERE a.id = studio_jobs.asset_id
        AND a.owner_id = auth.uid()
        AND a.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS studio_results_select_own ON public.studio_results;
CREATE POLICY studio_results_select_own
  ON public.studio_results FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.studio_assets a
      WHERE a.id = studio_results.asset_id
        AND a.owner_id = auth.uid()
        AND a.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS studio_segments_select_own ON public.studio_segments;
CREATE POLICY studio_segments_select_own
  ON public.studio_segments FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.studio_results r
      JOIN public.studio_assets a ON a.id = r.asset_id
      WHERE r.id = studio_segments.result_id
        AND a.owner_id = auth.uid()
        AND a.deleted_at IS NULL
    )
  );
