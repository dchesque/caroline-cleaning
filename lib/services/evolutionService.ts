// Internal WhatsApp notifications to admin staff via self-hosted Evolution API.
// All functions catch errors internally and never throw.
// No-ops silently if EVOLUTION_API_URL / EVOLUTION_API_KEY / EVOLUTION_INSTANCE_NAME are missing.

import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { normalizePhone } from '@/lib/formatters'

export type EvolutionEventType =
    | 'newLead'
    | 'newAppointment'
    | 'appointmentConfirmed'
    | 'appointmentCancelled'
    | 'appointmentRescheduled'
    | 'paymentReceived'
    | 'lowRating'
    | 'rescheduleOldVisitKept'
    | 'callbackRequested'
    | 'ownerReminder'

function isConfigured(): boolean {
    return !!(
        process.env.EVOLUTION_API_URL &&
        process.env.EVOLUTION_API_KEY &&
        process.env.EVOLUTION_INSTANCE_NAME
    )
}

// WhatsApp-formatted message templates (PT-BR)
const TEMPLATES: Record<EvolutionEventType, (d: Record<string, unknown>) => string> = {
    newLead: (d) =>
        `👤 *Novo Lead!*\n\n` +
        `*Nome:* ${d.name || 'N/A'}\n` +
        `*Telefone:* ${d.phone || 'N/A'}\n` +
        (d.service ? `*Interesse:* ${d.service}\n` : '') +
        (d.source ? `*Origem:* ${d.source}\n` : '') +
        `\n_Acesse o painel para ver detalhes._`,

    newAppointment: (d) =>
        `🗓️ *Novo Agendamento!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Serviço:* ${d.service || 'N/A'}\n` +
        `*Data:* ${d.date || 'N/A'}\n` +
        `*Hora:* ${d.time || 'N/A'}\n` +
        (d.phone ? `*Telefone:* ${d.phone}\n` : '') +
        (d.address ? `*Endereço:* ${d.address}\n` : '') +
        (d.source ? `*Origem:* ${d.source}\n` : ''),

    appointmentCancelled: (d) =>
        `❌ *Agendamento Cancelado pelo cliente!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Serviço:* ${d.service || 'N/A'}\n` +
        `*Data:* ${d.date || 'N/A'}\n` +
        `*Hora:* ${d.time || 'N/A'}\n` +
        (d.phone ? `*Telefone:* ${d.phone}\n` : '') +
        (d.source ? `*Origem:* ${d.source}\n` : ''),

    appointmentRescheduled: (d) =>
        `🔁 *Agendamento Remarcado pelo cliente!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Serviço:* ${d.service || 'N/A'}\n` +
        `*De:* ${d.old_date || 'N/A'} ${d.old_time || ''}\n` +
        `*Para:* ${d.date || 'N/A'} ${d.time || ''}\n` +
        (d.phone ? `*Telefone:* ${d.phone}\n` : '') +
        (d.address ? `*Endereço:* ${d.address}\n` : '') +
        (d.source ? `*Origem:* ${d.source}\n` : ''),

    appointmentConfirmed: (d) =>
        `✅ *Agendamento Confirmado!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Serviço:* ${d.service || 'N/A'}\n` +
        `*Data:* ${d.date || 'N/A'}\n` +
        `*Hora:* ${d.time || 'N/A'}\n`,

    paymentReceived: (d) =>
        `💰 *Pagamento Recebido!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Valor:* $${typeof d.amount === 'number' ? d.amount.toFixed(2) : d.amount || '0.00'}\n` +
        (d.method ? `*Forma:* ${d.method}\n` : '') +
        (d.description ? `*Descrição:* ${d.description}\n` : ''),

    lowRating: (d) =>
        `⚠️ *Avaliação Baixa!*\n\n` +
        `*Cliente:* ${d.name || 'N/A'}\n` +
        `*Nota:* ${'⭐'.repeat(Math.max(1, Number(d.rating) || 1))} (${d.rating}/5)\n` +
        (d.comment ? `*Comentário:* "${d.comment}"\n` : '') +
        (d.service ? `*Serviço:* ${d.service}\n` : ''),

    // Ids only: no name, phone or address
    rescheduleOldVisitKept: (d) =>
        `⚠️ *Remarcação pela Carol: a visita antiga não foi cancelada*\n\n` +
        `A nova visita foi agendada, mas a antiga continua na agenda. Cancele a antiga no painel.\n\n` +
        `*Nova visita (ID):* ${d.new_id}\n` +
        `*Visita antiga (ID):* ${d.old_id}\n`,

    // The chat promised the customer a call: everything needed to make it is here
    callbackRequested: (d) =>
        `📞 *Pedido de Ligação!*\n\n` +
        `A Carol prometeu ao cliente que alguém da equipe vai ligar.\n\n` +
        (d.name ? `*Cliente:* ${d.name}\n` : '') +
        `*Telefone:* ${d.phone || 'N/A'}\n` +
        `*Horário preferido:* ${d.time || 'qualquer horário'}\n` +
        (d.said ? `*Cliente escreveu:* "${d.said}"\n` : ''),

    // Sent by the reminders cron, about one hour before each visit
    ownerReminder: (d) =>
        `⏰ *Lembrete de Serviço (em 1h)!*\n\n` +
        `*Serviço:* ${d.service || 'N/A'}\n` +
        `*Hora:* ${d.time || 'N/A'}\n` +
        `*Cliente:* ${d.name || 'N/A'}\n`,
}

// Maps EvolutionEventType → notification_types JSONB key in user_profiles
const PREF_KEY: Record<EvolutionEventType, string> = {
    newLead:              'newLead',
    newAppointment:       'newAppointment',
    appointmentConfirmed: 'newAppointment', // no separate pref for confirmations
    appointmentCancelled: 'newAppointment', // whoever follows the schedule follows what leaves it
    appointmentRescheduled: 'newAppointment',
    paymentReceived:      'paymentReceived',
    lowRating:            'lowRating',
    rescheduleOldVisitKept: 'newAppointment', // quem recebe os agendamentos recebe este aviso
    callbackRequested: 'newLead', // someone waiting to be contacted, like a lead
    ownerReminder: 'newAppointment', // whoever follows the schedule gets its reminders
}

/** True only when Evolution accepted the message. Never throws. */
async function sendText(to: string, text: string): Promise<boolean> {
    if (!isConfigured()) return false
    const url = `${process.env.EVOLUTION_API_URL}/message/sendText/${process.env.EVOLUTION_INSTANCE_NAME}`
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: process.env.EVOLUTION_API_KEY!,
            },
            body: JSON.stringify({ number: to, text }),
            signal: AbortSignal.timeout(10_000),
        })
        if (!res.ok) {
            logger.warn('[Evolution] send failed', { status: res.status })
        } else {
            logger.info('[Evolution] sent')
        }
        return res.ok
    } catch (err) {
        logger.warn('[Evolution] send error (swallowed)', { err: String(err) })
        return false
    }
}

/**
 * An alert that did not reach everyone leaves one row that the dashboard's "failed notifications" alert counts
 * (components/dashboard/alerts-panel.tsx). The event type only: no name, phone or message text. Never throws.
 */
async function recordFailure(eventType: EvolutionEventType, erro: string): Promise<void> {
    try {
        const { error } = await createAdminClient().from('notificacoes').insert({
            canal: 'whatsapp', destinatario: 'admins', template: eventType, status: 'error', erro,
        })
        if (error) logger.warn('[Evolution] failure not recorded', { code: error.code, eventType })
    } catch (err) {
        logger.warn('[Evolution] failure not recorded', { err: String(err), eventType })
    }
}

/** WhatsApp needs digits with the country code: '(704) 555-1234' -> '17045551234'. Null when it is not a US number. */
function whatsappNumber(phone: string): string | null {
    const us = normalizePhone(phone)
    return us ? `1${us}` : null
}

type ProfileRow = {
    phone: string | null
    notification_types: Record<string, boolean> | null
    sms_notifications: boolean | null
}

async function getEligiblePhones(eventType: EvolutionEventType): Promise<string[]> {
    const prefKey = PREF_KEY[eventType]
    try {
        const { data } = await createAdminClient()
            .from('user_profiles')
            .select('phone, notification_types, sms_notifications')
            .in('role', ['admin', 'manager'])

        // A profile phone that is not a full US number is dropped: the Conta screen only takes US numbers
        return (data ?? [])
            .filter((p: ProfileRow) => p.phone && p.sms_notifications && p.notification_types?.[prefKey])
            .map((p: ProfileRow) => whatsappNumber(p.phone as string))
            .filter((n: string | null): n is string => n !== null)
    } catch (err) {
        logger.warn('[Evolution] getEligiblePhones error (swallowed)', { err: String(err) })
        return []
    }
}

/**
 * Format a message for the given event type and send it to all eligible admins.
 *
 * Eligible = role is admin/manager + sms_notifications = true (the "WhatsApp alerts" switch of the Conta screen)
 * + notification_types[key] = true + a US phone on the profile.
 * EVOLUTION_ADMIN_PHONE (if set) is always included as a catch-all regardless of profile prefs.
 *
 * An alert that was sent and did not reach every recipient is recorded in `notificacoes` (status 'error').
 * Nobody to send to (every admin turned it off and there is no main number) is not a failure: nothing is recorded.
 *
 * Returns true when the alert reached at least one recipient (the reminders cron keeps its claim only then).
 *
 * Fire-and-forget safe: call without await or with await — never throws, never blocks callers.
 */
export async function notifyAdmins(
    eventType: EvolutionEventType,
    data: Record<string, unknown>
): Promise<boolean> {
    if (!isConfigured()) return false
    try {
        const text = TEMPLATES[eventType]?.(data)
        if (!text) return false

        const profilePhones = await getEligiblePhones(eventType)
        // The main number: a US number gets the same format (so the same person is not sent to twice);
        // anything else (another country, a group id) goes out exactly as the owner set it
        const catchAll = process.env.EVOLUTION_ADMIN_PHONE
        const phones = Array.from(new Set(catchAll ? [...profilePhones, whatsappNumber(catchAll) ?? catchAll] : profilePhones))

        if (phones.length === 0) {
            logger.info('[Evolution] no eligible recipients', { eventType })
            return false
        }

        const delivered = await Promise.all(phones.map((p) => sendText(p, text)))
        if (delivered.includes(false)) await recordFailure(eventType, 'WhatsApp alert not delivered to every recipient')
        return delivered.includes(true)
    } catch (err) {
        logger.warn('[Evolution] notifyAdmins error (swallowed)', { err: String(err), eventType })
        return false
    }
}
