-- FR-13. Keep the original ID on existing rooms, uploads and manifests.
ALTER TABLE public.meetings
  DROP CONSTRAINT meetings_context_id_check,
  ADD CONSTRAINT meetings_context_id_check
    CHECK (context_id IN ('general', 'ipa_wujud', 'math_bangun_datar', 'pti_basic', 'db_basic'));

ALTER TABLE public.studio_assets
  DROP CONSTRAINT studio_assets_context_id_check,
  ADD CONSTRAINT studio_assets_context_id_check
    CHECK (context_id IN ('general', 'ipa_wujud', 'math_bangun_datar', 'pti_basic', 'db_basic'));

-- A CHECK alone cannot distinguish a historical value from a new assignment.
CREATE FUNCTION public.guard_retired_learning_context()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.context_id = 'db_basic'
     AND (TG_OP = 'INSERT' OR OLD.context_id IS DISTINCT FROM NEW.context_id) THEN
    RAISE EXCEPTION 'db_basic is reserved for existing records'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_retired_learning_context() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_meetings_retired_context
  BEFORE INSERT OR UPDATE OF context_id ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.guard_retired_learning_context();

CREATE TRIGGER trg_studio_assets_retired_context
  BEFORE INSERT OR UPDATE OF context_id ON public.studio_assets
  FOR EACH ROW EXECUTE FUNCTION public.guard_retired_learning_context();
