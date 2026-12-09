-- NOT APPLIED. Written without access to the live database and never executed (no Postgres on
-- the machine that wrote it, so not even a syntax run): dry-run it first.
--
-- Makes sure the CHECK constraints on clientes.status and clientes.origem accept the values the
-- app writes. It only ever widens: the new allowed set is the union of
--   (a) every value the old CHECK allowed, (b) every value present in the column right now,
--   (c) status: lead, lead_incomplete, contatado, retorno_futuro, descartado, ativo, pausado,
--       cancelado, inativo; origem: lead_chat, chat_carol.
-- A column with no CHECK stays unconstrained (nothing is created). A CHECK that already accepts
-- (c) is left untouched, so running this twice changes nothing the second time.
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICEs are the
--   only place where the old CHECK definitions are printed (they are not stored anywhere).
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Read every NOTICE, above all "is currently" (the old definition: keep a copy) and "it now allows".
--   3. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them
LOCK TABLE public.clientes IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE m38_required (col text, required text[]) ON COMMIT DROP;
INSERT INTO m38_required VALUES
  ('status', ARRAY['lead', 'lead_incomplete', 'contatado', 'retorno_futuro', 'descartado',
                   'ativo', 'pausado', 'cancelado', 'inativo']),
  ('origem', ARRAY['lead_chat', 'chat_carol']);

DO $$
DECLARE
  spec     record;
  con      record;
  typ      text;
  seen     boolean;
  refused  text[];
  null_ok  boolean;
  old_vals text[];
  present  text[];
  allowed  text[];
BEGIN
  FOR spec IN SELECT col, required FROM m38_required ORDER BY col LOOP
    SELECT t.typname INTO typ
      FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
     WHERE a.attrelid = 'public.clientes'::regclass AND a.attname = spec.col AND NOT a.attisdropped;
    IF typ IS NULL OR typ NOT IN ('text', 'varchar') THEN
      -- an enum would need ALTER TYPE ... ADD VALUE, which this file does not do
      RAISE EXCEPTION 'clientes.%: expected a text/varchar column, found %', spec.col, coalesce(typ, 'no such column');
    END IF;

    seen := false;
    FOR con IN
      SELECT c.conname,
             pg_get_constraintdef(c.oid)        AS def,
             pg_get_expr(c.conbin, c.conrelid)  AS expr,
             c.conkey = ARRAY[a.attnum]         AS only_this_column
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = spec.col AND NOT a.attisdropped
       WHERE c.conrelid = 'public.clientes'::regclass
         AND c.contype = 'c'
         AND a.attnum = ANY (c.conkey)
       ORDER BY c.conname
    LOOP
      seen := true;
      RAISE NOTICE 'clientes.%: CHECK % is currently: %', spec.col, con.conname, con.def;

      IF NOT con.only_this_column THEN
        RAISE NOTICE 'clientes.%: CHECK % also involves other columns: left untouched, review by hand', spec.col, con.conname;
        CONTINUE;
      END IF;

      -- which required values does the current CHECK refuse? (NULL result of a CHECK = accepted)
      EXECUTE format('SELECT array_agg(t.%1$I) FROM unnest($1) AS t(%1$I) WHERE (%2$s) IS FALSE', spec.col, con.expr)
         INTO refused USING spec.required;
      IF refused IS NULL THEN
        RAISE NOTICE 'clientes.%: CHECK % already accepts every required value: left untouched', spec.col, con.conname;
        CONTINUE;
      END IF;

      IF con.def !~ '= ANY \(+ARRAY\[' THEN
        RAISE EXCEPTION 'clientes.%: CHECK % refuses % but is not a plain list of values; change it by hand', spec.col, con.conname, refused;
      END IF;

      EXECUTE format('SELECT (%2$s) IS NOT FALSE FROM (SELECT NULL::text AS %1$I) t', spec.col, con.expr)
         INTO null_ok;

      SELECT array_agg(replace(m[1], '''''', '''')) INTO old_vals
        FROM regexp_matches(con.def, '''((?:[^'']|'''')*)''', 'g') AS m;

      EXECUTE format('SELECT array_agg(DISTINCT %1$I::text) FROM public.clientes WHERE %1$I IS NOT NULL', spec.col)
         INTO present;

      SELECT array_agg(DISTINCT v ORDER BY v) INTO allowed
        FROM unnest(spec.required || coalesce(old_vals, '{}'::text[]) || coalesce(present, '{}'::text[])) AS v;

      EXECUTE format('ALTER TABLE public.clientes DROP CONSTRAINT %I', con.conname);
      EXECUTE format('ALTER TABLE public.clientes ADD CONSTRAINT %I CHECK (%s%I = ANY (ARRAY[%s]))',
                     con.conname,
                     CASE WHEN null_ok THEN '' ELSE format('%I IS NOT NULL AND ', spec.col) END,
                     spec.col,
                     (SELECT string_agg(quote_literal(v), ', ') FROM unnest(allowed) AS v));
      RAISE NOTICE 'clientes.%: CHECK % was refusing %; it now allows % (NULL %)',
                   spec.col, con.conname, refused, allowed,
                   CASE WHEN null_ok THEN 'still allowed' ELSE 'still refused' END;
    END LOOP;

    IF NOT seen THEN
      RAISE NOTICE 'clientes.%: no CHECK constraint, the column is unconstrained: nothing to do', spec.col;
    END IF;
  END LOOP;
END $$;

-- No existing row violates the single-column CHECKs and every required value is accepted.
DO $$
DECLARE
  spec    record;
  con     record;
  bad     bigint;
  refused text[];
BEGIN
  FOR spec IN SELECT col, required FROM m38_required ORDER BY col LOOP
    FOR con IN
      SELECT c.conname, pg_get_expr(c.conbin, c.conrelid) AS expr
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = spec.col AND NOT a.attisdropped
       WHERE c.conrelid = 'public.clientes'::regclass
         AND c.contype = 'c'
         AND c.conkey = ARRAY[a.attnum]
    LOOP
      EXECUTE format('SELECT count(*) FROM public.clientes WHERE NOT (%s)', con.expr) INTO bad;
      ASSERT bad = 0, format('%s rows of clientes violate CHECK %s', bad, con.conname);

      EXECUTE format('SELECT array_agg(t.%1$I) FROM unnest($1) AS t(%1$I) WHERE (%2$s) IS FALSE', spec.col, con.expr)
         INTO refused USING spec.required;
      ASSERT refused IS NULL, format('CHECK %s on clientes.%s still refuses %s', con.conname, spec.col, refused);
    END LOOP;
  END LOOP;
END $$;

COMMIT;
