-- NOT APPLIED. Written from supabase/schema.sql only (the live database was never audited) and never
-- executed (no Postgres on the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- What this file does
-- 1. Stops BEFORE changing anything if the table already holds what the index would forbid: two or more
--    visits that are not cancelled, with the same recurrence, date and start time. The error lists them
--    (visit ids, recurrence id, date, time; at most 20 groups, no customer data). Clean them, run again.
-- 2. Creates a unique index on agendamentos (recorrencia_id, data, horario_inicio) for rows that belong
--    to a recurrence and are not cancelled. From then on the database itself refuses a second copy of a
--    recurring visit, whoever tries to insert it (two cron runs at once, the admin button and the cron).
--    Cancelled rows are left out on purpose: a day that was cancelled can be booked again by hand.
--    Visits without a recurrence are not affected. A row whose status is NULL is not covered either.
-- 3. ASSERTs that the index is there, unique, valid, with those columns and that condition.
--
-- The code that generates the visits (lib/services/recurrences.ts) is already correct for one run at a
-- time without this index; the index is what makes two simultaneous runs safe.
-- Plain CREATE INDEX inside the transaction: it blocks writes to agendamentos while it builds, which on a
-- table this small is a moment. If a lock cannot be taken within 5 seconds the file fails and changes nothing.
-- Safe to run twice: the second run finds the index and only checks it.
--
-- To see the duplicates yourself, read-only, before or after (same rows the check in this file lists):
--   SELECT recorrencia_id, data, horario_inicio, count(*) AS visits,
--          string_agg(id::text || ' (' || status || ')', ', ' ORDER BY created_at, id) AS ids
--     FROM public.agendamentos
--    WHERE recorrencia_id IS NOT NULL AND status <> 'cancelado'
--    GROUP BY recorrencia_id, data, horario_inicio
--   HAVING count(*) > 1
--    ORDER BY data, horario_inicio;
-- For each group keep one visit and cancel (status 'cancelado') or delete the others, by hand: look at
-- each one first, the copy to keep is the one that has the team, notes or a payment attached.
--
-- HOW TO APPLY
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   Independent of 41, 42 and 43: any order.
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
    SELECT recorrencia_id, data, horario_inicio, count(*) AS n,
           string_agg(id::text, ', ' ORDER BY created_at, id) AS ids
      FROM public.agendamentos
     WHERE recorrencia_id IS NOT NULL AND status <> 'cancelado'
     GROUP BY recorrencia_id, data, horario_inicio
    HAVING count(*) > 1
  ), numbered AS (
    SELECT dup.*, row_number() OVER (ORDER BY data, horario_inicio, recorrencia_id) AS rn FROM dup
  )
  SELECT count(*),
         string_agg(format('recorrencia %s | %s %s | %s visits | ids: %s', recorrencia_id, data, horario_inicio, n, ids),
                    E'\n' ORDER BY rn) FILTER (WHERE rn <= 20)
    INTO v_groups, v_list
    FROM numbered;

  IF v_groups > 0 THEN
    RAISE EXCEPTION E'% group(s) of duplicate recurring visits (same recurrence, date and time, not cancelled). Nothing was changed. First 20:\n%',
      v_groups, v_list
      USING HINT = 'Keep one visit per group, cancel or delete the others by hand, then run this file again. The header of the file has a SELECT that lists them.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_agendamentos_recorrencia_data_horario
  ON public.agendamentos (recorrencia_id, data, horario_inicio)
  WHERE recorrencia_id IS NOT NULL AND status <> 'cancelado';

DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_indexdef(i.indexrelid) INTO v_def
    FROM pg_index i
   WHERE i.indexrelid = to_regclass('public.uq_agendamentos_recorrencia_data_horario')
     AND i.indrelid = 'public.agendamentos'::regclass
     AND i.indisunique AND i.indisvalid;
  ASSERT v_def IS NOT NULL,
    'uq_agendamentos_recorrencia_data_horario is missing, not unique, not valid or not on public.agendamentos';
  -- IF NOT EXISTS keeps an index of the same name whatever its definition: check it is the one meant here.
  ASSERT v_def LIKE '%(recorrencia_id, data, horario_inicio)%'
     AND v_def LIKE '%recorrencia_id IS NOT NULL%'
     AND v_def ~ 'status[^<]*<> ''cancelado''',
    format('uq_agendamentos_recorrencia_data_horario exists with another definition: %s', v_def);
END $$;

COMMIT;
