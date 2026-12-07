-- NOT APPLIED. Written without access to the live database; discovers views, tables and policies at apply time. Read the NOTICE output when applying.
--
-- What it does, in one transaction (any failed check rolls everything back):
--   0. preflight (is_admin() usable, migration 34 in effect); saves every policy of schemas public and storage in
--      public.policy_backup (created if missing; RLS on, no policy: service-role only); records what role anon
--      really reads from the WHITELIST tables;
--   1. every view in public gets security_invoker = true (the caller's RLS applies);
--   2. every table in public gets RLS enabled; a table that had RLS off and no policy at all
--      also gets an admin-only policy (admin_all_<table>), so admin screens keep working;
--   3. every policy in public that is not admin-only is dropped and recreated as
--      public.is_admin(), role authenticated. Survivors: the anonymous SELECTs in the
--      WHITELIST below and the user's own row on user_profiles (auth.uid() = id);
--   4. reads the WHITELIST tables as anon again and aborts if the set of configuracoes keys anon can read changed,
--      if a row count changed, or if anon can read a configuracoes key that looks like a secret.
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICEs are the
--   only place that says what was dropped, kept and created.  psql -v ON_ERROR_STOP=1 -f <this file>
--   Run it as the login role, with no SET ROLE before it (the anon check ends with RESET ROLE).
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Read every NOTICE, above all "RLS enabled", "no policy: ... reachable only with the service-role key"
--      (a table with no policy returns 0 rows to the admin panel, with no error), "policy kept" (read the
--      expression: "is_admin() OR something" is kept as it is) and "anon can read".
--   3. Put "COMMIT;" back and run it for real.
--   The executing role must be allowed to SET ROLE anon (postgres on Supabase is). If it is not, or anon has no
--   SELECT grant on a WHITELIST table, the migration aborts with "permission denied" and saves nothing: intended.
--   Rollback source: select * from public.policy_backup where migration = '35' order by taken_at, tablename, policyname;
--   (one snapshot per committed run; the earliest taken_at is the state before this migration.)
--
-- PREREQUISITES (code that must be on the service-role client before applying)
--   app/api/contact/route.ts                     INSERT contact_leads
--                                                -- DONE on this branch (service-role client)
--   app/api/webhook/n8n/route.ts                 writes mensagens_chat, chat_sessions, clientes, agendamentos
--                                                -- DONE on this branch (service-role client)
--   app/api/notifications/send/route.ts          writes notificacoes (the bearer path has no logged-in user)
--                                                -- DONE on this branch (service-role client)
--   app/(public)/contrato/[id]/assinar/page.tsx  reads and updates contratos from the browser
--                                                -- plan 04 task 6 (server action signContract):
--                                                -- DO NOT APPLY 35 BEFORE THAT CODE IS DEPLOYED
--   app/api/slots/route.ts                       rpc get_available_slots with the anon server client (SECURITY INVOKER)
--   app/api/chat/status/route.ts                 reads mensagens_chat with the anon server client
--                                                -- both have no caller in the repo and already read nothing as anon
--                                                -- (every slot "free", "no new message"), so 35 changes nothing for
--                                                -- them. Confirm with n8n that no flow calls them before applying.
--                                                -- Roadmap D12 deletes both in plan 05.
--   public.sistema_heartbeat            migration 23 kept an anon UPDATE policy ("Allow ANON heartbeat update").
--                                       It becomes admin-only here. Nothing in the repo pings that table: whatever
--                                       does (n8n, an uptime cron) with the anon key will update 0 rows, no error.
--   anything outside the repo using the anon key (n8n flows, scripts): after this it reads only the WHITELIST
--   and writes nothing. servicos_tipos, addons and precos_base lose their anonymous read (no public code uses it).
BEGIN;
SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- WHITELIST: the only anonymous access left after this migration. One row per table the public
-- site reads with the anon key. Existing policies are kept exactly as they are, never created or widened.
-- qual_must_match: regex the policy's USING expression must match to be kept (NULL = keep as is).
CREATE TEMP TABLE _m35_anon_whitelist (tablename text, cmd text, qual_must_match text) ON COMMIT DROP;
INSERT INTO _m35_anon_whitelist VALUES
  -- landing settings: lib/business-config-server.ts:12, lib/business-config.ts:595,
  -- app/api/config/public/route.ts:61, app/api/tracking/config/route.ts:29, app/api/ready/route.ts:12.
  -- Only a key-filtered policy survives: USING (true) here would expose tracking_meta_access_token.
  ('configuracoes',   'SELECT', 'chave'),
  -- footer service areas: components/landing/footer.tsx:15, app/api/config/public/route.ts:67
  ('areas_atendidas', 'SELECT', NULL),
  -- price cards: app/api/pricing/route.ts:10, app/api/config/public/route.ts:74
  ('pricing_config',  'SELECT', NULL),
  -- before/after gallery: components/landing/before-after.tsx:9
  ('before_after',    'SELECT', NULL);

-- Preflight: is_admin() reads user_profiles; without SECURITY DEFINER a policy on that table would recurse.
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'public.is_admin() does not exist: apply migration 22 first';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.is_admin()'::regprocedure) THEN
    RAISE EXCEPTION 'public.is_admin() is not SECURITY DEFINER';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'role authenticated cannot execute public.is_admin()';
  END IF;
  -- Without migration 34 the own-row policy kept below still lets any signed-in user set role = 'admin'.
  IF has_column_privilege('authenticated', 'public.user_profiles', 'role', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.user_profiles', 'role', 'INSERT') THEN
    RAISE EXCEPTION 'role authenticated can still write user_profiles.role: apply migration 34 first';
  END IF;
END $$;

-- Rollback source, saved before any change. RLS is enabled here and no policy is ever created, so step 2
-- (tables with RLS off) and step 3 (existing policies) never pick this table up: it ends service-role only.
CREATE TABLE IF NOT EXISTS public.policy_backup (
  taken_at   timestamptz DEFAULT now(),
  migration  text,
  schemaname text,
  tablename  text,
  policyname text,
  permissive text,
  roles      text[],
  cmd        text,
  qual       text,
  with_check text
);
ALTER TABLE public.policy_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.policy_backup FROM anon, authenticated;
INSERT INTO public.policy_backup (migration, schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check)
SELECT '35', schemaname, tablename, policyname, permissive, roles::text[], cmd, qual, with_check
FROM pg_policies
WHERE schemaname IN ('public', 'storage');

-- What role anon really reads from the WHITELIST tables: taken here and again after the sweep, compared in the
-- final ASSERT block. pg_policies only has the policy text; the function below reads the tables as anon.
--   * Carried between statements in a temp table created here, by the executing role, BEFORE any role switch.
--     The function reads into PL/pgSQL variables while it is anon, goes back with RESET ROLE and only then
--     inserts: anon needs no privilege on the temp table (it has none). A typed table (bigint, text[]) instead
--     of set_config('m35.anon_keys', ..., true): no array-to-text round trip, and a mistyped setting name would
--     read back as NULL instead of failing.
--   * SET LOCAL ROLE lasts at most until the end of the transaction. Nothing between SET LOCAL ROLE and
--     RESET ROLE raises on purpose (no ASSERT, no RAISE). If the read itself fails, the transaction is aborted
--     and its rollback restores the role: the session can never be left as anon. On the success path
--     RESET ROLE runs right after the read.
--   * The reads go through EXECUTE, so they are planned while the role is anon.
--   * request.jwt.* is what PostgREST sets for a visitor: policies written with auth.role() / auth.jwt() need it.
CREATE TEMP TABLE _m35_anon_read (phase text, tablename text, n bigint, keys text[]) ON COMMIT DROP;

CREATE OR REPLACE FUNCTION pg_temp._m35_read_as_anon(p_phase text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE
  tabs   text[];
  t      text;
  v_n    bigint;
  v_keys text[];
BEGIN
  -- Whitelist and catalog are read as the executing role, before the role switch.
  SELECT array_agg(w.tablename ORDER BY w.tablename) INTO tabs
  FROM _m35_anon_whitelist w
  WHERE w.cmd = 'SELECT' AND to_regclass(format('public.%I', w.tablename)) IS NOT NULL;

  FOREACH t IN ARRAY coalesce(tabs, ARRAY[]::text[]) LOOP
    v_keys := NULL;
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    PERFORM set_config('request.jwt.claim.role', 'anon', true);
    SET LOCAL ROLE anon;
    IF t = 'configuracoes' THEN
      EXECUTE 'SELECT count(*), coalesce(array_agg(chave::text ORDER BY chave::text), ARRAY[]::text[]) '
           || 'FROM public.configuracoes' INTO v_n, v_keys;
    ELSE
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO v_n;
    END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.role', '', true);

    INSERT INTO _m35_anon_read (phase, tablename, n, keys) VALUES (p_phase, t, v_n, v_keys);
    RAISE NOTICE 'anon can read (%): public.% -> % rows%', p_phase, t, v_n,
      CASE WHEN v_keys IS NULL THEN '' ELSE ', keys: ' || array_to_string(v_keys, ', ') END;
  END LOOP;
END
$fn$;

SELECT pg_temp._m35_read_as_anon('before');

-- 1. Views obey the caller's RLS.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v'
      AND NOT coalesce(c.reloptions::text, '') ~ 'security_invoker=true'
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', r.relname);
    RAISE NOTICE 'view altered: public.% now runs with security_invoker', r.relname;
  END LOOP;
END $$;

-- 2. RLS on every table.
DO $$
DECLARE
  r record;
  pol text;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND NOT rowsecurity
    ORDER BY tablename
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    IF EXISTS (SELECT 1 FROM pg_policies p
               WHERE p.schemaname = 'public' AND p.tablename = r.tablename) THEN
      RAISE NOTICE 'RLS enabled: public.%', r.tablename;
    ELSE
      -- Open through grants until now, so an admin screen may depend on it: admin-only is the closed equivalent.
      -- Without a policy the admin would read 0 rows with no error. Tables that already had RLS on are not touched here.
      pol := left('admin_all_' || r.tablename, 63);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, r.tablename);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated '
                     || 'USING (public.is_admin()) WITH CHECK (public.is_admin())', pol, r.tablename);
      RAISE NOTICE 'RLS enabled + admin policy created on public.% ("%")', r.tablename, pol;
    END IF;
  END LOOP;
END $$;

-- 3. Policy sweep. Loops over a snapshot because the loop itself drops and creates policies.
CREATE TEMP TABLE _m35_policies ON COMMIT DROP AS
  SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
  FROM pg_policies
  WHERE schemaname = 'public';

DO $$
DECLARE
  r record;
  client_roles CONSTANT name[] := ARRAY['public', 'anon', 'authenticated']::name[];
  anon_roles   CONSTANT name[] := ARRAY['public', 'anon']::name[];  -- a policy with no TO clause has roles {public}
  -- auth.uid() = id, either side, plain or as (select auth.uid()), after stripping spaces and parentheses
  own_row      CONSTANT text[] := ARRAY['auth.uid=id', 'id=auth.uid', 'SELECTauth.uidASuid=id', 'id=SELECTauth.uidASuid'];
  nq text;
  nw text;
  new_name text;
  clause text;
BEGIN
  FOR r IN SELECT * FROM _m35_policies ORDER BY tablename, policyname LOOP

    -- A restrictive policy can only narrow access, never grant it.
    IF r.permissive <> 'PERMISSIVE' THEN
      RAISE NOTICE 'policy skipped (restrictive): "%" on public.%', r.policyname, r.tablename;
      CONTINUE;
    END IF;

    -- service_role, postgres etc. bypass RLS: the policy grants nothing to a client.
    IF NOT (r.roles && client_roles) THEN
      RAISE NOTICE 'policy skipped (roles %, no client role): "%" on public.%', r.roles, r.policyname, r.tablename;
      CONTINUE;
    END IF;

    IF r.roles && anon_roles AND EXISTS (
         SELECT 1 FROM _m35_anon_whitelist w
         WHERE w.tablename = r.tablename AND w.cmd = r.cmd
           AND (w.qual_must_match IS NULL OR r.qual ~ w.qual_must_match)) THEN
      RAISE NOTICE 'policy kept (whitelist): "%" on public.% (%, roles %, using %)',
        r.policyname, r.tablename, r.cmd, r.roles, r.qual;
      CONTINUE;
    END IF;

    nq := regexp_replace(r.qual, '[[:space:]()]', '', 'g');
    nw := regexp_replace(r.with_check, '[[:space:]()]', '', 'g');

    -- Every expression the policy has must call is_admin(): USING (true) WITH CHECK (is_admin()) is not admin-only.
    IF (coalesce(r.qual, r.with_check) ~ '\mis_admin\(\)' AND coalesce(r.with_check, r.qual) ~ '\mis_admin\(\)')
       OR (r.tablename = 'user_profiles'
           AND coalesce(coalesce(nq, nw) = ANY (own_row) AND coalesce(nw, nq) = ANY (own_row), false)) THEN
      -- Already admin-only or the user's own profile row: expressions untouched, anonymous roles removed.
      IF r.roles && anon_roles THEN
        EXECUTE format('ALTER POLICY %I ON public.%I TO authenticated', r.policyname, r.tablename);
        RAISE NOTICE 'policy narrowed: "%" on public.% (%) roles % -> {authenticated}, using %, with check %',
          r.policyname, r.tablename, r.cmd, r.roles, r.qual, r.with_check;
      ELSE
        -- Printed in full so "is_admin() OR something" can be read and judged by a person.
        RAISE NOTICE 'policy kept: "%" on public.% (%, roles %, using %, with check %)',
          r.policyname, r.tablename, r.cmd, r.roles, r.qual, r.with_check;
      END IF;
      CONTINUE;
    END IF;

    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
    RAISE NOTICE 'policy dropped: "%" on public.% (%, roles %, using %, with check %)',
      r.policyname, r.tablename, r.cmd, r.roles, r.qual, r.with_check;

    -- One admin policy per table and command, however many open ones were dropped.
    new_name := left(format('admin_%s_%s', lower(r.cmd), r.tablename), 63);
    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'public' AND tablename = r.tablename AND policyname = new_name) THEN
      clause := CASE r.cmd
        WHEN 'SELECT' THEN 'USING (public.is_admin())'
        WHEN 'DELETE' THEN 'USING (public.is_admin())'
        WHEN 'INSERT' THEN 'WITH CHECK (public.is_admin())'
        ELSE 'USING (public.is_admin()) WITH CHECK (public.is_admin())'  -- UPDATE, ALL
      END;
      EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO authenticated %s',
                     new_name, r.tablename, r.cmd, clause);
      RAISE NOTICE 'policy created: "%" on public.% (%, roles {authenticated}, %)',
        new_name, r.tablename, r.cmd, clause;
    END IF;
  END LOOP;

  FOR r IN
    SELECT t.tablename FROM pg_tables t
    WHERE t.schemaname = 'public'
      AND NOT EXISTS (SELECT 1 FROM pg_policies p
                      WHERE p.schemaname = 'public' AND p.tablename = t.tablename)
    ORDER BY t.tablename
  LOOP
    RAISE NOTICE 'no policy: public.% is reachable only with the service-role key', r.tablename;
  END LOOP;
END $$;

-- 4. Same reads as anon, on the final state: nothing below this line changes a policy, a grant or a table.
SELECT pg_temp._m35_read_as_anon('after');

DO $$
DECLARE
  offenders text;
  lost text;
  gained text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity),
         'tabela sem RLS';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                     WHERE n.nspname='public' AND c.relkind='v'
                       AND NOT coalesce(c.reloptions::text,'') ~ 'security_invoker=true'),
         'view sem security_invoker';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                       AND cmd <> 'SELECT' AND 'anon' = ANY(roles)),
         'anon ainda escreve';

  -- Stronger than the line above: also catches roles {public}, and any anonymous SELECT off the whitelist.
  SELECT string_agg(format('"%s" em %s', p.policyname, p.tablename), ', ') INTO offenders
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
    AND p.roles && ARRAY['public', 'anon']::name[]
    AND NOT EXISTS (SELECT 1 FROM _m35_anon_whitelist w
                    WHERE w.tablename = p.tablename AND w.cmd = p.cmd
                      AND (w.qual_must_match IS NULL OR p.qual ~ w.qual_must_match));
  ASSERT offenders IS NULL, 'policy anonima fora da lista branca: ' || offenders;

  -- The sweep must not take the landing page down: a whitelisted table that exists keeps its anonymous SELECT.
  SELECT string_agg(w.tablename, ', ') INTO offenders
  FROM _m35_anon_whitelist w
  WHERE to_regclass(format('public.%I', w.tablename)) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = w.tablename AND p.cmd = w.cmd
                      AND p.permissive = 'PERMISSIVE'
                      AND p.roles && ARRAY['public', 'anon']::name[]
                      AND (w.qual_must_match IS NULL OR p.qual ~ w.qual_must_match));
  ASSERT offenders IS NULL, 'lista branca sem SELECT anonimo (a landing ficaria sem dados): ' || offenders;

  -- Migration 34 relies on the user reading their own profile row.
  ASSERT EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'user_profiles'
                   AND cmd IN ('SELECT', 'ALL') AND qual ~ 'auth\.uid\(\)'),
         'user_profiles ficou sem a policy da propria linha (auth.uid() = id)';

  -- The rollback source stays service-role only (its RLS is covered by 'tabela sem RLS' above).
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'policy_backup'),
         'policy_backup tem policy: deve ficar acessivel so com a service-role key';

  -- What anon really reads must be exactly what it read before the sweep.
  ASSERT (SELECT count(*) > 0
             AND count(*) FILTER (WHERE phase = 'before') = count(*) FILTER (WHERE phase = 'after')
          FROM _m35_anon_read),
         'leitura como anon nao foi registrada antes e depois da varredura';

  SELECT string_agg(k, ', ' ORDER BY k) INTO lost
  FROM (SELECT unnest(keys) FROM _m35_anon_read WHERE phase = 'before' AND tablename = 'configuracoes'
        EXCEPT
        SELECT unnest(keys) FROM _m35_anon_read WHERE phase = 'after'  AND tablename = 'configuracoes') AS d(k);
  SELECT string_agg(k, ', ' ORDER BY k) INTO gained
  FROM (SELECT unnest(keys) FROM _m35_anon_read WHERE phase = 'after'  AND tablename = 'configuracoes'
        EXCEPT
        SELECT unnest(keys) FROM _m35_anon_read WHERE phase = 'before' AND tablename = 'configuracoes') AS d(k);
  ASSERT lost IS NULL AND gained IS NULL,
         format('a varredura mudou o que anon le em configuracoes. Chaves perdidas: %s. Chaves ganhas: %s. '
                || 'O site publico (pixels de tracking, textos da landing) le essas chaves: antes de aplicar, '
                || 'inclua as perdidas na lista de chaves da policy anonima de configuracoes (modelo: migration 32).',
                coalesce(lost, 'nenhuma'), coalesce(gained, 'nenhuma'));

  SELECT string_agg(format('%s (antes %s, depois %s)', b.tablename, b.n, coalesce(a.n::text, 'nao lido')),
                    ', ' ORDER BY b.tablename) INTO offenders
  FROM _m35_anon_read b
  LEFT JOIN _m35_anon_read a ON a.phase = 'after' AND a.tablename = b.tablename
  WHERE b.phase = 'before' AND a.n IS DISTINCT FROM b.n;
  ASSERT offenders IS NULL,
         'a varredura mudou quantas linhas anon le (a landing mudaria): ' || offenders;

  -- Final state: no secret readable with the anon key, however the surviving policy is written.
  SELECT string_agg(k, ', ' ORDER BY k) INTO offenders
  FROM (SELECT unnest(keys) FROM _m35_anon_read WHERE phase = 'after' AND tablename = 'configuracoes') AS d(k)
  WHERE k ~* 'access_token|secret|api_key|private|password|service_role';
  ASSERT offenders IS NULL,
         'anon le chaves de configuracoes que parecem segredo (restrinja a policy anonima antes de aplicar): ' || offenders;
END $$;

COMMIT;
