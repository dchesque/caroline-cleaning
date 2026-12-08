'use server'

import { revalidatePath, revalidateTag } from 'next/cache'

export async function revalidateLandingPage() {
    revalidateTag('public-config')
    revalidatePath('/', 'layout')
}
