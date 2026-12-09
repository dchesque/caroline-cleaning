// Supabase API keys: the new names (sb_publishable_… / sb_secret_…) first. The legacy
// anon / service_role names still work, so a host that was not updated keeps running.
// `||`, not `??`: a Docker build arg that was not passed arrives as an empty string.

export const supabaseUrl = (): string => process.env.NEXT_PUBLIC_SUPABASE_URL!

export const supabasePublishableKey = (): string =>
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!

/** Server only: bypasses RLS. */
export const supabaseSecretKey = (): string =>
    (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!
