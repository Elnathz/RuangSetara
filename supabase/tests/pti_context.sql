-- Jalankan hanya di database uji kosong setelah migrasi 000005, sebelum 000007.
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/pti_context.sql
BEGIN;
SET CONSTRAINTS ALL IMMEDIATE;
INSERT INTO auth.users (id) VALUES
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
INSERT INTO public.meetings (host_id, code, title, context_id)
VALUES (auth.uid(), 'OLD001', 'Jadwal lama', 'db_basic');
INSERT INTO public.studio_assets
  (owner_id, title, original_name, media_type, source_format, source_key, bytes, context_id)
VALUES (auth.uid(), 'Arsip', 'old.wav', 'audio', 'wav', 'old', 64, 'db_basic');

\ir ../migrations/20261231000007_pti_context.sql

INSERT INTO public.studio_assets
  (owner_id, title, original_name, media_type, source_format, source_key, bytes, context_id)
VALUES (auth.uid(), 'PTI', 'new.wav', 'audio', 'wav', 'new', 64, 'pti_basic'),
       (auth.uid(), 'IPA', 'ipa.wav', 'audio', 'wav', 'ipa', 64, 'ipa_wujud'),
       (auth.uid(), 'Matematika', 'math.wav', 'audio', 'wav', 'math', 64, 'math_bangun_datar');
DO $$
BEGIN
  BEGIN
    INSERT INTO public.studio_assets
      (owner_id, title, original_name, media_type, source_format, source_key, bytes, context_id)
    VALUES (auth.uid(), 'Ditolak', 'x.wav', 'audio', 'wav', 'x', 64, 'db_basic');
    RAISE EXCEPTION 'Studio menerima ID lama';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$$;

SET LOCAL ROLE authenticated;
INSERT INTO public.meetings (host_id, code, title, context_id)
VALUES (auth.uid(), 'NEW001', 'PTI', 'pti_basic'),
       (auth.uid(), 'NEW002', 'IPA', 'ipa_wujud'),
       (auth.uid(), 'NEW003', 'Matematika', 'math_bangun_datar');
UPDATE public.meetings SET title = 'Revisi' WHERE code = 'OLD001';
UPDATE public.studio_assets SET title = 'Revisi' WHERE source_key = 'old';
DO $$
BEGIN
  ASSERT (SELECT count(DISTINCT context_id) FROM public.meetings) = 4;
  ASSERT (SELECT count(DISTINCT context_id) FROM public.studio_assets) = 4;
  ASSERT (SELECT count(*) FROM public.meetings WHERE title = 'Revisi' AND context_id = 'db_basic') = 1;
  ASSERT (SELECT count(*) FROM public.studio_assets WHERE title = 'Revisi' AND context_id = 'db_basic') = 1;
  BEGIN
    INSERT INTO public.meetings (host_id, code, title, context_id)
    VALUES (auth.uid(), 'BAD001', 'Ditolak', 'db_basic');
    RAISE EXCEPTION 'Live menerima ID lama';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.meetings SET context_id = 'db_basic' WHERE code = 'NEW001';
    RAISE EXCEPTION 'Jadwal dapat diubah ke ID lama';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.studio_assets SET context_id = 'db_basic' WHERE source_key = 'new';
    RAISE EXCEPTION 'Studio dapat diubah ke ID lama';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$$;

SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.meetings);
  ASSERT NOT EXISTS (SELECT FROM public.studio_assets);
  UPDATE public.meetings SET title = 'Tidak boleh';
  ASSERT NOT FOUND;
  UPDATE public.studio_assets SET title = 'Tidak boleh';
  ASSERT NOT FOUND;
END;
$$;
RESET ROLE;
UPDATE public.meetings SET status = 'active' WHERE code = 'NEW001';
UPDATE public.studio_assets SET status = 'queued' WHERE source_key = 'new';
DO $$
BEGIN
  BEGIN
    UPDATE public.meetings SET context_id = 'general' WHERE code = 'NEW001';
    RAISE EXCEPTION 'Konteks Live aktif berubah';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.studio_assets SET context_id = 'general' WHERE source_key = 'new';
    RAISE EXCEPTION 'Konteks Studio dalam antrean berubah';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$$;
ROLLBACK;
\echo FR-13 OK
