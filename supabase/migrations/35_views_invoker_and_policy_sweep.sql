-- NOT APPLIED. Written without access to the live database; discovers views, tables and policies at apply time. Read the NOTICE output when applying.
--
-- What it does, in one transaction (any failed check rolls everything back):
--   1. every view in public gets security_invoker = true (the caller's RLS applies);
--   2. every table in public gets RLS enabled; a table that had RLS off and no policy at all
--      also gets an admin-only policy (admin_all_<table>), so admin screens keep working;
--   3. every policy in public that is not admin-only is dropped and recreated as
--      public.is_admin(), role authenticated. Survivors: the anonymous SELECTs in the
--      WHITELIST below and the user's own row on user_profiles (auth.uid() = id).
--
-- HOW TO APPLY
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Read every NOTICE, above all "RLS enabled" and "no policy: ... reachable only with the service-role key"
--      (a table with no policy returns 0 rows to the admin panel, with no error).
--   3. Put "COMMIT;" back and run it for real.
--
-- PREREQUISITES (code that must be on the service-role client before applying)
--   app/api/contact/route.ts:24,32                      INSERT contact_leads with the anon server client
--                                                       -- covered by plan 01 task 7
--   app/api/webhook/n8n/route.ts:65,110,130,184,222     writes mensagens_chat, chat_sessions, clientes, agendamentos
--                                                       -- covered by plan 01 task 7
--   app/api/notifications/send/route.ts:26,58,87,106    writes notificacoes (the bearer path has no logged-in user)
--                                                       -- covered by plan 01 task 7
--   app/(public)/contrato/[id]/assinar/page.tsx:30,60   reads and updates contratos from the browser
--                                                       -- covered by plan 04 task 6 (server action signContract)
--   NOT covered by plan 01 task 7 or plan 04 task 6:
--   app/api/slots/route.ts:15,35        rpc get_available_slots with the anon server client. The function is
--                                       SECURITY INVOKER, so for a visitor it reads agendamentos and configuracoes
--                                       under RLS, sees no appointment and reports every slot as free.
--                                       No caller in the repo; roadmap D12 deletes the route in plan 05.
--   app/api/chat/status/route.ts:23,27  reads mensagens_chat with the anon server client: a visitor always gets
--                                       "no new message". No caller in the repo; roadmap D12 deletes it in plan 05.
--   public.sistema_heartbeat            migration 23 kept an anon UPDATE policy ("Allow ANON heartbeat update").
--                                       It becomes admin-only here. Nothing in the repo pings that table: whatever
--                                       does (n8n, an uptime cron) with the anon key will update 0 rows, no error.
--   anything outside the repo using the anon key (n8n flows, scripts): after this it reads only the WHITELIST
--   and writes nothing. servicos_tipos, addons and precos_base lose their anonymous read (no public code uses it).
BEGIN;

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
END $$;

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
        r.policyname, r.tablename, r.cmd, r.roles, left(r.qual, 120);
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
        RAISE NOTICE 'policy narrowed: "%" on public.% roles % -> {authenticated}', r.policyname, r.tablename, r.roles;
      END IF;
      CONTINUE;
    END IF;

    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
    RAISE NOTICE 'policy dropped: "%" on public.% (%, roles %, using %, with check %)',
      r.policyname, r.tablename, r.cmd, r.roles, left(r.qual, 120), left(r.with_check, 120);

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

DO $$
DECLARE
  offenders text;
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
END $$;

COMMIT;
