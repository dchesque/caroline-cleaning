import { createClient } from '@supabase/supabase-js'
import { supabaseUrl, supabasePublishableKey } from './keys'

export function createStaticClient() {
    return createClient(
        supabaseUrl(),
        supabasePublishableKey()
    )
}
