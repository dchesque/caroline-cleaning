import type { SupabaseClient } from '@supabase/supabase-js'
import { todayNY } from '@/lib/utils'

/**
 * Archives a customer instead of deleting the row (a DELETE cascades to visits, contracts, recurrences and feedback).
 * Their recurrences are turned off first, or the nightly job would keep booking them; then `deleted_at` is set.
 * Visits already in the Agenda are not touched.
 *
 * 'recurrences_failed': nothing was changed. 'archive_failed': the recurrences are off, the customer is not archived.
 */
export async function archiveClient(
  supabase: SupabaseClient,
  clientId: string,
): Promise<'ok' | 'recurrences_failed' | 'archive_failed'> {
  const { error: recurrenceError } = await supabase
    .from('recorrencias')
    .update({ ativo: false })
    .eq('cliente_id', clientId)
    .eq('ativo', true)
  if (recurrenceError) {
    console.error('Error turning off recurrences before archiving:', recurrenceError.code)
    return 'recurrences_failed'
  }

  // .select('id'): an UPDATE that matches no row (RLS, row gone) returns no error.
  const { data, error } = await supabase
    .from('clientes')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', clientId)
    .select('id')
  if (error || !data?.length) {
    console.error('Error archiving client:', error?.code ?? 'no row updated')
    return 'archive_failed'
  }
  return 'ok'
}

/** What `setClientStatus` did. `stopped` comes only with 'pausado' and 'cancelado'; `futureVisits` null = could not be counted. */
export type ClientStatusResult =
  | { result: 'recurrences_failed' }
  | { result: 'status_failed'; recurrences: number }
  | { result: 'ok'; stopped?: { recurrences: number; futureVisits: number | null } }

/**
 * Sets `clientes.status`. 'pausado' and 'cancelado' also turn the customer's recurrences off (first, like
 * `archiveClient`), or the nightly job would keep booking a customer who stopped; and count the visits still in
 * the Agenda from today on, so the screen can tell the admin to cancel them. Visits are never touched here.
 * Going back to 'ativo' does not turn a recurrence back on.
 *
 * 'recurrences_failed': nothing was changed. 'status_failed': `recurrences` of them are off, the status is not changed.
 */
export async function setClientStatus(
  supabase: SupabaseClient,
  clientId: string,
  status: string,
  today: string = todayNY(),
): Promise<ClientStatusResult> {
  const stops = status === 'pausado' || status === 'cancelado'
  let recurrences = 0
  if (stops) {
    const { data, error } = await supabase
      .from('recorrencias')
      .update({ ativo: false })
      .eq('cliente_id', clientId)
      .eq('ativo', true)
      .select('id')
    if (error) {
      console.error('Error turning off recurrences before the status change:', error.code)
      return { result: 'recurrences_failed' }
    }
    recurrences = data?.length ?? 0
  }

  // .select('id'): an UPDATE that matches no row (RLS, row gone) returns no error.
  const { data, error } = await supabase.from('clientes').update({ status }).eq('id', clientId).select('id')
  if (error || !data?.length) {
    console.error('Error updating client status:', error?.code ?? 'no row updated')
    return { result: 'status_failed', recurrences }
  }
  if (!stops) return { result: 'ok' }

  const { count, error: countError } = await supabase
    .from('agendamentos')
    .select('id', { count: 'exact', head: true })
    .eq('cliente_id', clientId)
    .gte('data', today)
    .not('status', 'in', '(cancelado,reagendado,concluido,no_show)')
  if (countError) console.error('Error counting future visits after the status change:', countError.code)
  return { result: 'ok', stopped: { recurrences, futureVisits: countError ? null : count ?? 0 } }
}
