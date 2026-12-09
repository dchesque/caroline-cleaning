import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { notify, reminderWindow } from '@/lib/notifications';
import { notifyAdmins } from '@/lib/services/evolutionService';
import { logger } from '@/lib/logger';
import { hasBearer } from '@/lib/validation/schemas';

/**
 * Endpoint de Cron para disparar lembretes 1h antes do agendamento
 * Sugestão: Executar este cron a cada 10-15 minutos
 */
export async function GET(request: NextRequest) {
    try {
        if (!process.env.CRON_SECRET) logger.error('CRON_SECRET not configured');
        if (!hasBearer(request, process.env.CRON_SECRET)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const supabase = createAdminClient();

        // 1. Janela de tempo (daqui a 50min até 75min) no fuso do negócio
        const now = new Date();
        const { date: today, from: timeStartStr, to: timeEndStr } = reminderWindow(now);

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

        // A claim written before starts_at existed was for a visit 50-75 min after it was written, so it can only
        // be about a visit in this window if it is under 25 min old. Dead code once the deploy is 30 min old.
        const legacyClaimSince = now.getTime() - 30 * 60000;

        // Claim-before-send: the notificacoes row is the lock. One reminder per visit, recipient and moment the
        // visit is scheduled for: a visit moved to another day or hour is reminded again, the same moment never twice.
        const deliver = async (
            appt: { id: unknown; data: string; horario_inicio: string },
            template: 'owner_reminder' | 'visit_reminder',
            canal: 'whatsapp' | 'sms',
            destinatario: string,
            send: () => Promise<{ success?: boolean }>
        ): Promise<boolean> => {
            const startsAt = `${appt.data}T${appt.horario_inicio}`; // business wall clock, as stored: '2026-12-10T14:00:00'
            // A handful of rows per visit (one per moment it was reminded for); several for one moment still read as "already sent"
            const { data: existing, error: lookupError } = await supabase
                .from('notificacoes')
                .select('dados, created_at')
                .eq('template', template)
                .filter('dados->>appointment_id', 'eq', String(appt.id));
            if (lookupError) {
                stats.lookup_failed++;
                logger.error('[cron/reminders] Duplicate lookup failed', { appointmentId: appt.id, template, error: lookupError.message });
                return false;
            }
            if (existing?.some((n) => n.dados?.starts_at
                ? n.dados.starts_at === startsAt
                : Date.parse(n.created_at) >= legacyClaimSince)) {
                stats.skipped++;
                return false;
            }

            const { data: claim, error: claimError } = await supabase
                .from('notificacoes')
                .insert({
                    canal,
                    destinatario,
                    template,
                    dados: { appointment_id: appt.id, starts_at: startsAt, channel: canal },
                    status: 'sent',
                    enviado_em: new Date().toISOString()
                })
                .select('id')
                .single();
            if (claimError?.code === '23505') {
                // The unique index of migration 46 refused it: another run claimed this reminder a moment ago.
                stats.skipped++;
                return false;
            }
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

        for (const appt of appointments) {
            const time = appt.horario_inicio.substring(0, 5);

            // 3. Donos (WhatsApp, the same channel as every other alert). Reached nobody = the claim is released.
            if (await deliver(appt, 'owner_reminder', 'whatsapp', 'admins', async () => ({
                success: await notifyAdmins('ownerReminder', { name: appt.clientes?.nome, service: appt.tipo, time }),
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
