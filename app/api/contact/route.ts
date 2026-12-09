import { createAdminClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { checkRateLimit, getClientIp, RATE_LIMITS } from '@/lib/rate-limit'
import { fireServerConversion, type ServerConversionResult } from '@/lib/tracking/server'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { hashData } from '@/lib/tracking/meta-capi'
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
        const ipAddress = ip !== 'unknown' ? hashData(ip).substring(0, 16) : null

        // A card is already written when this runs: the alert must never fail the request.
        // Log only the error message, never visitor data.
        const logAlertError = (e: unknown) =>
            logger.error('Admin notification error', { error: e instanceof Error ? e.message : String(e) })
        const alertAdmins = (source: string) => {
            try {
                notifyAdmins('newLead', { name: nome.trim(), phone: telefone, source }).catch(logAlertError)
            } catch (notifyError) {
                logAlertError(notifyError)
            }
        }

        // Same phone already on a card (the newest one, whatever its status): one card per person, and
        // the owner is told every time that person writes. The card gets a dated line with what was typed
        // now; one the team had already handled goes back among the new ones, like in the lead chat; a
        // converted one (a client) keeps its status. No second Lead conversion. A failed lookup saves a new lead.
        const { data: prior } = await supabase
            .from('contact_leads')
            .select('id, nome, cidade, mensagem, status')
            .eq('telefone', telefone)
            .is('deleted_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
        if (prior) {
            const when = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
            }).format(new Date())
            // a name or city that differs from the card's is kept too
            const who = [nome.trim(), cidade?.trim()].filter((v, i) => v && v !== [prior.nome, prior.cidade][i]).join(', ')
            const line = `[Again on ${when}${who ? ` · ${who}` : ''}] ${mensagem?.trim() || '(no message)'}`
            const { data: updated, error: updateError } = await supabase
                .from('contact_leads')
                .update({
                    mensagem: [prior.mensagem, line].filter(Boolean).join('\n'),
                    ...(['contatado', 'retorno_futuro', 'descartado'].includes(prior.status ?? '') && { status: 'novo' }),
                })
                .eq('id', prior.id)
                .select('id')
            if (!updateError && updated?.length) {
                alertAdmins(prior.status === 'convertido' ? 'contact_form (client wrote again)' : 'contact_form (wrote again)')
                return NextResponse.json({
                    success: true,
                    message: 'Message received! We will get back to you shortly.',
                    id: prior.id,
                    conversion: null,
                })
            }
            // The card could not be updated: what was typed must not be lost, so it becomes a card of its own below.
            logger.error('Error updating contact', { error: updateError?.message ?? 'no row updated' })
        }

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

        // The lead is already saved: tracking must never fail the request either.
        let conversion: ServerConversionResult | null = null
        try {
            conversion = fireServerConversion(conversionInput)
        } catch (trackingError) {
            logger.error('Tracking error', { error: trackingError instanceof Error ? trackingError.message : String(trackingError) })
        }
        alertAdmins('contact_form')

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
