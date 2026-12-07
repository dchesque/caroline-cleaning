-- NOT APPLIED. Written without access to the live database; discovers storage policies at apply time. Read the NOTICE output when applying.
--
-- What it does, in one transaction (any failed check rolls everything back):
--   1. drops every INSERT/UPDATE/DELETE/ALL policy on storage.objects that does not call is_admin(),
--      whatever its name and bucket (restrictive ones are skipped, so the final ASSERT aborts and shows them);
--   2. creates, for company-assets, before-after and public-assets, one admin-only policy per INSERT, UPDATE and DELETE
--      (role authenticated, bucket_id = '<bucket>' AND public.is_admin());
--   3. for each of the three buckets with no SELECT (or ALL) policy mentioning it, creates "Public read <bucket>":
--      upsert, UPDATE and DELETE need row visibility through a SELECT policy (a dropped ALL policy also granted reads).
--   The buckets are public=true (migrations 03, 29 and schema.sql): the public URL serves reads without a SELECT policy.
--
-- PREREQUISITES
--   none. public-assets is covered (the avatar upload in app/(admin)/admin/conta/page.tsx:119 is admin-only).
--   contratos and fotos-servico lose their authenticated write policies on purpose: no code writes to them.
BEGIN;

-- Preflight: same as migration 35.
DO $$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'public.is_admin() does not exist: apply migration 22 first';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'role authenticated cannot execute public.is_admin()';
  END IF;
END $$;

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
      r.policyname, r.cmd, r.roles, left(r.qual, 120), left(r.with_check, 120);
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

  -- 3. Upsert, UPDATE and DELETE need row visibility through a SELECT policy (public URLs do not):
  --    guarantee one per bucket, whether or not an ALL policy was dropped.
  FOREACH b IN ARRAY buckets LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('SELECT', 'ALL')
                     AND coalesce(qual, '') LIKE '%' || b || '%') THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', 'Public read ' || b);
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = %L)',
                     'Public read ' || b, b);
      RAISE NOTICE 'storage policy created: "Public read %" (no SELECT policy mentioned this bucket)', b;
    END IF;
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
  END LOOP;
END $$;

COMMIT;
