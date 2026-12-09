import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CarolServices, type CreateLeadParams, type CreateAppointmentParams, type CallbackParams, type UpdateLeadParams } from '@/lib/services/carol-services'
import { logger } from '@/lib/logger'
import { CarolActionsSchema, hasBearer, parseJson } from '@/lib/validation/schemas'
import { notifyAdmins } from '@/lib/services/evolutionService'
import { fireServerConversion } from '@/lib/tracking/server'
import { normalizePhone } from '@/lib/formatters'

/** A phone as `clientes.telefone` holds it (10 digits). One that is not a US number is kept as it came. */
const storedPhone = (phone: unknown): string | undefined =>
    phone ? normalizePhone(String(phone)) ?? String(phone) : undefined

/** What a log line may say about an error: its code or name. The message can quote a row (name, phone, address). */
const errorCode = (err: unknown): string =>
    String((err as { code?: unknown } | null)?.code ?? (err instanceof Error ? err.name : 'unknown'))

// What each action reads from `params`. The schema only checks that `params` is an object, so these are the
// shapes the callers (n8n) send, not something validated here.
type CreateLeadInput = Partial<CreateLeadParams>
type UpdateLeadInput = { client_id?: string; phone?: string; updates?: UpdateLeadParams }
type CreateAppointmentInput = Partial<Omit<CreateAppointmentParams, 'client_id'>> & { client_id?: string; phone?: string }
type ConfirmAppointmentInput = { appointment_id?: string }
type SendQuoteInput = {
    client_id?: string
    service_type?: string
    estimated_price?: number
    details?: unknown
    bedrooms?: string | number
    bathrooms?: string | number
}
type ScheduleCallbackInput = Partial<CallbackParams>

export async function POST(request: NextRequest) {
    // Auth: internal-only bearer token
    if (!process.env.CRON_SECRET) logger.error('CRON_SECRET not configured')
    if (!hasBearer(request, process.env.CRON_SECRET)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await parseJson(request, CarolActionsSchema)
    if (!parsed.ok) {
        return NextResponse.json({ error: parsed.error }, { status: parsed.status })
    }
    const { action, session_id, params } = parsed.data

    try {
        const supabase = createAdminClient()
        const services = new CarolServices()

        let result: unknown = null

        switch (action) {
            case 'create_lead':
                result = await actionCreateLead(services, session_id, params as CreateLeadInput)
                break

            case 'update_lead':
                result = await actionUpdateLead(services, params as UpdateLeadInput)
                break

            case 'create_appointment':
                result = await actionCreateAppointment(services, session_id, params as CreateAppointmentInput)
                break

            case 'confirm_appointment':
                result = await actionConfirmAppointment(services, params as ConfirmAppointmentInput)
                break

            case 'cancel_appointment': {
                // The visit is cancelled only as a visit of this client: the id alone is never enough
                const { appointment_id, client_id, reason } = params
                if (typeof appointment_id !== 'string' || !appointment_id || typeof client_id !== 'string' || !client_id) {
                    return NextResponse.json({ error: 'appointment_id and client_id are required' }, { status: 400 })
                }
                result = await actionCancelAppointment(supabase, services, appointment_id, client_id, typeof reason === 'string' ? reason : '')
                break
            }

            case 'send_quote':
                result = await actionSendQuote(supabase, session_id, params as SendQuoteInput)
                break

            case 'schedule_callback':
                result = await actionScheduleCallback(services, session_id, params as ScheduleCallbackInput)
                break

            default:
                return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
        }

        // Log da ação executada
        await supabase.from('action_logs').insert({
            session_id,
            action_type: action,
            params,
            result,
            created_at: new Date().toISOString()
        })

        // A cancel is a success only when the visit was cancelled. not_found: no upcoming visit with that id
        // belongs to that client. Anything else: the cancel failed.
        const status = (result as { status?: unknown } | null)?.status
        if (action === 'cancel_appointment' && status !== 'cancelled') {
            return NextResponse.json({ success: false, action, result }, { status: status === 'not_found' ? 404 : 500 })
        }

        return NextResponse.json({
            success: true,
            action,
            result
        })

    } catch (error) {
        logger.error('[Carol Actions] Error', { error: errorCode(error) })
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}

// Criar lead
async function actionCreateLead(services: CarolServices, sessionId: string, params: CreateLeadInput) {
    try {
        const { name, email, zip_code, service_interest, notes } = params
        const phone = storedPhone(params.phone)
        const result = await services.createLead(
            { name, phone, email, zip_code, service_interest, notes } as CreateLeadParams,
            sessionId
        )
        if (result.status === 'created') {
            notifyAdmins('newLead', { name: result.client_name ?? name, phone, service: service_interest, source: 'carol_chat' }).catch(() => {})
            // The one Lead conversion of this lead: createLead fires none itself. Tracking never fails the action.
            try {
                fireServerConversion({
                    eventName: 'Lead',
                    userData: {
                        phone: phone || undefined,
                        email: email || undefined,
                        first_name: typeof name === 'string' ? name.split(' ')[0] : undefined,
                        zip_code: zip_code || undefined,
                        country: 'us',
                    },
                    customData: { content_name: 'Chat Carol', content_category: 'Lead' },
                })
            } catch {
                // the lead is created either way
            }
        }
        return result
    } catch (e) {
        logger.error('[Create Lead] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}

// Atualizar lead
async function actionUpdateLead(services: CarolServices, params: UpdateLeadInput) {
    try {
        const { client_id, updates } = params
        const phone = storedPhone(params.phone)

        let clientId = client_id

        // No client_id: the same phone lookup the chat uses (newest row that is not archived)
        if (!clientId && phone) clientId = (await services.findCustomerByPhone(phone)).client_id

        if (!clientId) {
            return { status: 'not_found', message: 'Client not found' }
        }

        return await services.updateLead(clientId, updates as UpdateLeadParams)
    } catch (e) {
        logger.error('[Update Lead] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}

// Criar agendamento
async function actionCreateAppointment(services: CarolServices, sessionId: string, params: CreateAppointmentInput) {
    try {
        const {
            client_id,
            service_type,
            date,
            time,
            duration = 180,
            notes
        } = params
        const phone = storedPhone(params.phone)

        let clientId = client_id

        // No client_id: the same phone lookup the chat uses (newest row that is not archived)
        if (!clientId && phone) clientId = (await services.findCustomerByPhone(phone)).client_id

        if (!clientId) {
            return { status: 'error', message: 'Client not found. Create lead first.' }
        }

        const result = await services.createAppointment(
            { client_id: clientId, service_type, date, time, duration, notes } as CreateAppointmentParams,
            sessionId
        )
        // The body n8n has always received: status + message (+ suggested_times / details).
        // `limit` did not exist before, so it goes out as an error with its own message.
        switch (result.status) {
            case 'created':
                // A visit this client already held is not a new visit: the owners heard of it when it was made
                if (!result.already_booked) notifyAdmins('newAppointment', {
                    name: result.details?.client_name,
                    service: result.details?.service ?? service_type,
                    date: result.details?.date ?? date,
                    time: result.details?.time ?? time,
                    phone,
                }).catch(() => {})
                return {
                    status: 'created',
                    appointment_id: result.appointment_id,
                    details: result.details,
                    message: `Appointment created successfully! ID: ${result.appointment_id}`,
                }
            case 'conflict':
                return {
                    status: 'conflict',
                    message: 'This time slot is already booked.',
                    suggested_times: (result.available_times ?? []).slice(0, 3),
                }
            case 'missing_address':
                return {
                    status: 'missing_address',
                    message: 'Client address is required. Please provide address and ZIP code first.',
                    details: result.details,
                }
            case 'limit':
                return { status: 'error', message: 'Booking limit reached for this client. A team member must schedule it.' }
            default:
                return { status: 'error', message: 'Could not create the appointment.' }
        }
    } catch (e) {
        logger.error('[Create Appointment] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}

// Confirmar agendamento
async function actionConfirmAppointment(services: CarolServices, params: ConfirmAppointmentInput) {
    try {
        const { appointment_id } = params
        const result = await services.confirmAppointment(appointment_id as string) as Awaited<ReturnType<CarolServices['confirmAppointment']>> & {
            details?: { client_name?: string; service?: string; date?: string; time?: string }
        }
        if (result.status === 'confirmed') {
            notifyAdmins('appointmentConfirmed', {
                name: result.details?.client_name,
                service: result.details?.service,
                date: result.details?.date,
                time: result.details?.time,
            }).catch(() => {})
        }
        return result
    } catch (e) {
        logger.error('[Confirm Appointment] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}

// Cancelar agendamento
async function actionCancelAppointment(supabase: SupabaseClient, services: CarolServices, appointmentId: string, clienteId: string, reason: string) {
    try {
        const result = await services.cancelAppointment(appointmentId, clienteId, reason)
        // not_found changed nothing, so a repeated call alerts nobody
        if (result.status === 'cancelled') await alertCancelled(supabase, appointmentId)
        return result
    } catch (e) {
        logger.error('[Cancel Appointment] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}

/** The route only gets ids: reads what the alert shows. A read that fails still alerts, without the details. Never throws. */
async function alertCancelled(supabase: SupabaseClient, appointmentId: string) {
    type Visit = { tipo?: string; data?: string; horario_inicio?: string; clientes?: { nome?: string; telefone?: string } | null }
    let visit: Visit | null = null
    try {
        const { data } = await supabase
            .from('agendamentos')
            .select('tipo, data, horario_inicio, clientes(nome, telefone)')
            .eq('id', appointmentId)
            .maybeSingle()
        visit = data as Visit | null
    } catch {
        // the visit is cancelled either way
    }
    notifyAdmins('appointmentCancelled', {
        name: visit?.clientes?.nome,
        phone: visit?.clientes?.telefone,
        service: visit?.tipo,
        date: visit?.data,
        time: visit?.horario_inicio?.slice(0, 5),
    }).catch(() => {})
}

// Enviar orçamento (no equivalent in CarolServices, kept inline)
async function actionSendQuote(supabase: SupabaseClient, sessionId: string, params: SendQuoteInput) {
    const { client_id, service_type, estimated_price, details, bedrooms, bathrooms } = params

    // Tentar usar a função do banco para precificação precisa se bedrooms/bathrooms presentes
    let finalPrice = estimated_price
    if (bedrooms && bathrooms) {
        const { data: priceData } = await supabase.rpc('calculate_service_price', {
            p_bedrooms: parseInt(String(bedrooms)),
            p_bathrooms: parseFloat(String(bathrooms)),
            p_tipo_servico: service_type || 'regular'
        })
        if (priceData && priceData.length > 0) {
            finalPrice = priceData[0].preco_sugerido
        }
    }

    const cleanedServiceType = service_type ? String(service_type).trim() || null : null

    const { data, error } = await supabase
        .from('orcamentos')
        .insert({
            cliente_id: client_id,
            session_id: sessionId,
            tipo_servico: cleanedServiceType,
            valor_estimado: finalPrice,
            detalhes: details,
            status: 'enviado',
        })
        .select()
        .single()

    if (error) {
        logger.error('[Send Quote] Error', { error: errorCode(error) })
        return { status: 'error', message: 'Failed to create quote' }
    }

    return {
        status: 'sent',
        quote_id: data.id,
        amount: finalPrice,
        message: `Quote sent for ${service_type}: $${finalPrice}`
    }
}

// Agendar callback
async function actionScheduleCallback(services: CarolServices, sessionId: string, params: ScheduleCallbackInput) {
    try {
        const { client_id, preferred_time, notes } = params
        const phone = storedPhone(params.phone)
        const result = await services.scheduleCallback(
            { client_id, phone, preferred_time, notes } as CallbackParams,
            sessionId
        )
        // Someone is waiting for a call: the owners get who to call and when, once per call back recorded
        if (result.status === 'scheduled') notifyAdmins('callbackRequested', { phone, time: preferred_time }).catch(() => {})
        return result
    } catch (e) {
        logger.error('[Schedule Callback] Error', { error: errorCode(e) })
        return { status: 'error', message: 'Internal error processing request' }
    }
}
