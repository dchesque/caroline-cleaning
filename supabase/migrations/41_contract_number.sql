-- NOT APPLIED. Written from supabase/schema.sql only (the live database was never audited) and never
-- executed (no Postgres on the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- What this file does
-- 1. Replaces generate_contract_number() (the BEFORE INSERT trigger on contratos that fills numero,
--    format 'CPC-<year>-<4 digits>'). The old one read SPLIT_PART(numero, '-', 2), which is the YEAR,
--    not the sequence: the 1st contract of a year got ...-0001, the 2nd got ...-<year+1> (e.g.
--    'CPC-2026-2027') and every later insert computed that same value again and failed on the UNIQUE
--    constraint of numero. Now it reads the THIRD part, and only counts rows that match
--    'CPC-<year>-<digits>'.
-- 2. The year is taken in America/New_York (not the server clock); the function has
--    SET search_path = public, pg_temp.
-- 3. Concurrency: the function takes a transaction-scoped advisory lock (pg_advisory_xact_lock) before
--    reading MAX, so a second simultaneous insert waits for the first to commit and then sees its number.
--    Smallest correct fix: numero is already UNIQUE, which alone would only turn the race into an error
--    for the caller to retry. The lock is released by commit/rollback.
-- 4. contratos.enviado_em is written by the app (the "send contract" action) but no SQL file in this repo
--    creates it on contratos (schema.sql has that column name only on notificacoes): ADD COLUMN IF NOT EXISTS.
-- 5. Self-check: inserts a throw-away client and three contracts, ASSERTs the numbers are distinct and
--    increasing, then raises 'rollback-ok' (caught) so every test row is undone. Any other error,
--    including a failed ASSERT, aborts the migration. It needs clientes to accept (nome, telefone) only;
--    if a NOT NULL column is missing from that INSERT the dry run will say so.
--
-- HOW TO APPLY
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--      (The self-check inside already undoes its own test rows either way.)
--   2. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

ALTER TABLE public.contratos ADD COLUMN IF NOT EXISTS enviado_em timestamptz;

CREATE OR REPLACE FUNCTION public.generate_contract_number()
RETURNS TRIGGER AS $$
DECLARE
  v_ano TEXT;
  v_sequencia INTEGER;
BEGIN
  v_ano := TO_CHAR(NOW() AT TIME ZONE 'America/New_York', 'YYYY');
  PERFORM pg_advisory_xact_lock(hashtext('contratos.numero'));
  SELECT COALESCE(MAX(CAST(SPLIT_PART(numero, '-', 3) AS INTEGER)), 0) + 1 INTO v_sequencia
    FROM public.contratos
   WHERE numero ~ ('^CPC-' || v_ano || '-[0-9]+$');
  NEW.numero := 'CPC-' || v_ano || '-' || LPAD(v_sequencia::TEXT, 4, '0');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- Self-check: its own throw-away client and three contracts, then everything is rolled back by raising
-- 'rollback-ok' inside the block. Any other error (including a failed ASSERT) aborts the migration.
DO $$
DECLARE
  v_cliente uuid;
  n1 text; n2 text; n3 text;
BEGIN
  BEGIN
    INSERT INTO public.clientes (nome, telefone) VALUES ('m41 selfcheck', '0000000000') RETURNING id INTO v_cliente;
    INSERT INTO public.contratos (cliente_id, tipo_servico, valor_acordado, data_inicio)
      VALUES (v_cliente, 'regular', 1, CURRENT_DATE) RETURNING numero INTO n1;
    INSERT INTO public.contratos (cliente_id, tipo_servico, valor_acordado, data_inicio)
      VALUES (v_cliente, 'regular', 1, CURRENT_DATE) RETURNING numero INTO n2;
    INSERT INTO public.contratos (cliente_id, tipo_servico, valor_acordado, data_inicio)
      VALUES (v_cliente, 'regular', 1, CURRENT_DATE) RETURNING numero INTO n3;

    ASSERT n1 ~ '^CPC-[0-9]{4}-[0-9]+$', format('unexpected number format: %s', n1);
    ASSERT n1 <> n2 AND n2 <> n3 AND n1 <> n3, format('numbers not distinct: %s %s %s', n1, n2, n3);
    ASSERT SPLIT_PART(n1, '-', 3)::int < SPLIT_PART(n2, '-', 3)::int
       AND SPLIT_PART(n2, '-', 3)::int < SPLIT_PART(n3, '-', 3)::int,
      format('numbers not increasing: %s %s %s', n1, n2, n3);

    RAISE EXCEPTION 'rollback-ok';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'rollback-ok' THEN RAISE; END IF;
  END;
END $$;

DO $$
BEGIN
  ASSERT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'contratos' AND column_name = 'enviado_em'),
    'contratos.enviado_em is missing';
  ASSERT pg_get_functiondef('public.generate_contract_number'::regproc) LIKE '%''-'', 3)%',
    'generate_contract_number does not read the third part';
END $$;

COMMIT;
