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
        // '*': `enviado_em` only exists after migration 41; naming it would make this read fail before it.
        .select('*, clientes(nome, telefone)')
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

    const sentAt = new Date().toISOString()
    // The row is written first: with the SMS first, a write that failed left the button on screen and every click sent another SMS.
    const { data: updated, error: updateError } = await supabase
        .from('contratos')
        .update({ status: 'enviado', enviado_em: sentAt })
        .eq('id', contractId)
        .in('status', ['pendente', 'enviado'])
        .select('id')
    if (updateError || !updated || updated.length === 0) {
        logger.error('[CONTRACT] status update failed, SMS not sent', { contractId, code: updateError?.code, rows: updated?.length ?? 0 })
        return { success: false, error: 'O contrato não pôde ser marcado como enviado (pode ter sido assinado ou alterado, ou o banco recusou a gravação). O SMS não foi enviado. Atualize a página.' }
    }

    const sms = await sendSMS(cliente.telefone, body)
    if (!sms.success) {
        // Back to what it was, but only this call's own send: not a signature, nor another send that did go out in the meantime.
        const { error: restoreError } = await supabase
            .from('contratos')
            .update({ status: contract.status, enviado_em: contract.enviado_em ?? null })
            .eq('id', contractId)
            .eq('status', 'enviado')
            .eq('enviado_em', sentAt)
        logger.error('[CONTRACT] signature SMS not sent', { contractId, restoreCode: restoreError?.code })
        revalidatePath(`/admin/contratos/${contractId}`)
        return { success: false, error: `SMS não enviado: ${sms.error ?? 'falha desconhecida'}` }
    }

    revalidatePath(`/admin/contratos/${contractId}`)
    return { success: true }
}
