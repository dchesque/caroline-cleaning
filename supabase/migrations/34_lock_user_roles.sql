-- NOT APPLIED. Written from repo SQL, not from the live database: compare handle_new_user with the live body before applying.
-- Locks the admin role: signup trigger no longer reads role from user metadata,
-- and authenticated users can no longer set role via UPDATE or INSERT.
BEGIN;

-- Body from migrations/24_security_fase2d_functions_view_defaults.sql, role expression replaced by 'staff'.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    'staff'
  );
  RETURN NEW;
END;
$$;

ALTER TABLE public.user_profiles ALTER COLUMN role SET DEFAULT 'staff';

REVOKE UPDATE ON public.user_profiles FROM anon, authenticated;
GRANT UPDATE (full_name, phone, avatar_url, language, theme, email_notifications,
              push_notifications, sms_notifications, notification_types, last_login_at)
  ON public.user_profiles TO authenticated;

-- Policy "Users can insert own profile" (06) let a user insert their own row with any role.
-- Keep only id/full_name insertable (app/api/profile/route.ts:24 fallback); role takes the 'staff' default.
REVOKE INSERT ON public.user_profiles FROM anon, authenticated;
GRANT INSERT (id, full_name) ON public.user_profiles TO authenticated;

DO $$ BEGIN
  ASSERT NOT has_column_privilege('authenticated','public.user_profiles','role','UPDATE'),
         'authenticated ainda altera role';
  ASSERT has_column_privilege('authenticated','public.user_profiles','full_name','UPDATE'),
         'perfil deixou de ser editavel';
  ASSERT has_column_privilege('authenticated','public.user_profiles','last_login_at','UPDATE'),
         'last_login_at deixou de ser editavel';
  ASSERT (SELECT bool_and(has_column_privilege('authenticated','public.user_profiles',c,'UPDATE'))
          FROM unnest(ARRAY['full_name','phone','avatar_url','language','theme','email_notifications',
                            'push_notifications','sms_notifications','notification_types','last_login_at']) AS c),
         'authenticated perdeu UPDATE em alguma coluna editavel do perfil';
  ASSERT (SELECT bool_and(has_column_privilege('authenticated','public.user_profiles',c,'INSERT'))
          FROM unnest(ARRAY['id','full_name']) AS c),
         'authenticated perdeu INSERT em id/full_name (fallback de GET /api/profile)';
  ASSERT NOT has_column_privilege('authenticated','public.user_profiles','role','INSERT'),
         'authenticated ainda insere role';
  ASSERT NOT has_column_privilege('anon','public.user_profiles','role','INSERT'),
         'anon ainda insere role';
  ASSERT (SELECT count(*) FROM public.user_profiles WHERE role = 'admin') >= 1,
         'nenhum admin restou';
  ASSERT pg_get_functiondef('public.handle_new_user()'::regprocedure) !~ 'raw_user_meta_data->>''role''',
         'gatilho ainda le role do cadastro';
END $$;

COMMIT;
