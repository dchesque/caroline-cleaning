import { createAdminClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp, RATE_LIMITS } from '@/lib/rate-limit'
import { fireServerConversion, type ServerConversionResult } from '@/lib/tracking/server'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { hashData } from '@/lib/tracking/utils'
import { ContactRequestSchema, parseJson } from '@/lib/validation/schemas'

export async function POST(request: NextRequest) {
    try {
        const ip = getClientIp(request);
        if (!checkRateLimit(ip, RATE_LIMITS.contact)) {
            return NextResponse.json({ error: 'Too many submissions. Please try again later.' }, { status: 429 });
        }

        const parsed = await parseJson(request, ContactRequestSchema)
        if (!parsed.ok) {
            return NextResponse.json(
                { success: false, error: parsed.error },
                { status: parsed.status }
            )
        }
        const { nome, telefone, cidade, mensagem } = parsed.data

        // Public lead write: input validated with zod and rate-limited above
        const supabase = createAdminClient()

        // Capturar informações adicionais (hash IP for privacy)
        const userAgent = request.headers.get('user-agent') || null
        const rawIp = request.headers.get('x-forwarded-for')?.split(',')[0] || null
        const ipAddress = rawIp ? hashData(rawIp).substring(0, 16) : null

        const { data, error } = await supabase
            .from('contact_leads')
            .insert({
                nome: nome.trim(),
                telefone: telefone.trim(),
                cidade: cidade?.trim() || null,
                mensagem: mensagem?.trim() || null,
                origem: 'contact_form',
                pagina_origem: request.headers.get('referer') || '/',
                user_agent: userAgent,
                ip_address: ipAddress,
                status: 'novo'
            })
            .select()
            .single()

        if (error) throw error

        const referer = request.headers.get('referer') || '/'
        const conversionInput = {
            eventName: 'Lead' as const,
            userData: { phone: telefone, first_name: nome.trim().split(' ')[0], city: cidade },
            customData: { content_name: 'Contact Form', content_category: 'Lead' },
            eventSourceUrl: referer,
            browserContext: {
                clientIp: ip,
                userAgent: userAgent ?? undefined,
                fbp: request.cookies.get('_fbp')?.value,
                fbc: request.cookies.get('_fbc')?.value,
            },
        }

        // The lead is already saved: tracking and admin alerts must never fail the request.
        // Log only the error message, never visitor data.
        let conversion: ServerConversionResult | null = null
        try {
            conversion = fireServerConversion(conversionInput)
        } catch (trackingError) {
            logger.error('Tracking error', { error: trackingError instanceof Error ? trackingError.message : String(trackingError) })
        }
        try {
            notifyAdmins('newLead', { name: nome.trim(), phone: telefone.trim(), source: 'contact_form' }).catch((e) =>
                logger.error('Admin notification error', { error: e instanceof Error ? e.message : String(e) })
            )
        } catch (notifyError) {
            logger.error('Admin notification error', { error: notifyError instanceof Error ? notifyError.message : String(notifyError) })
        }

        return NextResponse.json({
            success: true,
            message: 'Message received! We will get back to you shortly.',
            id: data.id,
            conversion,
        })

    } catch (error) {
        logger.error('Error saving contact', { error: error instanceof Error ? error.message : String(error) })
        return NextResponse.json(
            { success: false, error: 'Could not send your message. Please try again.' },
            { status: 500 }
        )
    }
}
