'use server'

// shortcut: the contract UUID is the signing capability; add an expiring token if links start being forwarded
import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PNG_PREFIX = 'data:image/png;base64,'
const MAX_SIGNATURE_LENGTH = 300_000
const SIGNABLE = ['pendente', 'enviado']

export type SignContractResult =
  | { ok: true }
  | { ok: false; error: 'invalid' | 'unavailable' | 'already_signed' }

export async function signContract(id: string, signature: string): Promise<SignContractResult> {
  if (
    typeof id !== 'string' || !UUID_RE.test(id) ||
    typeof signature !== 'string' ||
    !signature.startsWith(PNG_PREFIX) ||
    signature.length === PNG_PREFIX.length ||
    signature.length > MAX_SIGNATURE_LENGTH
  ) {
    return { ok: false, error: 'invalid' }
  }

  const supabase = createAdminClient()

  // Conditional update: a second submit matches zero rows, so the first signature is never overwritten.
  const { data, error } = await supabase
    .from('contratos')
    .update({
      assinatura_cliente: signature,
      data_assinatura: new Date().toISOString(),
      status: 'assinado',
    })
    .eq('id', id)
    .in('status', SIGNABLE)
    .select('id')

  if (error) {
    logger.error('[CONTRACT] sign failed', { contractId: id, code: error.code })
    return { ok: false, error: 'unavailable' }
  }
  if (data && data.length > 0) return { ok: true }

  const { data: current } = await supabase.from('contratos').select('status').eq('id', id).maybeSingle()
  return { ok: false, error: current?.status === 'assinado' ? 'already_signed' : 'unavailable' }
}
