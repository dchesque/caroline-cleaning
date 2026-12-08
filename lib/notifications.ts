import { sendSMS } from './twilio';
import { logger } from '@/lib/logger';

export type NotificationType =
    | 'appointment_created'
    | 'appointment_confirmed'
    | 'appointment_cancelled'
    | 'appointment_rescheduled'
    | 'visit_reminder'
    | 'owner_new_appointment'
    | 'owner_new_customer'
    | 'owner_reminder';

interface NotificationData {
    name?: string;
    phone?: string;
    date?: string;
    time?: string;
    service?: string;
    [key: string]: unknown;
}

/** 'YYYY-MM-DD' -> 'Monday, December 14', from the string parts (no local-zone Date). */
function longDate(value?: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
    if (!m) return value ?? '';
    return new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric',
    }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

/** 'HH:MM[:SS]' -> '2:00 PM'. */
function clock12(value?: string): string {
    const m = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
    if (!m) return value ?? '';
    const h = +m[1];
    return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

const first = (name?: string) => (name ?? '').trim().split(/\s+/)[0];

/** Janela de lembrete: visitas que começam entre now+50min e now+75min, no horário de America/New_York. */
export function reminderWindow(now: Date): { date: string; from: string; to: string } {
    const part = (d: Date) => {
        const p = Object.fromEntries(
            new Intl.DateTimeFormat('en-CA', {
                timeZone: 'America/New_York', hourCycle: 'h23',
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
            }).formatToParts(d).map((x) => [x.type, x.value])
        );
        return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
    };
    const start = part(new Date(now.getTime() + 50 * 60000));
    const end = part(new Date(now.getTime() + 75 * 60000));
    return { date: start.date, from: start.time, to: end.date === start.date ? end.time : '23:59:59' };
}

/**
 * Centraliza os templates de notificação do sistema.
 * Textos ao cliente em inglês; avisos ao proprietário em português.
 */
export const TEMPLATES: Record<NotificationType, (data: NotificationData) => string> = {
    appointment_created: (data) =>
        `Hi ${first(data.name)}, your cleaning with Chesque Premium Cleaning is booked for ${longDate(data.date)} at ${clock12(data.time)}.`,

    appointment_confirmed: (data) =>
        `Hi ${first(data.name)}, your cleaning on ${longDate(data.date)} at ${clock12(data.time)} is confirmed. See you then!`,

    appointment_cancelled: (data) =>
        `Hi ${first(data.name)}, your cleaning on ${longDate(data.date)} at ${clock12(data.time)} has been cancelled. Reply to this message if you'd like to rebook.`,

    appointment_rescheduled: (data) =>
        `Hi ${first(data.name)}, your cleaning has been moved to ${longDate(data.date)} at ${clock12(data.time)}.`,

    visit_reminder: (data) =>
        `Hi ${first(data.name)}, a reminder from Chesque Premium Cleaning: your cleaning is today at ${clock12(data.time)}. See you soon!`,

    // Templates para o Proprietário
    owner_new_appointment: (data) =>
        `🚀 *Novo Agendamento!*\n\nCliente: ${data.name}\nServiço: ${data.service}\nData: ${data.date}\nHora: ${data.time}\nTelefone: ${data.phone}`,

    owner_new_customer: (data) =>
        `👤 *Novo Cliente/Lead!*\n\nNome: ${data.name}\nTelefone: ${data.phone}`,

    owner_reminder: (data) =>
        `⏰ *Lembrete de Serviço (em 1h)!*\n\nServiço: ${data.service}\nHora: ${data.time}\nCliente: ${data.name}`
};

const CUSTOMER_NEEDS: Partial<Record<NotificationType, ('date' | 'time')[]>> = {
    appointment_created: ['date', 'time'],
    appointment_confirmed: ['date', 'time'],
    appointment_cancelled: ['date', 'time'],
    appointment_rescheduled: ['date', 'time'],
    visit_reminder: ['time'],
};

/**
 * Gerencia o envio de notificações formatadas
 */
export async function notify(
    recipient: string,
    type: NotificationType,
    data: NotificationData,
    channel: 'sms' | 'whatsapp' = 'sms'
) {
    const templateFn = TEMPLATES[type];

    if (!templateFn) {
        logger.error(`[NOTIFICATION] Template não encontrado: ${type}`);
        return { success: false, error: 'Template not found' };
    }

    // Never send a customer text with a blank date or time.
    const needs = CUSTOMER_NEEDS[type];
    if (needs && (needs.includes('date') && !longDate(data.date) || needs.includes('time') && !clock12(data.time))) {
        logger.error('[NOTIFICATION] Missing date/time for template', { type });
        return { success: false, error: 'Missing date or time' };
    }

    const message = templateFn(data);

    logger.info(`[NOTIFICATION] Enviando ${type} via ${channel}`);

    const result = await sendSMS(recipient, message, channel === 'whatsapp');

    return {
        ...result,
        channel,
        message
    };
}

/**
 * Notifica o proprietário via WhatsApp
 */
export async function notifyOwner(type: NotificationType, data: NotificationData) {
    const ownerPhone = process.env.OWNER_PHONE_NUMBER;
    if (!ownerPhone) {
        logger.warn('[NOTIFICATION] OWNER_PHONE_NUMBER não configurado.');
        return { success: false, error: 'Owner phone not configured' };
    }

    return notify(ownerPhone, type, data, 'whatsapp');
}
