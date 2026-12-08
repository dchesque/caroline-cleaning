'use server'

import { revalidatePath, revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/supabase/server'

export async function revalidateLandingPage() {
    // A staff account must not be able to rebuild the whole site in a loop.
    if (!(await requireAdmin())) return
    revalidateTag('public-config')
    revalidatePath('/', 'layout')
}
