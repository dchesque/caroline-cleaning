-- NOT APPLIED. Written without access to the live database.
-- Stores every real US phone as exactly 10 digits (no mask). Does not merge or delete anything.
-- "Normalised" = digits d (all non-digits stripped):
--   length 10                      -> d
--   length 11 and d starts with 1  -> substr(d, 2)
--   anything else                  -> not normalisable: row untouched, counted by the NOTICE.
-- Every row it rewrites also gets a new updated_at (table trigger).
--
-- HOW TO APPLY
--   Apply AFTER the code of plan 02 is deployed, never before it.
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICE is the
--   only place that says how many clients keep a phone outside the pattern.
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. If it stops with "telefone duplicado", it lists the client ids that share a phone: decide by hand
--      which row stays, then run the dry run again until it passes. Read the NOTICE.
--   3. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERT is the safety net: a session setting must not skip it

-- 1) Abort if two active clients would collide after normalisation (Driano decides which stays).
DO $$
DECLARE dup text;
BEGIN
  SELECT string_agg(g, E'\n') INTO dup FROM (
    SELECT n.tel || ': ' || string_agg(n.id::text, ', ') AS g
      FROM (
        SELECT id,
               CASE WHEN length(d) = 10 THEN d
                    WHEN length(d) = 11 AND d LIKE '1%' THEN substr(d, 2) END AS tel
          FROM (SELECT id, regexp_replace(telefone, '\D', '', 'g') AS d
                  FROM public.clientes
                 WHERE deleted_at IS NULL AND telefone IS NOT NULL) x
      ) n
     WHERE n.tel IS NOT NULL
     GROUP BY n.tel
    HAVING count(*) > 1
  ) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION E'clientes ativos com telefone duplicado apos normalizar (resolver a mao, ids):\n%', dup;
  END IF;
END $$;

-- 2) Normalise.
UPDATE public.clientes
   SET telefone = CASE WHEN length(regexp_replace(telefone, '\D', '', 'g')) = 10
                       THEN regexp_replace(telefone, '\D', '', 'g')
                       ELSE substr(regexp_replace(telefone, '\D', '', 'g'), 2) END
 WHERE telefone IS NOT NULL
   AND telefone !~ '^\d{10}$'
   AND (length(regexp_replace(telefone, '\D', '', 'g')) = 10
        OR (length(regexp_replace(telefone, '\D', '', 'g')) = 11
            AND regexp_replace(telefone, '\D', '', 'g') LIKE '1%'));

UPDATE public.contact_leads
   SET telefone = CASE WHEN length(regexp_replace(telefone, '\D', '', 'g')) = 10
                       THEN regexp_replace(telefone, '\D', '', 'g')
                       ELSE substr(regexp_replace(telefone, '\D', '', 'g'), 2) END
 WHERE telefone IS NOT NULL
   AND telefone !~ '^\d{10}$'
   AND (length(regexp_replace(telefone, '\D', '', 'g')) = 10
        OR (length(regexp_replace(telefone, '\D', '', 'g')) = 11
            AND regexp_replace(telefone, '\D', '', 'g') LIKE '1%'));

DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE telefone IS NOT NULL AND telefone <> '' AND telefone !~ '^\d{10}$';
  RAISE NOTICE 'clientes com telefone fora do padrao (revisar a mao): %', n;
END $$;

-- 3) No active client pair may share a phone.
DO $$ BEGIN
  ASSERT NOT EXISTS (
    SELECT 1 FROM public.clientes
     WHERE deleted_at IS NULL AND telefone ~ '^\d{10}$'
     GROUP BY telefone HAVING count(*) > 1
  ), 'clientes ativos ainda compartilham telefone normalizado';
END $$;

COMMIT;
