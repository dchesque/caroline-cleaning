import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';
import { timingSafeEqual } from 'crypto';
import { logger } from '@/lib/logger';
import { generateRecurringAppointments } from '@/lib/services/recurrences';

/**
 * Endpoint de Cron para gerar agendamentos futuros a partir de recorrências.
 * Deve ser executado diariamente (ex: 01:00 AM).
 * Gera os agendamentos que faltam de amanhã até hoje + 60 dias (lib/services/recurrences.ts).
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

        const result = await generateRecurringAppointments(createAdminClient());
        if (result.error) {
            // created can be above 0: one recurrence was refused and the others went through
            return NextResponse.json({ success: false, error: 'Internal server error', created: result.created }, { status: 500 });
        }
        return NextResponse.json({ success: true, created: result.created });

    } catch (err) {
        logger.error('[cron/recurrences] Fatal error:', { error: err instanceof Error ? err.message : String(err) });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}
