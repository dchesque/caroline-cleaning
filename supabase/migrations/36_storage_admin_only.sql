-- NOT APPLIED. Written without access to the live database; discovers storage policies at apply time. Read the NOTICE output when applying.
--
-- What it does, in one transaction (any failed check rolls everything back):
--   1. drops every INSERT/UPDATE/DELETE/ALL policy on storage.objects that does not call is_admin(),
--      whatever its name and bucket (restrictive ones are skipped, so the final ASSERT aborts and shows them);
--   2. creates, for company-assets and before-after, one admin-only policy per INSERT, UPDATE and DELETE
--      (role authenticated, bucket_id = '<bucket>' AND public.is_admin());
--   3. if a dropped ALL policy mentioned one of the two buckets and no SELECT policy for it is left,
--      recreates the public read for that bucket (an ALL policy also granted reads).
--   Both buckets are public=true (migrations 03 and 29): the public URL serves reads without a SELECT policy.
--
-- PREREQUISITES
--   app/(admin)/admin/conta/page.tsx:119   uploads the avatar to bucket public-assets with the browser client
--                                          (admin panel, any logged-in user). schema.sql created the INSERT policy
--                                          "Authenticated users can upload public assets" for that bucket; this
--                                          migration drops it (the final ASSERT requires every non-SELECT policy on
--                                          storage.objects to be admin-only) and adds none for public-assets, so after
--                                          applying the avatar upload fails for everyone. Move the upload to a route
--                                          on the service-role client (or write a policy for it) before or after applying.
--   buckets contratos and fotos-servico    no write in app/components/lib/hooks. Their authenticated INSERT/UPDATE/DELETE
--                                          policies from schema.sql are dropped here; nothing in the repo needs them
--                                          (server code uses the service-role key, which bypasses RLS).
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
  buckets CONSTANT text[] := ARRAY['company-assets', 'before-after'];
  read_lost text[] := ARRAY[]::text[];   -- buckets whose ALL policy (which also granted reads) was dropped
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

    IF r.cmd = 'ALL' THEN
      FOREACH b IN ARRAY buckets LOOP
        IF coalesce(r.qual, '') || coalesce(r.with_check, '') LIKE '%' || b || '%' THEN
          read_lost := read_lost || b;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- 2. Admin-only writes on the two buckets.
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

  -- 3. A dropped ALL policy also granted reads: keep the public read if nothing else covers the bucket.
  FOREACH b IN ARRAY read_lost LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies
                   WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd = 'SELECT'
                     AND coalesce(qual, '') LIKE '%' || b || '%') THEN
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = %L)',
                     'Public read ' || b, b);
      RAISE NOTICE 'storage policy created: "Public read %" (an ALL policy for this bucket was dropped)', b;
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

  FOREACH b IN ARRAY ARRAY['company-assets', 'before-after'] LOOP
    FOREACH op IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
      ASSERT EXISTS (SELECT 1 FROM pg_policies
                     WHERE schemaname = 'storage' AND tablename = 'objects'
                       AND policyname = 'admin ' || op || ' ' || b),
             'policy ausente: admin ' || op || ' ' || b;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
