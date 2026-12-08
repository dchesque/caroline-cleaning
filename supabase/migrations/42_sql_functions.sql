-- NOT APPLIED. Written from supabase/schema.sql and supabase/migrations/00_get_client_stats.sql only (the live
-- database was never audited) and never executed (no Postgres on the machine that wrote it, so not even a
-- syntax run): dry-run it first.
--
-- 1. update_cliente_status() (trigger on agendamentos) rewrote the customer's status on every visit that was
--    created or changed status. A cancelled or paused customer, or a lead, with one completed visit went back
--    to 'ativo' (or 'inativo'). Now the status is left alone when it is one a person chose:
--    cancelado, pausado, lead, lead_incomplete, contatado, retorno_futuro, descartado.
--    The trigger keeps moving customers between 'ativo' and 'inativo' exactly as before, and keeps filling
--    data_primeiro_servico for everybody (Carol reads it to know a returning customer).
--    FOR THE OWNER: a lead who gets serviced now stays 'lead' until converted by hand (Convert to client).
-- 2. get_client_stats(): total_gasto summed every paid financeiro row of the customer, costs included.
--    It now sums only tipo = 'receita' (still only status = 'pago').
-- 3. "Today" came from the server clock (CURRENT_DATE, UTC on Supabase), so from 7/8 pm in North Carolina
--    until midnight the database was already on tomorrow. It is now (now() AT TIME ZONE 'America/New_York')::date
--    in update_cliente_status(), v_agenda_hoje, v_clientes_inativos, v_dashboard_stats and
--    v_proximos_agendamentos. In v_dashboard_stats the two comparisons against created_at (leads of the week,
--    rating of the last 90 days) start at New York midnight instead of UTC midnight.
--    Column defaults (DEFAULT CURRENT_DATE) are not touched.
--
-- Views: same columns, same order, same grants (CREATE OR REPLACE VIEW keeps owner and grants). Every view is
-- recreated WITH (security_invoker = true), the option migration 35 sets: CREATE OR REPLACE VIEW without it
-- would turn it off again. v_clientes_inativos is "SELECT c.*": its column list was frozen when the view was
-- created and clientes has gained columns since, so it is rebuilt from its live definition, not from schema.sql.
-- Functions: CREATE OR REPLACE keeps owner, grants and the trigger, but resets SECURITY DEFINER and SET options
-- to what this file says (none, as in the repository). If the live functions had any, the last block aborts.
--
-- Five objects are overwritten with the repository's text (the two functions, v_agenda_hoje, v_dashboard_stats,
-- v_proximos_agendamentos). The repository is not a verified copy of the live database, so the first block
-- prints the live definition of every object this file touches ("LIVE DEFINITION BEFORE 42"). That output is
-- the only record of what was there: a body changed by hand in the dashboard cannot be recovered without it.
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICEs are
--   the only place where the live definitions are printed.
--   Order: after 35. If 42 is applied before 35, the four views become security_invoker at that moment:
--   anything reading them with the anon key gets no rows from then on (35 then finds them done and skips them).
--   Independent of 38: the self-check only writes statuses the original CHECK already accepts.
--   psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--      (The self-check inside already undoes its own test rows either way.)
--   2. Save the whole output. Compare each "LIVE DEFINITION BEFORE 42" with supabase/schema.sql (the trigger
--      function and the views) and supabase/migrations/00_get_client_stats.sql. If a live body differs from the
--      repository in anything but layout, STOP: do not apply, bring the difference back so it is merged into
--      this file first. Read also the last NOTICE ("still taking today from the server clock").
--   3. Put "COMMIT;" back and run it for real.
--   Do NOT wrap the file in an outer "BEGIN; ... ROLLBACK;": this file has its own COMMIT, which would
--   commit the outer BEGIN and apply the migration for real.
BEGIN;

SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- Record of what is about to be replaced. Runs first, so it prints even when a later check aborts.
DO $$
DECLARE obj text;
BEGIN
  FOREACH obj IN ARRAY ARRAY['public.update_cliente_status()', 'public.get_client_stats(uuid)'] LOOP
    RAISE NOTICE 'LIVE DEFINITION BEFORE 42, function %: %', obj,
      E'\n' || coalesce(pg_get_functiondef(to_regprocedure(obj)), 'not present');
  END LOOP;
  FOREACH obj IN ARRAY ARRAY['public.v_agenda_hoje', 'public.v_clientes_inativos',
                             'public.v_dashboard_stats', 'public.v_proximos_agendamentos'] LOOP
    RAISE NOTICE 'LIVE DEFINITION BEFORE 42, view %: %', obj,
      E'\n' || coalesce(pg_get_viewdef(to_regclass(obj), true), 'not present');
  END LOOP;
END $$;

-- Preflight: things CREATE OR REPLACE would silently lose or that the self-check depends on.
DO $$
DECLARE bad text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.agendamentos'::regclass AND NOT t.tgisinternal AND t.tgenabled <> 'D'
                    AND t.tgfoid = to_regprocedure('public.update_cliente_status()')) THEN
    RAISE EXCEPTION 'no enabled trigger on public.agendamentos calls public.update_cliente_status(): the live database differs from schema.sql, review by hand';
  END IF;

  SELECT string_agg(c.relname || ' (' || array_to_string(c.reloptions, ', ') || ')', '; ') INTO bad
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
     AND c.relname IN ('v_agenda_hoje', 'v_clientes_inativos', 'v_dashboard_stats', 'v_proximos_agendamentos')
     AND EXISTS (SELECT 1 FROM unnest(c.reloptions) o WHERE o NOT LIKE 'security_invoker=%');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'view options this file would reset (add them to the WITH clause first): %', bad;
  END IF;
END $$;

CREATE TEMP TABLE _m42_fn ON COMMIT DROP AS
  SELECT p.oid, p.prosecdef, p.proconfig, p.provolatile
    FROM pg_proc p
   WHERE p.oid IN (to_regprocedure('public.update_cliente_status()')::oid,
                   to_regprocedure('public.get_client_stats(uuid)')::oid);

-- 1. Status trigger. Starting point: supabase/schema.sql.
CREATE OR REPLACE FUNCTION public.update_cliente_status()
RETURNS TRIGGER AS $$
DECLARE
  v_hoje DATE := (now() AT TIME ZONE 'America/New_York')::date;
  v_ultimo_servico DATE;
  v_tem_recorrencia_ativa BOOLEAN;
  v_tem_agendamento_futuro BOOLEAN;
BEGIN
  SELECT MAX(data) INTO v_ultimo_servico
  FROM public.agendamentos
  WHERE cliente_id = NEW.cliente_id AND status = 'concluido';

  SELECT EXISTS(SELECT 1 FROM public.recorrencias WHERE cliente_id = NEW.cliente_id AND ativo = TRUE) INTO v_tem_recorrencia_ativa;

  SELECT EXISTS(SELECT 1 FROM public.agendamentos WHERE cliente_id = NEW.cliente_id AND data >= v_hoje AND status NOT IN ('cancelado', 'reagendado')) INTO v_tem_agendamento_futuro;

  UPDATE public.clientes
  SET status = CASE
    WHEN status IN ('cancelado', 'pausado', 'lead', 'lead_incomplete', 'contatado', 'retorno_futuro', 'descartado') THEN status
    WHEN v_ultimo_servico IS NOT NULL AND (v_tem_recorrencia_ativa OR v_tem_agendamento_futuro) THEN 'ativo'
    WHEN v_ultimo_servico IS NOT NULL AND v_ultimo_servico < v_hoje - INTERVAL '90 days' THEN 'inativo'
    WHEN v_ultimo_servico IS NOT NULL AND NOT v_tem_recorrencia_ativa AND NOT v_tem_agendamento_futuro THEN 'ativo'
    ELSE status
  END,
  data_primeiro_servico = COALESCE(data_primeiro_servico, v_ultimo_servico)
  WHERE id = NEW.cliente_id;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Customer totals. Starting point: supabase/migrations/00_get_client_stats.sql.
CREATE OR REPLACE FUNCTION public.get_client_stats(client_id UUID)
RETURNS TABLE (
  total_servicos BIGINT,
  total_gasto DECIMAL,
  rating_medio DECIMAL,
  ultimo_servico DATE
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM agendamentos WHERE cliente_id = client_id AND status = 'concluido'),
    (SELECT COALESCE(SUM(valor), 0) FROM financeiro WHERE cliente_id = client_id AND tipo = 'receita' AND status = 'pago'),
    (SELECT ROUND(AVG(rating), 1) FROM feedback WHERE cliente_id = client_id),
    (SELECT MAX(data) FROM agendamentos WHERE cliente_id = client_id AND status = 'concluido');
END;
$$ LANGUAGE plpgsql;

-- 3. Views. Starting point: supabase/schema.sql (no later migration redefines them).
CREATE OR REPLACE VIEW public.v_agenda_hoje WITH (security_invoker = true) AS
SELECT a.id, a.data, a.horario_inicio, a.horario_fim_estimado, a.tipo, a.status, a.valor_final, a.notas, a.e_recorrente,
  c.id AS cliente_id, c.nome AS cliente_nome, c.telefone AS cliente_telefone, c.endereco_completo AS cliente_endereco,
  c.bedrooms, c.bathrooms, c.acesso_tipo, c.acesso_instrucoes, c.acesso_codigo, c.tem_pets, c.pets_detalhes,
  st.nome AS tipo_servico_nome, st.cor AS tipo_servico_cor
FROM public.agendamentos a
JOIN public.clientes c ON a.cliente_id = c.id
LEFT JOIN public.servicos_tipos st ON a.tipo = st.codigo
WHERE a.data = (now() AT TIME ZONE 'America/New_York')::date AND a.status NOT IN ('cancelado', 'reagendado')
ORDER BY a.horario_inicio;

-- Rebuilt from the live definition (see the header): only the date expression changes.
DO $$
DECLARE
  v_def text := pg_get_viewdef('public.v_clientes_inativos'::regclass);
BEGIN
  IF v_def LIKE '%CURRENT_DATE%' THEN
    EXECUTE 'CREATE OR REPLACE VIEW public.v_clientes_inativos WITH (security_invoker = true) AS '
         || replace(v_def, 'CURRENT_DATE', '(now() AT TIME ZONE ''America/New_York'')::date');
  ELSE
    -- already migrated (second run) or not the schema.sql definition: the last block decides which
    RAISE NOTICE 'v_clientes_inativos: no CURRENT_DATE in the live definition, left as it is';
  END IF;
END $$;

CREATE OR REPLACE VIEW public.v_dashboard_stats WITH (security_invoker = true) AS
SELECT
  (SELECT COUNT(*) FROM public.agendamentos WHERE data = (now() AT TIME ZONE 'America/New_York')::date AND status NOT IN ('cancelado', 'reagendado')) AS agendamentos_hoje,
  (SELECT COUNT(*) FROM public.agendamentos WHERE data = (now() AT TIME ZONE 'America/New_York')::date AND status = 'confirmado') AS confirmados_hoje,
  (SELECT COUNT(*) FROM public.clientes WHERE status = 'lead' AND created_at >= (DATE_TRUNC('week', now() AT TIME ZONE 'America/New_York') AT TIME ZONE 'America/New_York')) AS novos_leads_semana,
  (SELECT COUNT(*) FROM public.clientes WHERE status = 'ativo') AS clientes_ativos,
  (SELECT COALESCE(SUM(valor), 0) FROM public.financeiro WHERE tipo = 'receita' AND status = 'pago' AND DATE_TRUNC('month', data) = DATE_TRUNC('month', (now() AT TIME ZONE 'America/New_York')::date)) AS receita_mes,
  (SELECT COALESCE(SUM(valor), 0) FROM public.financeiro WHERE tipo = 'receita' AND status = 'pago' AND DATE_TRUNC('month', data) = DATE_TRUNC('month', (now() AT TIME ZONE 'America/New_York')::date - INTERVAL '1 month')) AS receita_mes_anterior,
  (SELECT ROUND(AVG(rating), 1) FROM public.feedback WHERE created_at >= (((now() AT TIME ZONE 'America/New_York')::date - INTERVAL '90 days') AT TIME ZONE 'America/New_York')) AS rating_medio;

CREATE OR REPLACE VIEW public.v_proximos_agendamentos WITH (security_invoker = true) AS
SELECT
  a.id,
  a.data,
  a.horario_inicio,
  a.horario_fim_estimado,
  a.tipo,
  a.status,
  a.valor_final,
  a.e_recorrente,
  c.id AS cliente_id,
  c.nome AS cliente_nome,
  c.telefone AS cliente_telefone,
  c.endereco_completo AS cliente_endereco,
  st.nome AS tipo_servico_nome,
  st.cor AS tipo_servico_cor,
  a.data - (now() AT TIME ZONE 'America/New_York')::date AS dias_ate_servico
FROM public.agendamentos a
JOIN public.clientes c ON a.cliente_id = c.id
LEFT JOIN public.servicos_tipos st ON a.tipo = st.codigo
WHERE a.data >= (now() AT TIME ZONE 'America/New_York')::date
  AND a.status NOT IN ('cancelado', 'reagendado', 'concluido')
ORDER BY a.data, a.horario_inicio
LIMIT 50;

-- Self-check: its own throw-away customers, visits and financeiro rows, then everything is rolled back by
-- raising 'rollback-ok' inside the block. Any other error (including a failed ASSERT) aborts the migration.
DO $$
DECLARE
  v_hoje  date := (now() AT TIME ZONE 'America/New_York')::date;
  v_id    uuid;
  v_st    text;
  v_first date;
  v_gasto numeric;
  s       text;
  n       int := 0;
BEGIN
  BEGIN
    -- (a) (b) a status a person chose survives a completed visit plus a scheduled one
    --     (before this migration all three became 'ativo')
    FOREACH s IN ARRAY ARRAY['cancelado', 'lead', 'pausado'] LOOP
      n := n + 1;
      INSERT INTO public.clientes (nome, telefone, status)
        VALUES ('m42 selfcheck ' || s, '000000420' || n::text, s) RETURNING id INTO v_id;
      -- a different hour and minute per test row: a live no-double-booking rule must not trip on our own rows
      INSERT INTO public.agendamentos (cliente_id, tipo, data, horario_inicio, duracao_minutos, status)
        VALUES (v_id, 'regular', v_hoje - 1, make_time(n, n, 0),      1, 'concluido'),
               (v_id, 'regular', v_hoje + 7, make_time(n, 30 + n, 0), 1, 'agendado');
      SELECT status INTO v_st FROM public.clientes WHERE id = v_id;
      ASSERT v_st = s, format('a %s customer became %s', s, v_st);
    END LOOP;

    -- (c) an 'ativo' customer still follows the rule: last service over 90 days ago and nothing ahead ->
    --     'inativo'; a visit scheduled for today -> 'ativo' again
    INSERT INTO public.clientes (nome, telefone, status)
      VALUES ('m42 selfcheck ativo', '0000004209', 'ativo') RETURNING id INTO v_id;
    INSERT INTO public.agendamentos (cliente_id, tipo, data, horario_inicio, duracao_minutos, status)
      VALUES (v_id, 'regular', v_hoje - 100, '03:07', 1, 'concluido');
    SELECT status, data_primeiro_servico INTO v_st, v_first FROM public.clientes WHERE id = v_id;
    ASSERT v_st = 'inativo', format('ativo customer, last service 100 days ago: expected inativo, got %s', v_st);
    ASSERT v_first = v_hoje - 100, format('data_primeiro_servico not filled: %s', v_first);

    INSERT INTO public.agendamentos (cliente_id, tipo, data, horario_inicio, duracao_minutos, status)
      VALUES (v_id, 'regular', v_hoje, '03:07', 1, 'agendado');
    SELECT status INTO v_st FROM public.clientes WHERE id = v_id;
    ASSERT v_st = 'ativo', format('inativo customer with a visit today: expected ativo, got %s', v_st);
    ASSERT EXISTS (SELECT 1 FROM public.v_agenda_hoje WHERE cliente_id = v_id),
      'v_agenda_hoje does not show a visit dated today (New York)';

    -- (d) total_gasto: paid revenue only (before this migration: 140)
    INSERT INTO public.financeiro (cliente_id, tipo, categoria, valor, status)
      VALUES (v_id, 'receita', 'm42 selfcheck', 100, 'pago'),
             (v_id, 'custo',   'm42 selfcheck', 40,  'pago'),
             (v_id, 'receita', 'm42 selfcheck', 7,   'pendente');
    SELECT total_gasto INTO v_gasto FROM public.get_client_stats(v_id);
    ASSERT v_gasto = 100, format('get_client_stats.total_gasto = %s, expected 100', v_gasto);

    RAISE EXCEPTION 'rollback-ok';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'rollback-ok' THEN RAISE; END IF;
  END;
END $$;

DO $$
DECLARE
  v    text;
  def  text;
  lost text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.clientes WHERE nome LIKE 'm42 selfcheck%'),
    'the self-check left its test customers behind';

  def := pg_get_functiondef('public.update_cliente_status()'::regprocedure);
  ASSERT def LIKE '%America/New_York%' AND def NOT LIKE '%CURRENT_DATE%' AND def LIKE '%retorno_futuro%',
    'update_cliente_status was not replaced';
  ASSERT pg_get_functiondef('public.get_client_stats(uuid)'::regprocedure) LIKE '%tipo = ''receita''%',
    'get_client_stats still sums costs';

  FOREACH v IN ARRAY ARRAY['v_agenda_hoje', 'v_clientes_inativos', 'v_dashboard_stats', 'v_proximos_agendamentos'] LOOP
    def := pg_get_viewdef(format('public.%I', v)::regclass);
    ASSERT def LIKE '%America/New_York%' AND def NOT LIKE '%CURRENT_DATE%',
      format('view %s does not take today from America/New_York', v);
    ASSERT (SELECT coalesce(c.reloptions::text, '') ~ 'security_invoker=true'
              FROM pg_class c WHERE c.oid = format('public.%I', v)::regclass),
      format('view %s is not security_invoker', v);
  END LOOP;

  SELECT string_agg(format('%s (before: security definer = %s, settings = %s, volatility = %s)',
                           b.oid::regprocedure, b.prosecdef, coalesce(b.proconfig::text, 'none'), b.provolatile), '; ')
    INTO lost
    FROM _m42_fn b JOIN pg_proc p ON p.oid = b.oid
   WHERE p.prosecdef IS DISTINCT FROM b.prosecdef
      OR p.proconfig IS DISTINCT FROM b.proconfig
      OR p.provolatile IS DISTINCT FROM b.provolatile;
  ASSERT lost IS NULL,
    'the live function had settings this file reset; add them to its CREATE OR REPLACE FUNCTION and run again: ' || lost;

  -- Sweep for objects the repository does not know about. Information only: nothing is changed or aborted.
  -- (now() AT TIME ZONE ...)::date does not match. Column defaults are out of scope and not listed.
  SELECT string_agg(x.o, ', ' ORDER BY x.o) INTO v
    FROM (SELECT 'function ' || p.oid::regprocedure::text AS o
            FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
           WHERE p.pronamespace = 'public'::regnamespace AND l.lanname IN ('sql', 'plpgsql')
             AND p.prosrc ~* 'current_date|(now[(][)]|current_timestamp)[)]?::date'
          UNION ALL
          SELECT 'view ' || c.relname::text
            FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm')
             AND pg_get_viewdef(c.oid) ~* 'current_date|(now[(][)]|current_timestamp)[)]?::date') x;
  RAISE NOTICE 'still taking today from the server clock in schema public (not changed by this file): %',
    coalesce(v, 'nothing found');
END $$;

COMMIT;
