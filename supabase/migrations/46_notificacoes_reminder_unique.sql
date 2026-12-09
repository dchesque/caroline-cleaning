-- NOT APPLIED. Written from supabase/schema.sql only (the live database was never audited) and never
-- executed (no Postgres on the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- The rule this file enforces: one reminder per visit, per recipient, per moment the visit is scheduled for.
-- The same visit at the same date and time is never reminded twice. A visit moved to another day or hour
-- is reminded again for the new moment.
--
-- What this file does
-- 1. Stops BEFORE changing anything if notificacoes already holds what the index would forbid: two or
--    more rows of the same reminder (template owner_reminder or visit_reminder) for the same visit at the
--    same start. The error lists them (template, visit id, start, notification ids; at most 20 groups,
--    no customer data).
-- 2. Creates a unique index on notificacoes ((dados->>'appointment_id'), (dados->>'starts_at'), template)
--    for those two templates. The reminder cron (app/api/cron/reminders/route.ts) inserts that row BEFORE
--    it sends, as its lock; dados.starts_at is the visit's date and time as stored ('2026-12-10T14:00:00').
--    Without the index two runs at the same minute (pg_cron and an outside scheduler, or a manual call
--    during the cron) both insert and both send: the customer gets the SMS twice. With it the second
--    insert is refused and that run sends nothing (the route counts it as skipped).
--    Not in the index, so not affected: rows of other templates, rows without an appointment_id, and rows
--    without a starts_at. The last ones are every reminder row written before the route stored starts_at:
--    they are left as they are, and old duplicates among them do NOT stop this file.
-- 3. ASSERTs that the index is there, unique, valid, with those columns and that condition.
--
-- The app works before and after this file (before it, only the two-runs-at-once case above is open);
-- apply it whenever, before or after the deploy of the route that writes starts_at. Safe to run twice.
-- Plain CREATE INDEX inside the transaction: it blocks writes to notificacoes while it builds, which on a
-- table this small is a moment. If a lock cannot be taken within 5 seconds the file fails and changes nothing.
--
-- To see the duplicates yourself, read-only (same rows the check in this file lists):
--   SELECT template, dados->>'appointment_id' AS visit, dados->>'starts_at' AS starts_at, count(*) AS n_rows,
--          string_agg(id::text, ', ' ORDER BY created_at, id) AS ids
--     FROM public.notificacoes
--    WHERE template IN ('owner_reminder', 'visit_reminder')
--      AND dados->>'appointment_id' IS NOT NULL AND dados->>'starts_at' IS NOT NULL
--    GROUP BY template, dados->>'appointment_id', dados->>'starts_at'
--   HAVING count(*) > 1;
-- They are only the record that a reminder went out. To keep the oldest row of each group and delete the
-- others (look at the SELECT above first):
--   DELETE FROM public.notificacoes n
--    USING public.notificacoes keep
--    WHERE n.template IN ('owner_reminder', 'visit_reminder')
--      AND keep.template = n.template
--      AND keep.dados->>'appointment_id' = n.dados->>'appointment_id'
--      AND keep.dados->>'starts_at' = n.dados->>'starts_at'
--      AND (keep.created_at, keep.id) < (n.created_at, n.id);
--
-- HOW TO APPLY
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   Independent of the other pending migrations: any order.
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- Preflight: existing duplicates would make CREATE UNIQUE INDEX fail naming only the first one.
DO $$
DECLARE
  v_groups integer;
  v_list text;
BEGIN
  WITH dup AS (
    SELECT template, dados->>'appointment_id' AS visit, dados->>'starts_at' AS starts_at, count(*) AS n,
           string_agg(id::text, ', ' ORDER BY created_at, id) AS ids
      FROM public.notificacoes
     WHERE template IN ('owner_reminder', 'visit_reminder')
       AND dados->>'appointment_id' IS NOT NULL AND dados->>'starts_at' IS NOT NULL
     GROUP BY template, dados->>'appointment_id', dados->>'starts_at'
    HAVING count(*) > 1
  ), numbered AS (
    SELECT dup.*, row_number() OVER (ORDER BY template, visit, starts_at) AS rn FROM dup
  )
  SELECT count(*),
         string_agg(format('%s | visit %s | start %s | %s rows | ids: %s', template, visit, starts_at, n, ids), E'\n' ORDER BY rn)
           FILTER (WHERE rn <= 20)
    INTO v_groups, v_list
    FROM numbered;

  IF v_groups > 0 THEN
    RAISE EXCEPTION E'% group(s) of duplicate reminder rows (same template, visit and start). Nothing was changed. First 20:\n%',
      v_groups, v_list
      USING HINT = 'Keep one row per group and delete the others, then run this file again. The header of the file has the SELECT that lists them and the DELETE that keeps the oldest.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notificacoes_reminder_per_visit
  ON public.notificacoes ((dados->>'appointment_id'), (dados->>'starts_at'), template)
  WHERE template IN ('owner_reminder', 'visit_reminder')
    AND dados->>'appointment_id' IS NOT NULL AND dados->>'starts_at' IS NOT NULL;

DO $$
DECLARE
  v_def text;
  v_keys integer;
BEGIN
  SELECT pg_get_indexdef(i.indexrelid), i.indnkeyatts INTO v_def, v_keys
    FROM pg_index i
   WHERE i.indexrelid = to_regclass('public.uq_notificacoes_reminder_per_visit')
     AND i.indrelid = 'public.notificacoes'::regclass
     AND i.indisunique AND i.indisvalid;
  ASSERT v_def IS NOT NULL,
    'uq_notificacoes_reminder_per_visit is missing, not unique, not valid or not on public.notificacoes';
  -- IF NOT EXISTS keeps an index of the same name whatever its definition: check it is the one meant here.
  -- Three key columns: without starts_at in the key, a visit moved to another day would never be reminded again.
  ASSERT v_keys = 3
     AND v_def LIKE '%appointment_id%'
     AND v_def LIKE '%starts_at%'
     AND v_def LIKE '%template%'
     AND v_def LIKE '%owner_reminder%'
     AND v_def LIKE '%visit_reminder%',
    format('uq_notificacoes_reminder_per_visit exists with another definition: %s', v_def);
END $$;

COMMIT;
