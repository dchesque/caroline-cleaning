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

        const stats = { sent_to_owner: 0, sent_to_client: 0, skipped: 0, record_failed: 0 };

        // Já registrado para esta visita e este destinatário? (em erro, assume que sim: melhor não enviar do que duplicar)
        const alreadySent = async (appointmentId: unknown, template: string) => {
            const { data, error: lookupError } = await supabase
                .from('notificacoes')
                .select('id')
                .eq('template', template)
                .filter('dados->>appointment_id', 'eq', String(appointmentId))
                .maybeSingle();
            if (lookupError) {
                logger.error('[cron/reminders] Duplicate lookup failed', { appointmentId, template, error: lookupError.message });
                return true;
            }
            return !!data;
        };

        const record = async (appt: { id: unknown }, template: string, canal: string, destinatario: string | undefined, result: any) => {
            const { error: insertError } = await supabase.from('notificacoes').insert({
                canal,
                destinatario,
                template,
                dados: { appointment_id: appt.id, sid: result.messageSid, channel: result.channel },
                status: 'sent',
                enviado_em: new Date().toISOString()
            });
            if (insertError) {
                stats.record_failed++;
                logger.error('[cron/reminders] Failed to persist notification record', {
                    appointmentId: appt.id,
                    template,
                    error: insertError.message,
                });
            }
        };

        for (const appt of appointments) {
            const time = appt.horario_inicio.substring(0, 5);

            // 3. Notificar Proprietário (WhatsApp)
            if (await alreadySent(appt.id, 'owner_reminder')) {
                stats.skipped++;
            } else {
                try {
                    const ownerResult = await notifyOwner('owner_reminder', {
                        name: appt.clientes?.nome,
                        service: appt.tipo,
                        time,
                        appointment_id: appt.id
                    });

                    if (ownerResult.success) {
                        stats.sent_to_owner++;
                        await record(appt, 'owner_reminder', 'whatsapp', process.env.OWNER_PHONE_NUMBER, ownerResult);
                    }
                } catch (sendError) {
                    logger.error('[cron/reminders] Owner notification send failed', {
                        appointmentId: appt.id,
                        error: sendError instanceof Error ? sendError.message : String(sendError),
                    });
                }
            }

            // 4. Notificar Cliente (SMS)
            if (appt.clientes?.telefone) {
                if (await alreadySent(appt.id, 'visit_reminder')) {
                    stats.skipped++;
                } else {
                    try {
                        const clientResult = await notify(appt.clientes.telefone, 'visit_reminder', {
                            name: appt.clientes.nome,
                            time
                        });
                        if (clientResult.success) {
                            stats.sent_to_client++;
                            await record(appt, 'visit_reminder', 'sms', appt.clientes.telefone, clientResult);
                        }
                    } catch (clientSendError) {
                        logger.error('[cron/reminders] Client notification send failed', {
                            appointmentId: appt.id,
                            error: clientSendError instanceof Error ? clientSendError.message : String(clientSendError),
                        });
                    }
                }
            }
        }


        return NextResponse.json({ success: true, stats });

    } catch (err) {
        logger.error('[cron/reminders] Fatal error:', { error: err instanceof Error ? err.message : String(err) });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}
