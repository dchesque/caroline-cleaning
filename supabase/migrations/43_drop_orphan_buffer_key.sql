-- NOT APPLIED. Written from the code and supabase/migrations/04, 14 and 17 only (the live database was
-- never audited) and never executed (no Postgres on the machine that wrote it): dry-run it first.
--
-- What this file does
-- Deletes the row configuracoes.chave = 'booking_buffer_minutes' (created by migration 04, categoria 'agendamento',
-- grupo 'sistema', default '30'). It is an orphan: the app's setting booking_buffer_minutes is stored under the chave
-- 'buffer_deslocamento' (KEY_MAP in lib/business-config.ts), and that is the row the Sistema screen saves and
-- the availability SQL function (migrations 14 / schema.sql) reads. Nothing in the code reads the chave
-- 'booking_buffer_minutes' on purpose. It only does harm by accident: when the settings are loaded, a row with
-- that chave also becomes the app key booking_buffer_minutes (it is not in REVERSE_KEY_MAP), so it can
-- overwrite the real value on screen depending on row order. (The app now skips that row when it loads the
-- settings, isOrphanRow in lib/business-config.ts, so with that code deployed this delete is only cleanup.)
--
-- LOOK AT BOTH VALUES FIRST. The delete throws away the orphan's value by design; if the two disagree,
-- the owner must decide which one is right BEFORE applying (the real one, 'buffer_deslocamento', stays):
--   SELECT chave, valor, grupo, categoria FROM public.configuracoes
--    WHERE chave IN ('buffer_deslocamento', 'booking_buffer_minutes');
-- If 'buffer_deslocamento' is wrong and the orphan holds the number you want, update 'buffer_deslocamento'
-- (or save it on the Sistema screen) first.
--
-- Safety
-- - The ASSERT that 'buffer_deslocamento' exists runs BEFORE the delete: if the real row is missing, nothing
--   is deleted and the migration aborts.
-- - Idempotent: a second run deletes 0 rows and still passes.
--
-- HOW TO APPLY
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

DO $$
BEGIN
  ASSERT EXISTS (SELECT 1 FROM public.configuracoes WHERE chave = 'buffer_deslocamento'),
    'the row buffer_deslocamento does not exist: refusing to delete booking_buffer_minutes';
END $$;

DELETE FROM public.configuracoes WHERE chave = 'booking_buffer_minutes';

DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.configuracoes WHERE chave = 'booking_buffer_minutes'),
    'booking_buffer_minutes is still there';
  ASSERT EXISTS (SELECT 1 FROM public.configuracoes WHERE chave = 'buffer_deslocamento'),
    'buffer_deslocamento disappeared';
END $$;

COMMIT;
