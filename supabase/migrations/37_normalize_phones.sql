-- NOT APPLIED. Written without access to the live database.
-- Stores every real US phone as exactly 10 digits (no mask). Does not merge or delete anything.
-- "Normalised" = digits d (all non-digits stripped):
--   length 10                      -> d
--   length 11 and d starts with 1  -> substr(d, 2)
--   anything else                  -> not normalisable: row untouched, counted by the NOTICE.
BEGIN;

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
