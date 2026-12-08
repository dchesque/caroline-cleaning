import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { notify, notifyOwner, reminderWindow } from '@/lib/notifications';
import { timingSafeEqual } from 'crypto';
import { logger } from '@/lib/logger';

/**
 * Endpoint de Cron para disparar lembretes 1h antes do agendamento
 * Sugestão: Executar este cron a cada 10-15 minutos
 */
export async function GET(request: NextRequest) {
    try {
        // Auth check with timing-safe comparison
        const authHeader = request.headers.get('authorization') || '';
        const cronSecret = process.env.CRON_SECRET;

        if (!cronSecret) {
            logger.error('CRON_SECRET not configured');
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        // Timing-safe comparison
        const expectedAuth = `Bearer ${cronSecret}`;
        if (
            authHeader.length !== expectedAuth.length ||
            !timingSafeEqual(Buffer.from(authHeader), Buffer.from(expectedAuth))
        ) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const supabase = createAdminClient();

        // 1. Janela de tempo (daqui a 50min até 75min) no fuso do negócio
        const { date: today, from: timeStartStr, to: timeEndStr } = reminderWindow(new Date());

        logger.info(`[CRON] Buscando agendamentos para ${today} entre ${timeStartStr} e ${timeEndStr}`);

        // 2. Buscar agendamentos na janela de tempo
        const { data: appointments, error } = await supabase
            .from('agendamentos')
            .select(`
                *,
                clientes (
                    nome,
                    telefone
                )
            `)
            .eq('data', today)
            .gte('horario_inicio', timeStartStr)
            .lte('horario_inicio', timeEndStr)
            .in('status', ['agendado', 'confirmado'])
            .neq('tipo', 'deslocamento');

        if (error) throw error;
        if (!appointments || appointments.length === 0) {
            return NextResponse.json({ success: true, count: 0 });
        }

        const stats = { sent_to_owner: 0, sent_to_client: 0, skipped: 0, lookup_failed: 0, claim_failed: 0, claim_release_failed: 0 };

        // Claim-before-send: the notificacoes row is the lock. One SMS per visit and recipient.
        const deliver = async (
            appt: { id: unknown },
            template: 'owner_reminder' | 'visit_reminder',
            canal: 'whatsapp' | 'sms',
            destinatario: string,
            send: () => Promise<{ success?: boolean }>
        ): Promise<boolean> => {
            // limit(1), not maybeSingle(): two rows for one visit must read as "already sent", not as an error
            const { data: existing, error: lookupError } = await supabase
                .from('notificacoes')
                .select('id')
                .eq('template', template)
                .filter('dados->>appointment_id', 'eq', String(appt.id))
                .limit(1);
            if (lookupError) {
                stats.lookup_failed++;
                logger.error('[cron/reminders] Duplicate lookup failed', { appointmentId: appt.id, template, error: lookupError.message });
                return false;
            }
            if (existing?.[0]) {
                stats.skipped++;
                return false;
            }

            const { data: claim, error: claimError } = await supabase
                .from('notificacoes')
                .insert({
                    canal,
                    destinatario,
                    template,
                    dados: { appointment_id: appt.id, channel: canal },
                    status: 'sent',
                    enviado_em: new Date().toISOString()
                })
                .select('id')
                .single();
            if (claimError || !claim) {
                stats.claim_failed++;
                logger.error('[cron/reminders] Could not claim reminder, not sending', { appointmentId: appt.id, template, error: claimError?.message });
                return false;
            }

            let ok = false;
            try {
                ok = !!(await send()).success;
            } catch (sendError) {
                logger.error('[cron/reminders] Send failed', {
                    appointmentId: appt.id,
                    template,
                    error: sendError instanceof Error ? sendError.message : String(sendError),
                });
            }
            if (ok) return true;

            // Send failed: release the claim so the next run retries.
            const { error: releaseError } = await supabase.from('notificacoes').delete().eq('id', claim.id);
            if (releaseError) {
                stats.claim_release_failed++;
                logger.error('[cron/reminders] Could not release claim', { appointmentId: appt.id, template, error: releaseError.message });
            }
            return false;
        };

        // Without it the claim insert would fail on NOT NULL at every run: skip the owner, still remind the customers.
        const ownerPhone = process.env.OWNER_PHONE_NUMBER;
        if (!ownerPhone) logger.warn('[cron/reminders] OWNER_PHONE_NUMBER not set: owner reminders skipped');

        for (const appt of appointments) {
            const time = appt.horario_inicio.substring(0, 5);

            // 3. Proprietário (WhatsApp)
            if (ownerPhone && await deliver(appt, 'owner_reminder', 'whatsapp', ownerPhone, () =>
                notifyOwner('owner_reminder', {
                    name: appt.clientes?.nome,
                    service: appt.tipo,
                    time,
                    appointment_id: appt.id
                }))) stats.sent_to_owner++;

            // 4. Cliente (SMS)
            if (appt.clientes?.telefone) {
                const phone: string = appt.clientes.telefone;
                if (await deliver(appt, 'visit_reminder', 'sms', phone, () =>
                    notify(phone, 'visit_reminder', { name: appt.clientes.nome, time }))) stats.sent_to_client++;
            }
        }

        return NextResponse.json({ success: true, stats });

    } catch (err) {
        logger.error('[cron/reminders] Fatal error:', { error: err instanceof Error ? err.message : String(err) });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}
