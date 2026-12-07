-- NOT APPLIED. Written from supabase/schema.sql only (the live database was never audited) and never
-- executed (no Postgres on the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- 1. generate_contract_number() read SPLIT_PART(numero, '-', 2), which is the YEAR of 'CPC-2026-0001'.
--    The sequence is the THIRD part. With the wrong part every contract of a year got number ...-0001
--    (MAX(year)+1 = 2027 -> 'CPC-2026-2027', then 2028...) and the numbers stopped being sequential.
--    Fixed: SPLIT_PART(numero, '-', 3), and only rows matching 'CPC-<year>-<digits>' are counted.
-- 2. Concurrency: two inserts at the same moment would both read the same MAX and get the same number.
--    The function now takes a transaction-scoped advisory lock (pg_advisory_xact_lock) before reading MAX,
--    so the second insert waits for the first to commit and then sees its number. This is the smallest
--    correct fix: contratos.numero already has UNIQUE, which would only turn the race into an error
--    that the caller would have to retry. The lock is released at commit/rollback by itself.
-- 3. contratos.enviado_em is in schema.sql, but may be missing in the live database: added if absent.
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
  v_ano := TO_CHAR(NOW(), 'YYYY');
  PERFORM pg_advisory_xact_lock(hashtext('contratos.numero'));
  SELECT COALESCE(MAX(CAST(SPLIT_PART(numero, '-', 3) AS INTEGER)), 0) + 1 INTO v_sequencia
    FROM public.contratos
   WHERE numero ~ ('^CPC-' || v_ano || '-[0-9]+$');
  NEW.numero := 'CPC-' || v_ano || '-' || LPAD(v_sequencia::TEXT, 4, '0');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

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
