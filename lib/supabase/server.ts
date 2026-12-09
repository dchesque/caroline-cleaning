import { createServerClient } from '@supabase/ssr'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { supabaseUrl, supabasePublishableKey, supabaseSecretKey } from './keys'

export async function createClient() {
    const cookieStore = await cookies()

    return createServerClient(
        supabaseUrl(),
        supabasePublishableKey(),
        {
            cookies: {
                getAll() {
                    return cookieStore.getAll()
                },
                setAll(cookiesToSet) {
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, options)
                        )
                    } catch {
                        // The `setAll` method was called from a Server Component.
                        // This can be ignored if you have middleware refreshing
                        // user sessions.
                    }
                },
            },
        }
    )
}

/**
 * Sessão de admin ou null (sem sessão, erro ao ler o perfil ou papel != 'admin').
 * Quem chama responde 401 em null.
 */
export async function requireAdmin() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return null

    const { data: profile, error } = await supabase
        .from('user_profiles')
        .select('role')
        .eq('id', user.id)
        .single()

    if (error || profile?.role !== 'admin') return null
    return { user, supabase }
}

/**
 * Cliente admin com service role key - BYPASS de RLS
 * Use apenas em operações server-side seguras (ex: CarolAgent)
 */
export function createAdminClient() {
    return createSupabaseClient(
        supabaseUrl(),
        supabaseSecretKey(),
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false
            }
        }
    )
}
