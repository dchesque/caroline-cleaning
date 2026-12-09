-- NOT APPLIED. Written from supabase/schema.sql and migrations 33 and 42 only (the live database was never
-- audited) and never executed (no Postgres on the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- What this file does
-- The view public.v_clientes_inativos feeds "clients at risk" on /admin/analytics/tendencias. A customer is
-- now archived (clientes.deleted_at, set by the admin panel) instead of deleted, and the view kept listing
-- archived customers whose status is still 'ativo'. This file adds "c.deleted_at IS NULL" to the view's WHERE.
-- Nothing else changes: same columns, same order, same grants (CREATE OR REPLACE VIEW keeps owner and grants),
-- WITH (security_invoker = true) as migration 42 leaves it.
--
-- The view is "SELECT c.*": its column list was frozen when it was created, so (as in migration 42) it is
-- rebuilt from its LIVE definition, not from schema.sql. The condition is added next to the one expression
-- the definition is known to hold, "c.status = 'ativo'::text". If that expression is not found exactly once,
-- the file aborts and changes nothing: the live view is not the one this file knows, review it by hand.
--
-- The live definition is printed first ("LIVE DEFINITION BEFORE 44"). That output is the only record of what
-- was there.
--
-- Safe to run twice: the second run finds the condition and only checks it.
-- No other view is touched (v_dashboard_stats also counts archived customers, but nothing reads it).
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICE is
--   the only place where the live definition is printed.
--   Order: after 33 (it creates clientes.deleted_at) and after 42 (it gives this view the New York day; applied
--   before 42, this file would leave a definition that 42's instructions tell you to stop on). Both are
--   checked below: the file aborts, changing nothing, if either is missing.
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Save the whole output (the live definition).
--   3. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- Record of what is about to be replaced. Runs first, so it prints even when a later check aborts.
DO $$
BEGIN
  RAISE NOTICE 'LIVE DEFINITION BEFORE 44, view public.v_clientes_inativos: %',
    E'\n' || coalesce(pg_get_viewdef(to_regclass('public.v_clientes_inativos'), true), 'not present');
END $$;

-- Preflight: what this file depends on, and what CREATE OR REPLACE would silently lose.
DO $$
DECLARE
  v_def text;
  bad   text;
BEGIN
  IF to_regclass('public.v_clientes_inativos') IS NULL THEN
    RAISE EXCEPTION 'view public.v_clientes_inativos does not exist: the live database differs from schema.sql, review by hand';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_attribute a
                  WHERE a.attrelid = 'public.clientes'::regclass AND a.attname = 'deleted_at'
                    AND a.attnum > 0 AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'public.clientes has no column deleted_at: apply migration 33 first';
  END IF;

  v_def := pg_get_viewdef('public.v_clientes_inativos'::regclass);
  IF v_def LIKE '%CURRENT_DATE%' THEN
    RAISE EXCEPTION 'v_clientes_inativos still takes today from CURRENT_DATE: apply migration 42 first';
  END IF;

  SELECT array_to_string(c.reloptions, ', ') INTO bad
    FROM pg_class c
   WHERE c.oid = 'public.v_clientes_inativos'::regclass
     AND EXISTS (SELECT 1 FROM unnest(c.reloptions) o WHERE o NOT LIKE 'security_invoker=%');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'view options this file would reset (add them to the WITH clause first): %', bad;
  END IF;
END $$;

-- Rebuilt from the live definition: only the condition on the customer is added.
DO $$
DECLARE
  v_def    text := pg_get_viewdef('public.v_clientes_inativos'::regclass);
  v_anchor text := 'c.status = ''ativo''::text';
  v_hits   integer;
BEGIN
  IF v_def LIKE '%c.deleted_at IS NULL%' THEN
    RAISE NOTICE 'v_clientes_inativos already skips archived customers, left as it is';
    RETURN;
  END IF;

  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'expected "%" exactly once in the live definition of v_clientes_inativos, found % time(s). Nothing was changed: compare the definition printed above with supabase/schema.sql and add "AND c.deleted_at IS NULL" to its WHERE by hand',
      v_anchor, v_hits;
  END IF;

  -- valid with or without the parentheses pg_get_viewdef puts around each condition
  EXECUTE 'CREATE OR REPLACE VIEW public.v_clientes_inativos WITH (security_invoker = true) AS '
       || replace(v_def, v_anchor, v_anchor || ' AND c.deleted_at IS NULL');
END $$;

DO $$
DECLARE
  v_def text := pg_get_viewdef('public.v_clientes_inativos'::regclass);
BEGIN
  ASSERT v_def LIKE '%c.deleted_at IS NULL%',
    'v_clientes_inativos does not filter archived customers';
  ASSERT v_def LIKE '%America/New_York%' AND v_def NOT LIKE '%CURRENT_DATE%',
    'v_clientes_inativos lost the New York day of migration 42';
  ASSERT (SELECT coalesce(c.reloptions::text, '') ~ 'security_invoker=true'
            FROM pg_class c WHERE c.oid = 'public.v_clientes_inativos'::regclass),
    'v_clientes_inativos is not security_invoker';
  -- behaviour, read-only: no archived customer comes out of the view
  ASSERT NOT EXISTS (SELECT 1 FROM public.v_clientes_inativos v
                       JOIN public.clientes c ON c.id = v.id
                      WHERE c.deleted_at IS NOT NULL),
    'v_clientes_inativos still lists an archived customer';
END $$;

COMMIT;
