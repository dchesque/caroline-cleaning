'use server'

// shortcut: the contract UUID is the signing capability; add an expiring token if links start being forwarded
import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { headers } from 'next/headers'
import { getClientIp } from '@/lib/rate-limit'
import { startContractPlan } from '@/lib/services/recurrences'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_SIGNATURE_LENGTH = 300_000
const SIGNABLE = ['pendente', 'enviado']

export type SignContractResult =
  | { ok: true }
  | { ok: false; error: 'invalid' | 'unavailable' | 'already_signed' }

export async function signContract(id: string, signature: string): Promise<SignContractResult> {
  if (
    typeof id !== 'string' || !UUID_RE.test(id) ||
    typeof signature !== 'string' ||
    signature.length > MAX_SIGNATURE_LENGTH ||
    !PNG_DATA_URL_RE.test(signature)
  ) {
    return { ok: false, error: 'invalid' }
  }

  const supabase = createAdminClient()
  // Where the signature came from; null when no trusted proxy header says (see getClientIp). The column is VARCHAR(45).
  const ip = getClientIp({ headers: await headers() } as Request)

  // Conditional update: a second submit matches zero rows, so the first signature is never overwritten.
  const { data, error } = await supabase
    .from('contratos')
    .update({
      assinatura_cliente: signature,
      data_assinatura: new Date().toISOString(),
      status: 'assinado',
      ip_assinatura: ip === 'unknown' ? null : ip.slice(0, 45),
    })
    .eq('id', id)
    .in('status', SIGNABLE)
    .select('id')

  if (error) {
    logger.error('[CONTRACT] sign failed', { contractId: id, code: error.code })
    return { ok: false, error: 'unavailable' }
  }
  if (data && data.length > 0) {
    // Signed = in force: only now the customer becomes active and the contract's plan and visits start. Never throws.
    await startContractPlan(supabase, id)
    return { ok: true }
  }

  const { data: current } = await supabase.from('contratos').select('status').eq('id', id).maybeSingle()
  return { ok: false, error: current?.status === 'assinado' ? 'already_signed' : 'unavailable' }
}
