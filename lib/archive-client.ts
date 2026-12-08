import type { SupabaseClient } from '@supabase/supabase-js'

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
