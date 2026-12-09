import { createBrowserClient } from '@supabase/ssr'
import { supabaseUrl, supabasePublishableKey } from './keys'

export function createClient() {
    return createBrowserClient(
        supabaseUrl(),
        supabasePublishableKey()
    )
}
