-- NOT APPLIED. Written without access to the live database; discovers storage policies at apply time. Read the NOTICE output when applying.
--
-- What it does, in one transaction (any failed check rolls everything back):
--   0. preflight (is_admin() usable, migration 34 in effect); saves every policy of schemas public and storage in
--      public.policy_backup (created if missing; RLS on, no policy: service-role only);
--   1. drops every INSERT/UPDATE/DELETE/ALL policy on storage.objects that does not call is_admin(),
--      whatever its name and bucket (restrictive ones are skipped, so the final ASSERT aborts and shows them);
--   2. creates, for company-assets, before-after and public-assets, one admin-only policy per INSERT, UPDATE and DELETE
--      (role authenticated, bucket_id = '<bucket>' AND public.is_admin());
--   3. for each of the three buckets, drops and recreates "Admin read <bucket>" (SELECT, role authenticated,
--      bucket_id = '<bucket>' AND public.is_admin()): upsert, UPDATE and DELETE need row visibility through a
--      SELECT policy (a dropped ALL policy also granted reads). No anonymous SELECT policy is created: it would
--      let anyone list the file names. SELECT policies that already exist are left untouched, so a public read
--      the live database relies on stays.
--   The buckets are public=true (migrations 03, 29 and schema.sql): the public URL serves reads without a SELECT policy.
--
-- HOW TO APPLY
--   APPLY WITH psql, NEVER WITH THE DASHBOARD SQL EDITOR: the SQL Editor shows no NOTICE, and the NOTICEs are the
--   only place that says what was dropped and created.  psql -v ON_ERROR_STOP=1 -f <this file>
--   1. Dry run with psql: replace the final "COMMIT;" with "ROLLBACK;" and run the file. Nothing is saved.
--   2. Read every NOTICE, above all "storage policy dropped".
--   3. Put "COMMIT;" back and run it for real.
--   Rollback source: select * from public.policy_backup where migration = '36' order by taken_at, tablename, policyname;
--   (one snapshot per committed run; the earliest taken_at is the state before this migration.)
--
-- PREREQUISITES
--   none. public-assets is covered (the avatar upload in app/(admin)/admin/conta/page.tsx:119 is admin-only).
--   contratos and fotos-servico lose their authenticated write policies on purpose: no code writes to them.
BEGIN;
SET LOCAL lock_timeout = '5s';          -- fail fast instead of queueing the site behind a long query
SET LOCAL plpgsql.check_asserts = on;   -- the ASSERTs are the safety net: a session setting must not skip them

-- Preflight: same as migration 35.
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'public.is_admin() does not exist: apply migration 22 first';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'role authenticated cannot execute public.is_admin()';
  END IF;
  -- Without migration 34 any signed-in user can set role = 'admin' and pass every is_admin() policy below.
  IF has_column_privilege('authenticated', 'public.user_profiles', 'role', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.user_profiles', 'role', 'INSERT') THEN
    RAISE EXCEPTION 'role authenticated can still write user_profiles.role: apply migration 34 first';
  END IF;
END $$;

-- Rollback source, saved before any change (same table as migration 35). RLS on and no policy: service-role only.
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
SELECT '36', schemaname, tablename, policyname, permissive, roles::text[], cmd, qual, with_check
FROM pg_policies
WHERE schemaname IN ('public', 'storage');

DO $$
DECLARE
  r record;
  b text;
  buckets CONSTANT text[] := ARRAY['company-assets', 'before-after', 'public-assets'];
BEGIN
  -- 1. Drop every non-admin write policy on storage.objects. FOR over a query is a snapshot of the cursor.
  FOR r IN
    SELECT policyname, cmd, permissive, roles, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd <> 'SELECT'
      AND coalesce(qual, '') || coalesce(with_check, '') !~ 'is_admin'
    ORDER BY policyname
  LOOP
    IF r.permissive <> 'PERMISSIVE' THEN
      RAISE NOTICE 'storage policy skipped (restrictive): "%"; the final ASSERT will fail until it is handled', r.policyname;
      CONTINUE;
    END IF;

    EXECUTE format('DROP POLICY %I ON storage.objects', r.policyname);
    RAISE NOTICE 'storage policy dropped: "%" (%, roles %, using %, with check %)',
      r.policyname, r.cmd, r.roles, r.qual, r.with_check;
  END LOOP;

  -- 2. Admin-only writes on the three buckets.
  FOREACH b IN ARRAY buckets LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', 'admin insert ' || b);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = %L AND public.is_admin())',
                   'admin insert ' || b, b);
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', 'admin update ' || b);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = %L AND public.is_admin()) WITH CHECK (bucket_id = %L AND public.is_admin())',
                   'admin update ' || b, b, b);
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', 'admin delete ' || b);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated USING (bucket_id = %L AND public.is_admin())',
                   'admin delete ' || b, b);
    RAISE NOTICE 'storage policies created for bucket %: admin insert / update / delete', b;
  END LOOP;

  -- 3. Upsert, UPDATE and DELETE need row visibility through a SELECT policy (public URLs do not).
  --    Always recreated, admin-only: an existing policy is not trusted to cover role authenticated, and an
  --    anonymous one would let anyone list the file names. Existing SELECT policies are left as they are.
  FOREACH b IN ARRAY buckets LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', 'Admin read ' || b);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated USING (bucket_id = %L AND public.is_admin())',
                   'Admin read ' || b, b);
    RAISE NOTICE 'storage policy created: "Admin read %" (select, roles {authenticated})', b;
  END LOOP;
END $$;

DO $$
DECLARE
  b text;
  op text;
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND cmd <> 'SELECT' AND coalesce(qual,'')||coalesce(with_check,'') !~ 'is_admin'),
         'policy de escrita no storage sem is_admin';

  FOREACH b IN ARRAY ARRAY['company-assets', 'before-after', 'public-assets'] LOOP
    FOREACH op IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
      ASSERT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'storage' AND tablename = 'objects'
                       AND policyname = 'admin ' || op || ' ' || b),
             'policy ausente: admin ' || op || ' ' || b;
    END LOOP;
    ASSERT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('SELECT', 'ALL')
                     AND coalesce(qual, '') LIKE '%' || b || '%'),
           'bucket sem policy de leitura: ' || b;
    ASSERT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'storage' AND tablename = 'objects'
                     AND policyname = 'Admin read ' || b AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'
                     AND roles = ARRAY['authenticated']::name[]
                     AND qual ~ 'is_admin' AND qual LIKE '%' || b || '%'),
           'policy ausente ou diferente do esperado: Admin read ' || b;
  END LOOP;

  -- The rollback source stays service-role only.
  ASSERT (SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = 'policy_backup'),
         'policy_backup sem RLS';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'policy_backup'),
         'policy_backup tem policy: deve ficar acessivel so com a service-role key';
END $$;

COMMIT;
