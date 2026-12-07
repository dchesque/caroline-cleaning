import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeToUnifiedLead } from '@/lib/utils/leads-normalizer'
import { normalizePhone } from '@/lib/formatters'
import type { UnifiedLead, ContactLead } from '@/types/leads'
import type { Cliente } from '@/types'

export { LeadsTable } from './leads-table'
export { LeadsMobileList } from './leads-mobile-list'
export { LeadDetailModal } from './lead-detail-modal'
export { ConvertToClientModal } from './convert-to-client-modal'

/** Chat leads live in `clientes`; these are the statuses the leads hub shows. */
export const CHAT_LEAD_STATUSES = ['lead', 'lead_incomplete', 'contatado', 'retorno_futuro', 'descartado']
// "New" = what the stats card counts as new (use-lead-stats): not yet handled.
const NEW_CHAT_STATUSES = ['lead', 'lead_incomplete']
const NEW_FORM_STATUSES = ['novo', 'novo_incompleto']

/** `tel:` / `sms:` href with +1 when the phone normalises; raw value otherwise. */
export function phoneHref(scheme: 'tel' | 'sms', phone: string): string {
  const n = normalizePhone(phone)
  return n ? `${scheme}:+1${n}` : `${scheme}:${phone}`
}

export async function fetchLeads(
  supabase: SupabaseClient<any>,
  opts: { limit?: number; onlyNew?: boolean } = {}
): Promise<UnifiedLead[]> {
  const { limit, onlyNew } = opts

  let chatQuery = supabase
    .from('clientes')
    .select('*')
    .in('status', onlyNew ? NEW_CHAT_STATUSES : CHAT_LEAD_STATUSES)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
  let formQuery = supabase
    .from('contact_leads')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
  if (onlyNew) formQuery = formQuery.in('status', NEW_FORM_STATUSES)
  if (limit) {
    chatQuery = chatQuery.limit(limit)
    formQuery = formQuery.limit(limit)
  }

  const [chatResult, formResult] = await Promise.all([chatQuery, formQuery])
  if (chatResult.error) throw chatResult.error
  if (formResult.error) throw formResult.error

  const all = [
    ...((chatResult.data as Cliente[]) || []).map(r => normalizeToUnifiedLead('chat', r)),
    ...((formResult.data as ContactLead[]) || []).map(r => normalizeToUnifiedLead('form', r)),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

  return limit ? all.slice(0, limit) : all
}
