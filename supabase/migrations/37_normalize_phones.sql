-- NOT APPLIED. Written without access to the live database.
-- Stores every phone as exactly 10 digits (no mask). Does not merge or delete anything.
BEGIN;

-- 1) Abort if two active clients would collide after normalisation (Driano decides which stays).
DO $$
DECLARE dup text;
BEGIN
  SELECT string_agg(ids, E'\n') INTO dup FROM (
    SELECT right(regexp_replace(telefone, '\D', '', 'g'), 10) AS tel,
           'telefone ' || right(regexp_replace(telefone, '\D', '', 'g'), 10)
             || ': ' || string_agg(id::text, ', ') AS ids
      FROM public.clientes
     WHERE deleted_at IS NULL
       AND telefone IS NOT NULL
       AND length(regexp_replace(telefone, '\D', '', 'g')) IN (10, 11)
     GROUP BY 1
    HAVING count(*) > 1
  ) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION E'clientes ativos com telefone duplicado apos normalizar (resolver a mao, ids):\n%', dup;
  END IF;
END $$;

-- 2) Normalise.
UPDATE public.clientes
   SET telefone = right(regexp_replace(telefone, '\D', '', 'g'), 10)
 WHERE telefone IS NOT NULL
   AND length(regexp_replace(telefone, '\D', '', 'g')) IN (10, 11)
   AND telefone !~ '^\d{10}$';

UPDATE public.contact_leads SET telefone = right(regexp_replace(telefone, '\D', '', 'g'), 10)
 WHERE length(regexp_replace(telefone, '\D', '', 'g')) IN (10, 11) AND telefone !~ '^\d{10}$';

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
