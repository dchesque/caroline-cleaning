'use server'

import { requireAdmin, createAdminClient } from '@/lib/supabase/server'
import { generateRecurringAppointments } from '@/lib/services/recurrences'
import { logger } from '@/lib/logger'

/** Generates the upcoming visits now, for the admin screens (the nightly cron route cannot be called from a browser). */
export async function runRecurrencesNow(): Promise<{ created: number } | { error: string }> {
  try {
    const admin = await requireAdmin()
    if (!admin) return { error: 'Não autorizado' }

    const result = await generateRecurringAppointments(createAdminClient())
    if (result.error) return { error: 'Não foi possível gerar os agendamentos agora' }
    return { created: result.created }
  } catch (error) {
    logger.error('[recurrences] run now failed', { name: error instanceof Error ? error.name : 'unknown' })
    return { error: 'Não foi possível gerar os agendamentos agora' }
  }
}
