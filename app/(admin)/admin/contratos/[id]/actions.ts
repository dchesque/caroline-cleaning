'use server'

import { requireAdmin } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { sendSMS } from '@/lib/twilio'
import { logger } from '@/lib/logger'

export async function requestContractSignature(contractId: string): Promise<{ success: true } | { success: false; error: string }> {
    const admin = await requireAdmin()
    if (!admin) return { success: false, error: 'Não autorizado' }
    const { supabase } = admin

    const { data: contract, error: fetchError } = await supabase
        .from('contratos')
        .select('id, status, clientes(nome, telefone)')
        .eq('id', contractId)
        .single()

    const cliente = Array.isArray(contract?.clientes) ? contract.clientes[0] : contract?.clientes
    if (fetchError || !contract || !cliente) {
        return { success: false, error: 'Contrato não encontrado' }
    }
    if (!['pendente', 'enviado'].includes(contract.status)) {
        return { success: false, error: 'Este contrato não pode ser enviado (já assinado, cancelado ou expirado)' }
    }
    if (!cliente.telefone) {
        return { success: false, error: 'Cliente sem telefone cadastrado' }
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://chesquecleaning.com'
    const first = (cliente.nome ?? '').trim().split(/\s+/)[0] || 'there'
    const body = `Hi ${first}, your Chesque Premium Cleaning service agreement is ready to sign: ${appUrl}/contrato/${contractId}/assinar`

    const sms = await sendSMS(cliente.telefone, body)
    if (!sms.success) {
        logger.error('[CONTRACT] signature SMS not sent', { contractId })
        return { success: false, error: `SMS não enviado: ${sms.error ?? 'falha desconhecida'}` }
    }

    // The SMS cannot be undone, so it runs first; the conditional update then records it.
    const { data: updated, error: updateError } = await supabase
        .from('contratos')
        .update({ status: 'enviado', enviado_em: new Date().toISOString() })
        .eq('id', contractId)
        .in('status', ['pendente', 'enviado'])
        .select('id')
    if (updateError || !updated || updated.length === 0) {
        logger.error('[CONTRACT] status update failed after SMS', { contractId, code: updateError?.code, rows: updated?.length ?? 0 })
        return { success: false, error: 'SMS enviado, mas o status do contrato não foi atualizado (o contrato pode ter sido assinado ou alterado). Atualize a página.' }
    }

    revalidatePath(`/admin/contratos/${contractId}`)
    return { success: true }
}
