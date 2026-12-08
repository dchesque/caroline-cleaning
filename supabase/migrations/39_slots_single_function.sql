-- NOT APPLIED. Written without access to the live database and never executed (no Postgres on the
-- machine that wrote it, so not even a syntax run): dry-run it first.
--
-- One slots function, with the travel buffer inside it. In one transaction (any failed check rolls
-- everything back):
--   1. prints the live definition, owner and grants of EVERY public.get_available_slots overload
--      (the repo only has the two-argument one: schema.sql:567 = migration 14; migration 25 proves a
--      (date, integer, uuid) overload exists live, and its body is in no file). Keep a copy of the NOTICEs;
--   2. drops them all and creates the only one:
--        public.get_available_slots(p_data date, p_duracao_minutos integer DEFAULT 180, p_equipe_id uuid DEFAULT NULL)
--        RETURNS TABLE (slot_inicio time, slot_fim time, disponivel boolean)   -- same columns as before
--      The argument names are the live ones on purpose (the plan asked for a shorter one for the duration): every call the old and the
--      new code make keeps resolving, so there is no order of deploy that breaks booking.
--      One row per candidate start (opening hour, then every 60 minutes while the visit still ends by
--      closing time: the old window and step). disponivel says whether that start is free;
--   3. agendamentos.tipo: a CHECK that refuses 'post_construction' is rebuilt as its own list plus that
--      value (never narrower; no CHECK = nothing done);
--   4. deletes the fake travel rows (tipo = 'deslocamento') from today (New York) on. Past ones stay.
--      On a database that matches schema.sql this deletes nothing: its CHECK on tipo forbids the value;
--   5. tests the function on 2099-01-05 with its own client, visit and settings, all undone;
--   6. asserts there is exactly one get_available_slots, the three-argument one.
--   Running the file a second time is safe: it finds the one function, recreates it with the same grants,
--   and deletes whatever future travel rows appeared since.
--
-- THE RULE
--   A start s is free when, for every visit [a, b) of that day whose status is not 'cancelado' or
--   'reagendado' (when p_equipe_id is given: the visits of that team AND the visits with no team; travel
--   rows are not visits):
--        s + p_duracao_minutos + buffer <= a   OR   s >= b + buffer
--   buffer  = configuracoes 'buffer_deslocamento' in minutes; missing or not a whole number: 60.
--   b       = horario_fim_estimado; when it is NULL or not after the start: start + duracao_minutos (NULL: 180).
--   hours   = configuracoes 'horario_inicio' / 'horario_fim'; missing or unreadable: 08:00 / 18:00.
--   today   = (now() AT TIME ZONE 'America/New_York')::date. A date before today has no free start; today,
--             a start at or before the New York clock is not free.
--   Bad settings or arguments never raise: defaults, or no rows (p_duracao_minutos NULL or <= 0).
--
-- DEPLOY ORDER: EITHER WORKS. RECOMMENDED: THIS FILE FIRST, THEN THE CODE
--   Old and new code call with the same argument names, so nothing breaks in either window.
--   This file first (old code, new function): slots already keep the buffer on both sides of a visit. The
--     old code still writes a travel row before each chat booking. Those rows are harmless leftovers (the
--     function and the new code ignore them); they show in the Agenda until this file is run once more.
--   Code first (new code, old functions): no travel row is written any more and the old function keeps no
--     buffer after a visit ends, so until this file is applied chat can book a visit that starts right when
--     another one ends. Those bookings are real and stay.
--   So: (1) dry-run; (2) apply this file; (3) deploy the code; (4) if chat booked anything between (2) and
--   (3), run this file again: its "travel rows" NOTICE says how many it removed.
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICEs are
--   the only place where the dropped function bodies are printed (they are not stored anywhere).
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Read every NOTICE: "live overload" (compare the body with the rule above: anything the live
--      function did that the rule does not say is lost), "is created" (security and grants of the new one),
--      "travel rows" (how many are deleted) and "CHECK".
--   3. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL statement_timeout = '60s';
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- The app writes agendamentos.equipe_id (carol-services.ts createAppointment) but schema.sql does not have it.
DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = 'public.agendamentos'::regclass AND attname = 'equipe_id'
                    AND atttypid = 'uuid'::regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'public.agendamentos.equipe_id (uuid) does not exist: the team filter of get_available_slots needs it';
  END IF;
END $pre$;

-- 1. Print and drop every overload; remember who could call them and whether they ran as their owner.
CREATE TEMP TABLE m39_before (overloads integer, all_definer boolean, executors text[]) ON COMMIT DROP;

DO $drop$
DECLARE
  f            record;
  r            text;
  v_count      integer := 0;
  v_definer    boolean := true;
  v_executors  text[] := '{}';
BEGIN
  FOR f IN
    SELECT p.oid, p.prosecdef, p.proacl,
           pg_get_function_identity_arguments(p.oid) AS args,
           pg_get_userbyid(p.proowner) AS owner,
           pg_get_functiondef(p.oid)   AS def
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'get_available_slots'
     ORDER BY p.pronargs
  LOOP
    v_count := v_count + 1;
    v_definer := v_definer AND f.prosecdef;
    RAISE NOTICE 'get_available_slots: live overload (%) (owner %, grants %) is: %',
                 f.args, f.owner, coalesce(f.proacl::text, 'default'), f.def;
    FOREACH r IN ARRAY ARRAY['public', 'anon', 'authenticated', 'service_role'] LOOP
      -- a role that does not exist would make has_function_privilege raise
      CONTINUE WHEN r = ANY (v_executors) OR (r <> 'public' AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r));
      IF has_function_privilege(r, f.oid, 'EXECUTE') THEN
        v_executors := v_executors || r;
      END IF;
    END LOOP;
    EXECUTE format('DROP FUNCTION %s', f.oid::regprocedure);   -- no CASCADE: something that depends on it aborts the migration
  END LOOP;
  INSERT INTO m39_before VALUES (v_count, v_count > 0 AND v_definer, v_executors);
END $drop$;

-- 2. The only one.
CREATE OR REPLACE FUNCTION public.get_available_slots(
  p_data             date,
  p_duracao_minutos  integer DEFAULT 180,
  p_equipe_id        uuid DEFAULT NULL
)
RETURNS TABLE (slot_inicio time, slot_fim time, disponivel boolean)
LANGUAGE plpgsql
SET search_path = public
AS $fn$
DECLARE
  -- minutes since midnight: time + interval wraps at 24:00, integers do not
  v_open    integer := 8 * 60;
  v_close   integer := 18 * 60;
  v_buffer  integer := 60;
  v_today   date    := (now() AT TIME ZONE 'America/New_York')::date;
  v_now     integer := floor(EXTRACT(EPOCH FROM (now() AT TIME ZONE 'America/New_York')::time) / 60)::integer;
  v_key     text;
  v_txt     text;
BEGIN
  IF p_data IS NULL OR p_duracao_minutos IS NULL OR p_duracao_minutos <= 0 THEN
    RETURN;
  END IF;

  -- valor is JSON: "08:00" or 60, sometimes a string holding quotes. A value that does not parse keeps the default.
  FOR v_key, v_txt IN
    SELECT c.chave, btrim(c.valor::text, '"\ ')
      FROM public.configuracoes c
     WHERE c.chave IN ('horario_inicio', 'horario_fim', 'buffer_deslocamento')
  LOOP
    IF v_key = 'buffer_deslocamento' THEN
      IF v_txt ~ '^\d{1,4}$' THEN
        v_buffer := v_txt::integer;
      END IF;
    ELSIF v_txt ~ '^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$' THEN
      IF v_key = 'horario_inicio' THEN
        v_open := floor(EXTRACT(EPOCH FROM v_txt::time) / 60)::integer;
      ELSE
        v_close := floor(EXTRACT(EPOCH FROM v_txt::time) / 60)::integer;
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY
  WITH visitas AS (
    SELECT i.ini,
           CASE WHEN a.horario_fim_estimado > a.horario_inicio
                THEN ceil(EXTRACT(EPOCH FROM a.horario_fim_estimado) / 60)::integer
                ELSE i.ini + COALESCE(a.duracao_minutos, 180)
           END AS fim
      FROM public.agendamentos a
     CROSS JOIN LATERAL (SELECT floor(EXTRACT(EPOCH FROM a.horario_inicio) / 60)::integer AS ini) i
     WHERE a.data = p_data
       AND (a.status IS NULL OR a.status NOT IN ('cancelado', 'reagendado'))
       AND a.tipo::text IS DISTINCT FROM 'deslocamento'   -- old travel rows: the buffer below replaces them
       -- a visit with no team (every chat booking) blocks every team
       AND (p_equipe_id IS NULL OR a.equipe_id IS NULL OR a.equipe_id = p_equipe_id)
  )
  SELECT make_time(s.m / 60, s.m % 60, 0),
         make_time((s.m + p_duracao_minutos) / 60, (s.m + p_duracao_minutos) % 60, 0),
         NOT (p_data < v_today OR (p_data = v_today AND s.m <= v_now))
         AND NOT EXISTS (
           SELECT 1 FROM visitas v
            WHERE NOT (s.m + p_duracao_minutos + v_buffer <= v.ini OR s.m >= v.fim + v_buffer)
         )
    FROM generate_series(v_open, v_close - p_duracao_minutos, 60) AS s(m)
   ORDER BY s.m;
END;
$fn$;

-- Dropping a function drops its grants, and a new one gets the schema defaults (on Supabase: everyone).
-- Give back only what was there: a role may call the new function if it could call an old one;
-- SECURITY DEFINER only if every old one was (the repo's definition is INVOKER: callers see what RLS lets them).
DO $acl$
DECLARE
  b  record;
  r  text;
BEGIN
  SELECT * INTO STRICT b FROM m39_before;
  IF b.all_definer THEN
    ALTER FUNCTION public.get_available_slots(date, integer, uuid) SECURITY DEFINER;
  END IF;
  REVOKE ALL ON FUNCTION public.get_available_slots(date, integer, uuid) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);
    EXECUTE format('REVOKE ALL ON FUNCTION public.get_available_slots(date, integer, uuid) FROM %I', r);
    -- service_role is the app (Carol and /api/carol/query): it must always be able to call
    IF r = 'service_role' OR r = ANY (b.executors) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.get_available_slots(date, integer, uuid) TO %I', r);
    END IF;
  END LOOP;
  IF 'public' = ANY (b.executors) THEN
    GRANT EXECUTE ON FUNCTION public.get_available_slots(date, integer, uuid) TO PUBLIC;
  END IF;
  RAISE NOTICE 'get_available_slots(date, integer, uuid) is created: % old overload(s) dropped, security %, EXECUTE for service_role plus what could call before: %',
               b.overloads, CASE WHEN b.all_definer THEN 'DEFINER' ELSE 'INVOKER' END, b.executors;
END $acl$;

-- 3. agendamentos.tipo accepts 'post_construction' (same method as migration 38: only ever widens).
DO $chk$
DECLARE
  con       record;
  seen      boolean := false;
  accepted  boolean;
  null_ok   boolean;
  old_vals  text[];
  present   text[];
  allowed   text[];
BEGIN
  FOR con IN
    SELECT c.conname,
           pg_get_constraintdef(c.oid)        AS def,
           pg_get_expr(c.conbin, c.conrelid)  AS expr,
           c.conkey = ARRAY[a.attnum]         AS only_this_column
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'tipo' AND NOT a.attisdropped
     WHERE c.conrelid = 'public.agendamentos'::regclass
       AND c.contype = 'c'
       AND a.attnum = ANY (c.conkey)
     ORDER BY c.conname
  LOOP
    seen := true;
    RAISE NOTICE 'agendamentos.tipo: CHECK % is currently: %', con.conname, con.def;

    IF NOT con.only_this_column THEN
      RAISE NOTICE 'agendamentos.tipo: CHECK % also involves other columns: left untouched, review by hand', con.conname;
      CONTINUE;
    END IF;

    -- NULL result of a CHECK = accepted
    EXECUTE format('SELECT (%s) IS NOT FALSE FROM (SELECT ''post_construction''::text AS tipo) t', con.expr) INTO accepted;
    IF accepted THEN
      RAISE NOTICE 'agendamentos.tipo: CHECK % already accepts post_construction: left untouched', con.conname;
      CONTINUE;
    END IF;

    IF con.def !~ '= ANY \(+ARRAY\[' THEN
      RAISE EXCEPTION 'agendamentos.tipo: CHECK % refuses post_construction but is not a plain list of values; change it by hand', con.conname;
    END IF;

    EXECUTE format('SELECT (%s) IS NOT FALSE FROM (SELECT NULL::text AS tipo) t', con.expr) INTO null_ok;

    SELECT array_agg(replace(m[1], '''''', '''')) INTO old_vals
      FROM regexp_matches(con.def, '''((?:[^'']|'''')*)''', 'g') AS m;

    SELECT array_agg(DISTINCT a.tipo::text) INTO present FROM public.agendamentos a WHERE a.tipo IS NOT NULL;

    SELECT array_agg(DISTINCT v ORDER BY v) INTO allowed
      FROM unnest(ARRAY['post_construction'] || coalesce(old_vals, '{}'::text[]) || coalesce(present, '{}'::text[])) AS v;

    EXECUTE format('ALTER TABLE public.agendamentos DROP CONSTRAINT %I', con.conname);
    EXECUTE format('ALTER TABLE public.agendamentos ADD CONSTRAINT %I CHECK (%stipo = ANY (ARRAY[%s]))',
                   con.conname,
                   CASE WHEN null_ok THEN '' ELSE 'tipo IS NOT NULL AND ' END,
                   (SELECT string_agg(quote_literal(v), ', ') FROM unnest(allowed) AS v));
    RAISE NOTICE 'agendamentos.tipo: CHECK % was refusing post_construction; it now allows % (NULL %)',
                 con.conname, allowed, CASE WHEN null_ok THEN 'still allowed' ELSE 'still refused' END;
  END LOOP;

  IF NOT seen THEN
    RAISE NOTICE 'agendamentos.tipo: no CHECK constraint (column type %): nothing to do',
                 (SELECT format_type(a.atttypid, a.atttypmod) FROM pg_attribute a
                   WHERE a.attrelid = 'public.agendamentos'::regclass AND a.attname = 'tipo' AND NOT a.attisdropped);
  END IF;
END $chk$;

-- 4. Future travel rows go: the buffer is the function's now. Rows of other tables that point at one of them:
--    ON DELETE CASCADE would delete them, so that aborts (except agendamento_equipe: a staff assignment of a
--    fake row means nothing without it); ON DELETE SET NULL keeps the row and empties the pointer (printed).
--    In schema.sql: feedback and agendamento_equipe cascade; financeiro and agendamentos.reagendado_de set NULL.
DO $del$
DECLARE
  v_today  date := (now() AT TIME ZONE 'America/New_York')::date;
  fk       record;
  n        bigint;
  n_past   bigint;
  deps     bigint;
BEGIN
  SELECT count(*) FILTER (WHERE a.data >= v_today), count(*) FILTER (WHERE a.data < v_today)
    INTO n, n_past
    FROM public.agendamentos a
   WHERE a.tipo = 'deslocamento';
  RAISE NOTICE 'agendamentos: % travel rows (tipo = deslocamento) dated % or later are deleted; % older ones stay as history',
               n, v_today, n_past;

  FOR fk IN
    SELECT c.conname, c.conrelid::regclass AS tbl, a.attname AS col, c.confdeltype,
           (c.conrelid = to_regclass('public.agendamento_equipe')) IS TRUE AS is_assignment
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f' AND c.confrelid = 'public.agendamentos'::regclass
     ORDER BY c.conname
  LOOP
    EXECUTE format('SELECT count(*) FROM %s d JOIN public.agendamentos t ON t.id = d.%I
                     WHERE t.tipo = ''deslocamento'' AND t.data >= $1', fk.tbl, fk.col)
       INTO deps USING v_today;
    CONTINUE WHEN deps = 0;
    IF fk.confdeltype = 'c' AND NOT fk.is_assignment THEN
      RAISE EXCEPTION '% rows of %.% point at a future travel row and % would delete them with it: look at those rows first',
                      deps, fk.tbl, fk.col, fk.conname;
    END IF;
    RAISE NOTICE 'agendamentos: % rows of %.% point at a future travel row (% on delete: %)',
                 deps, fk.tbl, fk.col, fk.conname,
                 CASE fk.confdeltype WHEN 'c' THEN 'deleted with it' WHEN 'n' THEN 'kept, pointer set to NULL'
                                     WHEN 'd' THEN 'kept, pointer set to its default' ELSE 'the delete below will fail' END;
  END LOOP;

  DELETE FROM public.agendamentos a WHERE a.tipo = 'deslocamento' AND a.data >= v_today;
END $del$;

-- 5. Self-test. Everything it writes (settings, client, team, visit) is undone by the 'rollback-ok' exception;
--    a failed ASSERT is not caught and aborts the migration.
DO $test$
DECLARE
  d        date := DATE '2099-01-05';
  v_cli    uuid;
  v_vis    uuid;
  v_ref    regclass;
  v_team   uuid;                        -- the visit's team; stays NULL when a throw-away team cannot be made
  v_other  uuid := gen_random_uuid();   -- a team with no visit
  v_all    time[] := '{07:30,08:30,09:30,10:30,11:30,12:30,13:30,14:30,15:30}';
  v_around time[] := '{07:30,12:30,13:30,14:30,15:30}';   -- nothing strictly between 07:30 and 12:30
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.agendamentos a WHERE a.data = d), 'the test date already has rows: pick another one';

  -- The settings the expected lists depend on: buffer 30, open 07:30-18:00
  INSERT INTO public.configuracoes (chave, valor) VALUES
    ('buffer_deslocamento', '30'), ('horario_inicio', '"07:30"'), ('horario_fim', '"18:00"')
  ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor;

  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120) s) = v_all,
         'empty day, 07:30-18:00, 120 min: every hour from 07:30 to 15:30 must be free (window or step changed)';
  ASSERT (SELECT count(*) = 9 AND bool_and(s.slot_fim = s.slot_inicio + interval '120 minutes') FROM public.get_available_slots(d, 120) s),
         'slot_fim must be slot_inicio + the duration';

  -- The visit's team: when equipe_id has a foreign key the team must exist, so a throw-away one
  SELECT c.confrelid::regclass INTO v_ref
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'equipe_id' AND NOT a.attisdropped
   WHERE c.conrelid = 'public.agendamentos'::regclass AND c.contype = 'f' AND c.conkey = ARRAY[a.attnum];
  IF v_ref IS NULL THEN
    v_team := gen_random_uuid();
  ELSE
    BEGIN
      EXECUTE format('INSERT INTO %s (nome) VALUES (%L) RETURNING id', v_ref, 'm39 self-test') INTO v_team;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'self-test: no throw-away row could be made in % (%): the visit is tested without a team; "another team does not block" and "its own team blocks" are not checked',
                   v_ref, SQLERRM;
    END;
  END IF;

  INSERT INTO public.clientes (nome, telefone) VALUES ('m39 self-test', '0000000039') RETURNING id INTO v_cli;
  INSERT INTO public.agendamentos (cliente_id, tipo, data, horario_inicio, horario_fim_estimado, duracao_minutos, status, equipe_id)
  VALUES (v_cli, 'regular', d, '10:00', '12:00', 120, 'agendado', v_team)
  RETURNING id INTO v_vis;

  -- visit 10:00-12:00, buffer 30, asking 120: 07:30 ends exactly one buffer before, 12:30 starts exactly one after
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120) s) = v_around,
         'visit 10:00-12:00 + buffer 30: free starts must be 07:30 and 12:30 onwards';
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120, NULL) s) = v_around,
         'with no team given every visit blocks';
  IF v_team IS NOT NULL THEN
    ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120, v_other) s) = v_all,
           'the visit of another team must not block';
    ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120, v_team) s) = v_around,
           'the visit of the team asked for must block';
  END IF;

  -- from here on the visit has no team, like every chat booking: it blocks any team (v_other needs no row)
  UPDATE public.agendamentos SET equipe_id = NULL WHERE id = v_vis;
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120, v_other) s) = v_around,
         'a visit with no team must block every team';

  UPDATE public.agendamentos SET horario_fim_estimado = NULL WHERE id = v_vis;
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120) s) = v_around,
         'a visit with no end time must block for its duracao_minutos';

  -- a buffer that is not a number: no error, 60 is used (07:30 is now too close, 12:30 too early)
  UPDATE public.configuracoes SET valor = '"abc"' WHERE chave = 'buffer_deslocamento';
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120) s) = '{13:30,14:30,15:30}'::time[],
         'an unreadable buffer must fall back to 60 minutes';

  UPDATE public.agendamentos SET status = 'cancelado' WHERE id = v_vis;
  ASSERT (SELECT array_agg(s.slot_inicio ORDER BY s.slot_inicio) FILTER (WHERE s.disponivel) FROM public.get_available_slots(d, 120) s) = v_all,
         'a cancelled visit must not block';

  ASSERT NOT EXISTS (SELECT 1 FROM public.get_available_slots((now() AT TIME ZONE 'America/New_York')::date, 60) s
                      WHERE s.disponivel AND s.slot_inicio <= (now() AT TIME ZONE 'America/New_York')::time),
         'today, a start that already passed on the New York clock is offered';
  ASSERT (SELECT count(*) = 9 AND NOT bool_or(s.disponivel)
            FROM public.get_available_slots((now() AT TIME ZONE 'America/New_York')::date - 1, 120) s),
         'yesterday (New York) must list its nine starts with none free';
  ASSERT (SELECT count(*) = 8 FROM public.get_available_slots(d) s),
         'with no duration given it must be 180 minutes: 07:30 to 14:30';

  RAISE EXCEPTION 'rollback-ok';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'rollback-ok' THEN
    RAISE;
  END IF;
  RAISE NOTICE 'get_available_slots: self-test passed and undone';
END $test$;

-- 6. What must be true before anything is saved.
DO $final$
DECLARE
  con       record;
  accepted  boolean;
BEGIN
  ASSERT (SELECT count(*) FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'get_available_slots') = 1,
         'there must be exactly one public.get_available_slots';
  ASSERT (SELECT pg_get_function_identity_arguments(p.oid) = 'p_data date, p_duracao_minutos integer, p_equipe_id uuid'
                 AND p.pronargdefaults = 2
                 AND p.proconfig @> ARRAY['search_path=public']
            FROM pg_proc p
           WHERE p.oid = to_regprocedure('public.get_available_slots(date, integer, uuid)')),
         'get_available_slots must be (p_data date, p_duracao_minutos integer DEFAULT 180, p_equipe_id uuid DEFAULT NULL) with search_path = public';
  ASSERT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
              THEN has_function_privilege('service_role', 'public.get_available_slots(date, integer, uuid)', 'EXECUTE')
              ELSE true END,
         'service_role (the app) cannot call get_available_slots';
  ASSERT NOT EXISTS (SELECT 1 FROM public.agendamentos a
                      WHERE a.tipo = 'deslocamento' AND a.data >= (now() AT TIME ZONE 'America/New_York')::date),
         'future travel rows are still there';
  ASSERT NOT EXISTS (SELECT 1 FROM public.clientes c WHERE c.nome = 'm39 self-test' AND c.telefone = '0000000039')
         AND NOT EXISTS (SELECT 1 FROM public.agendamentos a WHERE a.data = DATE '2099-01-05'),
         'the self-test left rows behind';

  FOR con IN
    SELECT c.conname, pg_get_expr(c.conbin, c.conrelid) AS expr
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'tipo' AND NOT a.attisdropped
     WHERE c.conrelid = 'public.agendamentos'::regclass AND c.contype = 'c' AND c.conkey = ARRAY[a.attnum]
  LOOP
    EXECUTE format('SELECT (%s) IS NOT FALSE FROM (SELECT ''post_construction''::text AS tipo) t', con.expr) INTO accepted;
    ASSERT accepted, format('CHECK %s on agendamentos.tipo still refuses post_construction', con.conname);
  END LOOP;
END $final$;

NOTIFY pgrst, 'reload schema';   -- PostgREST must see that there is one function now (sent on COMMIT only)

COMMIT;
