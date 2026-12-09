// lib/services/carol-services.ts
// Service Layer unificado - toda lógica de negócio da Carol em funções diretas
// Sem overhead de HTTP. Reutilizável pela State Machine e pelas API routes.

import { randomInt } from 'crypto'
import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { checkRateLimit, isRateLimited, RATE_LIMITS, SMS_CODE_GLOBAL_KEY } from '@/lib/rate-limit'
import { normalizeClock } from '@/lib/ai/state-machine/parsers'
import { getDurationForService, hashVerificationCode } from '@/lib/ai/state-machine/validators'
import { sendSMS } from '@/lib/twilio'
import { getServiceAreaCities } from '@/lib/ai/coverage'
import { formatTime12 } from '@/lib/ai/replies'
import { formatPhoneUS, normalizePhone } from '@/lib/formatters'
import { todayNY } from '@/lib/utils'
import { DEFAULT_SETTINGS } from '@/lib/business-config'
import type { CarolState } from '@/lib/ai/state-machine/types'
import type { BrowserContext } from '@/lib/tracking/browser-context'

/** A customer with this many visits ahead (not cancelled) books the next one with a person, not in chat. */
const MAX_FUTURE_VISITS = 3

/** How long a texted verification code can be typed back. */
const VERIFY_CODE_TTL_MS = 10 * 60_000

// ═══════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════

export interface CustomerResult {
    found: boolean
    client_id?: string
    customer?: {
        id: string
        name: string
        phone: string
        email: string | null
        address: string | null
        zip_code: string | null
        city: string | null
        state: string | null
        status: string
        has_pets: boolean
        pets_details: string | null
        notes: string | null
        preferred_channel: string | null
        has_completed_services: boolean
    }
    upcoming_appointments?: Array<{
        id: string
        date: string
        time: string
        end_time: string | null
        status: string
        service_type: string
    }>
}

export interface ClientHistoryResult {
    client_id: string
    appointments: Array<{
        id: string
        service_type: string
        date: string
        time: string
        status: string
        value: number | null
        duration_minutes?: number | null
        addons?: AddonInfo[] | null
    }>
    total_appointments: number
    total_spent: number
    is_returning: boolean
}

export interface SlotInfo {
    time: string
    end_time: string
}

export interface SlotsResult {
    date: string
    slots: SlotInfo[]
    total: number
}

export interface MultiDaySlotsResult {
    days: Array<{
        date: string
        day_name: string
        day_name_en: string
        slots: SlotInfo[]
    }>
    duration_requested: number
    total_available: number
}

export interface ZipCoverageResult {
    covered: boolean
    area_name: string | null
    additional_fee: number
}

/** What the admin stored about the business. A value that is not stored is '' or [] — never a made-up default. */
export interface BusinessFacts {
    name: string
    phone: string
    email: string
    hours: string
    cities: string[]
    faq: { question: string; answer: string }[]
}

export interface CreateLeadParams {
    name: string
    phone: string
    email?: string | null
    address?: string | null
    zip_code?: string | null
    notes?: string | null
    service_interest?: string | null
}

export interface LeadResult {
    status: 'created' | 'existing' | 'error'
    client_id: string | null
    client_name: string | null
    message: string
}

export interface UpdateLeadParams {
    [key: string]: unknown
}

export interface UpdateResult {
    /** `no_changes`: the client exists and no value given could be written. Only `updated` wrote something. */
    status: 'updated' | 'no_changes' | 'not_found' | 'error'
    client_id: string | null
    updated_fields: string[]
    message?: string
}

export interface AddonInfo {
    codigo: string
    nome: string
    descricao: string | null
    minutos_adicionais: number
    preco: number
}

export interface CreateAppointmentParams {
    client_id: string
    service_type: string
    date: string
    time: string
    duration: number
    notes?: string | null
    addons?: AddonInfo[]
    equipe_id?: string | null
    /** The customer's IP, for the per-IP booking limit. Missing (or 'unknown'): that limit is skipped. */
    client_ip?: string | null
    /** A reschedule: the visit this one replaces. It is cancelled after the booking, so it is left out of the limit of 3. */
    reschedule_from_id?: string | null
}

export interface AppointmentResult {
    /** `limit`: 3 future visits already, or 3 bookings in the last hour from this IP. Only `created` wrote a visit. */
    status: 'created' | 'conflict' | 'missing_address' | 'limit' | 'error'
    appointment_id?: string
    /** On `created`: this client already held this visit and nothing was written now. Not a new visit to announce. */
    already_booked?: true
    /** On `conflict`: the times still open that day ('HH:MM'), straight from get_available_slots. */
    available_times?: string[]
    details?: {
        client_name: string
        service: string
        date: string
        time: string
        duration: number
        address: string | null
    }
}

/** `not_found`: no upcoming visit with that id belongs to that client. Nothing was changed. */
export interface CancelResult {
    status: 'cancelled' | 'not_found'
}

/** A visit as the session lists it: what findCustomerByPhone and getClientHistory both return. */
export interface SessionAppointment {
    id: string
    date: string
    time: string
    status: string
    service_type: string
    /** What a move keeps. Only getClientHistory fills them. */
    duration_minutes?: number | null
    addons?: AddonInfo[] | null
}

export interface CallbackParams {
    client_id?: string | null
    phone: string
    preferred_time: string
    notes?: string | null
}

export interface CallbackResult {
    status: 'scheduled' | 'error'
    callback_id?: string
    message: string
}

export interface SessionContext {
    state: CarolState
    previousState: CarolState | null
    language?: never
    /** Set by the engine on every turn: handlers do not receive the session id any other way. */
    session_id?: string
    cliente_id: string | null
    cliente_nome: string | null
    cliente_telefone: string | null
    /** An address is here only when it is saved on the client row or, before the lead exists, passed the area check. */
    cliente_endereco: string | null
    cliente_zip: string | null
    /** An address given without its ZIP, kept only while Carol asks for the ZIP. */
    address_awaiting_zip?: string | null
    cliente_email: string | null
    is_returning: boolean
    /**
     * The phone belongs to this existing account, not opened yet: until `phone_verified`, nothing of it
     * (`cliente_id`, name, address, visits) is in the context and the engine keeps every account state closed.
     */
    pending_cliente_id: string | null
    /** sha256(code + session id) of the texted code, and when it stops being accepted. Never logged, never sent to the browser. */
    verify_code_hash: string | null
    verify_expires_at: string | null
    /** Wrong codes since the last code was texted. */
    verify_attempts: number
    /** Codes texted in this session. */
    verify_sends: number
    phone_verified: boolean
    service_type: string | null
    selected_addons: AddonInfo[] | null
    selected_date: string | null
    selected_time: string | null
    duration_minutes: number | null
    available_slots: SlotInfo[] | null
    target_appointment_id: string | null
    /** A reschedule in progress: the visit to cancel once the new one is booked. Never cancelled before that. */
    reschedule_from_id: string | null
    appointments: SessionAppointment[] | null
    booking_confirmed: boolean
    booking_id: string | null
    /** What a customer with no service yet wrote about the cleaning they have in mind: written to the visit's notes, then cleared. */
    notas_visita?: string | null
    retry_count: number
    last_error: string | null
    pets_info: string | null
    allergy_info: string | null
    /** Pet / allergy info given when the session had no client row to write it to: written when the lead is created. */
    pending_lead_info?: { pets?: string; allergy?: string } | null
    // Intent routing
    intent_flow: 'cancel' | 'reschedule' | null
    intent_retry_count: number
    faq_question: string | null
    /** The last reply asked "Would you like a call back?"; the next message answers it */
    callback_offered?: boolean
    /** The last reply asked "Want me to schedule it?"; the next message answers it */
    schedule_offered?: boolean
    /** A call back asked for when the session had no phone: recorded as soon as a phone is confirmed, then cleared. */
    pending_callback?: { preferred_time: string; said?: string } | null
    /** What the customer has written so far about when to call: goes into the call back's note, then cleared. */
    callback_said?: string | null
    update_request: string | null
    // Internal counters (prefixed _ to distinguish from user-facing fields)
    _callback_retries: number
    _guardrail_retries: number
    _same_state_count?: number
    _last_processed_state?: CarolState
    _last_activity?: string
    // Conversion event pending dispatch to the client (set by handlers that
    // reach a business milestone — lead saved, booking confirmed, callback
    // scheduled — and consumed by the chat route to forward eventId to the
    // client for Pixel dedup).
    pending_conversion?: {
        eventId: string
        eventName: string
        userData?: Record<string, unknown>
        customData?: Record<string, unknown>
    } | null
    /** Request-side tracking context (fbc, fbp, IP, user agent), merged turn by turn by the engine. */
    browser_context?: BrowserContext
    [key: string]: unknown
}

/** The clientes columns findCustomerByPhone selects. */
type CustomerRow = {
    id: string
    nome: string
    telefone: string
    email: string | null
    status: string
    endereco_completo: string | null
    cidade: string | null
    estado: string | null
    zip_code: string | null
    tem_pets: boolean | null
    pets_detalhes: string | null
    notas: string | null
    canal_preferencia: string | null
    data_primeiro_servico: string | null
}

/** The agendamentos columns findCustomerByPhone selects. */
type UpcomingRow = {
    id: string
    data: string
    horario_inicio: string | null
    horario_fim_estimado: string | null
    status: string
    tipo: string
}

/** The agendamentos columns getClientHistory selects. */
type HistoryRow = {
    id: string
    tipo: string
    data: string
    horario_inicio: string | null
    status: string
    valor: number | null
    duracao_minutos: number | null
    addons: unknown
}

// ═══════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════

function cleanValue(val: unknown): string | null {
    if (val === null || val === undefined) return null
    const cleaned = String(val).trim()
    if (cleaned === '' || cleaned === '=') return null
    return cleaned
}

function getNowNY(): Date {
    const nowStr = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })
    return new Date(nowStr)
}

/**
 * PostgREST or-filter: the visit is after this moment in New York. Used next to `data >= today`: a visit of today
 * whose start time has passed may be under way or done, whatever its status still says, so it is not "ahead".
 */
function stillAhead(today: string): string {
    return `data.gt.${today},horario_inicio.gt.${getNowNY().toTimeString().slice(0, 8)}`
}

const minutesOf = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
// The length of the default working day (08:00 to 18:00): a visit longer than this fits in no day.
// shortcut: the default hours, not the stored ones; read `horario_inicio`/`horario_fim` here if the company ever works a longer day
const WORKING_DAY_MINUTES = minutesOf(DEFAULT_SETTINGS.operating_end) - minutesOf(DEFAULT_SETTINGS.operating_start)

const WEEKDAY_CODES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** The `operating_days` setting as business-config stores it: ['monday', ...], or that as JSON text. Missing or unreadable: []. */
function operatingDays(raw: unknown): string[] {
    let days = raw
    if (typeof days === 'string') { try { days = JSON.parse(days) } catch { days = [] } }
    return (Array.isArray(days) ? days : []).filter((d): d is string => typeof d === 'string' && d.trim() !== '').map(d => d.trim())
}

// ═══════════════════════════════════════════
// SERVICE CLASS
// ═══════════════════════════════════════════

export class CarolServices {
    private _supabase: ReturnType<typeof createAdminClient> | null = null

    private get supabase() {
        if (!this._supabase) {
            this._supabase = createAdminClient()
        }
        return this._supabase
    }

    // ═══════════════════════════════════════
    // QUERIES (leitura)
    // ═══════════════════════════════════════

    async findCustomerByPhone(phone: string): Promise<CustomerResult> {
        // Normalize to digits-only for consistent matching
        const normalizedPhone = phone.replace(/\D/g, '')
        logger.debug('findCustomerByPhone')

        // `telefone` is not unique: the newest row that is not deleted. Two rows are never an error, and never "not found".
        const byPhone = (value: string) => this.supabase
            .from('clientes')
            .select(`
                id, nome, telefone, email, status,
                endereco_completo, cidade, estado, zip_code,
                tem_pets, pets_detalhes, notas, canal_preferencia,
                data_primeiro_servico
            `)
            .eq('telefone', value)
            .is('deleted_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
        // A read that failed is not "no such customer": the number must not be taken for a new one
        const failed = (code: unknown): never => {
            logger.error('findCustomerByPhone error', { code })
            throw new Error('findCustomerByPhone failed')
        }

        // Digits only first, then the format as it was given
        let found = await byPhone(normalizedPhone)
        if (!found.error && !found.data?.[0] && normalizedPhone !== phone) found = await byPhone(phone)
        if (found.error) failed(found.error.code)
        const data: CustomerRow | undefined = found.data?.[0]
        if (!data) {
            return { found: false }
        }

        // Buscar agendamentos futuros
        const todayStr = todayNY()
        const { data: appointments, error: appointmentsError } = await this.supabase
            .from('agendamentos')
            .select('id, data, horario_inicio, horario_fim_estimado, status, tipo')
            .eq('cliente_id', data.id)
            .not('status', 'in', '("cancelado","reagendado")')
            .gte('data', todayStr)
            .order('data', { ascending: true })
            .limit(5)
        if (appointmentsError) failed(appointmentsError.code)

        return {
            found: true,
            client_id: data.id,
            customer: {
                id: data.id,
                name: data.nome,
                phone: data.telefone,
                email: data.email,
                address: data.endereco_completo,
                zip_code: data.zip_code,
                city: data.cidade,
                state: data.estado,
                status: data.status,
                has_pets: data.tem_pets || false,
                pets_details: data.pets_detalhes,
                notes: data.notas,
                preferred_channel: data.canal_preferencia,
                has_completed_services: !!data.data_primeiro_servico,
            },
            upcoming_appointments: (appointments || []).map((a: UpcomingRow) => ({
                id: a.id,
                date: a.data,
                time: a.horario_inicio?.substring(0, 5) || '',
                end_time: a.horario_fim_estimado?.substring(0, 5) || null,
                status: a.status,
                service_type: a.tipo
            }))
        }
    }

    async getClientHistory(clientId: string, limit: number = 10): Promise<ClientHistoryResult> {
        logger.debug('getClientHistory', { clientId, limit })

        // The visits that can still be cancelled or moved, the soonest first: the limit must not cut the next one
        const today = todayNY()
        const { data: appointments, error } = await this.supabase
            .from('agendamentos')
            .select('id, tipo, data, horario_inicio, status, valor, duracao_minutos, addons')
            .eq('cliente_id', clientId)
            .in('status', ['agendado', 'confirmado'])
            .gte('data', today)
            .or(stillAhead(today))
            .order('data', { ascending: true })
            .order('horario_inicio', { ascending: true })
            .limit(limit)

        // A read that failed is not "no visits"
        if (error) {
            logger.error('getClientHistory error', { code: error.code })
            throw new Error('getClientHistory failed')
        }

        const { data: financial } = await this.supabase
            .from('financeiro')
            .select('valor')
            .eq('cliente_id', clientId)
            .eq('tipo', 'receita')
            .eq('status', 'pago')

        const totalSpent = financial?.reduce((acc: number, f: { valor: number | null }) => acc + (f.valor || 0), 0) || 0

        return {
            client_id: clientId,
            appointments: (appointments || []).map((a: HistoryRow) => ({
                id: a.id,
                service_type: a.tipo,
                date: a.data,
                time: a.horario_inicio?.substring(0, 5) || '',
                status: a.status,
                value: a.valor,
                duration_minutes: a.duracao_minutos ?? null,
                addons: Array.isArray(a.addons) ? a.addons : [],
            })),
            total_appointments: appointments?.length || 0,
            total_spent: totalSpent,
            is_returning: (appointments?.length || 0) > 0
        }
    }

    async getAddons(): Promise<AddonInfo[]> {
        const { data } = await this.supabase
            .from('addons')
            .select('codigo, nome, descricao, minutos_adicionais, preco')
            .eq('ativo', true)
            .order('ordem')
        return (data || []).map((a: { codigo: string; nome: string; descricao?: string | null; minutos_adicionais?: number | null; preco: number }) => ({
            codigo: a.codigo,
            nome: a.nome,
            descricao: a.descricao ?? null,
            minutos_adicionais: a.minutos_adicionais ?? 0,
            preco: a.preco,
        }))
    }

    /**
     * Minutes of a service: what the owner set on the Serviços screen (`servicos_tipos.duracao_base_minutos`), the
     * value the admin's own form uses, so the chat and the admin block the same time. No row for that code, no
     * usable number, a failed read, or a number longer than the working day (1800 typed for 180, which would leave
     * no open time on any day): the fixed table.
     */
    async getServiceDuration(serviceType: string): Promise<number> {
        const { data, error } = await this.supabase
            .from('servicos_tipos')
            .select('duracao_base_minutos')
            .eq('codigo', serviceType)
            .limit(1)
        if (error) logger.warn('getServiceDuration: read failed, using the fixed table', { code: error.code })
        const minutes = Number(data?.[0]?.duracao_base_minutos)
        if (minutes > WORKING_DAY_MINUTES) {
            logger.warn('getServiceDuration: stored length is longer than the working day, using the fixed table', { serviceType, minutes })
            return getDurationForService(serviceType)
        }
        return Number.isFinite(minutes) && minutes > 0 ? minutes : getDurationForService(serviceType)
    }

    async getAvailableSlots(date: string, durationMinutes: number, equipeId?: string | null): Promise<SlotsResult> {
        logger.debug('getAvailableSlots', { date, durationMinutes, equipeId })

        // PostgREST finds the function by these argument names: the same before and after migration 39,
        // which leaves one function that applies the travel buffer itself.
        const { data, error } = await this.supabase.rpc('get_available_slots', {
            p_data: date,
            p_duracao_minutos: durationMinutes,
            p_equipe_id: equipeId ?? null,
        })

        if (error) {
            logger.error('getAvailableSlots RPC error', { code: error.code, date, durationMinutes, equipeId })
            throw new Error('getAvailableSlots failed')
        }

        type SlotRow = { disponivel: boolean; slot_inicio: string; slot_fim: string }
        let availableSlots: SlotRow[] = (data || []).filter((s: SlotRow) => s.disponivel)

        // Se for hoje, filtrar horários passados (+3h de antecedência)
        const todayStr = todayNY()
        if (date === todayStr) {
            const now = getNowNY()
            const minTime = new Date(now.getTime() + 3 * 60 * 60 * 1000)
            const minHour = minTime.getHours()
            const minMin = minTime.getMinutes()

            availableSlots = availableSlots.filter((slot) => {
                const parts = slot.slot_inicio.split(':')
                const h = parseInt(parts[0], 10)
                const m = parseInt(parts[1], 10)
                return h > minHour || (h === minHour && m >= minMin)
            })
        }

        const slots: SlotInfo[] = availableSlots.map((s) => ({
            time: s.slot_inicio.substring(0, 5),
            end_time: s.slot_fim.substring(0, 5)
        }))

        return { date, slots, total: slots.length }
    }

    async getAvailableSlotsMultiDay(
        startDate: string,
        days: number,
        durationMinutes: number
    ): Promise<MultiDaySlotsResult> {
        logger.debug('getAvailableSlotsMultiDay', { startDate, days, durationMinutes })

        const weekdaysPt = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']
        const weekdaysEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
        const result: MultiDaySlotsResult = { days: [], duration_requested: durationMinutes, total_available: 0 }

        const start = new Date(startDate + 'T12:00:00')
        const closed = await this.getClosedWeekdays()

        const dayPromises = Array.from({ length: days }, (_, i) => {
            const current = new Date(start)
            current.setDate(current.getDate() + i)

            // A day the company does not work is not offered
            if (closed.includes(current.getDay())) return Promise.resolve(null)

            const dateStr = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`
            const dayOfWeek = current.getDay()
            return this.getAvailableSlots(dateStr, durationMinutes)
                .then(slotsResult => ({ dateStr, dayOfWeek, slots: slotsResult.slots as SlotInfo[] | null }))
                .catch(() => ({ dateStr, dayOfWeek, slots: null })) // null: this day could not be checked
        })

        const results = await Promise.all(dayPromises)

        // Every day failed: "could not check" must not read as "nothing free". Some failed: keep the rest.
        const asked = results.filter(entry => entry !== null)
        if (asked.length > 0 && asked.every(entry => entry.slots === null)) {
            throw new Error('getAvailableSlotsMultiDay failed: no day could be checked')
        }

        for (const entry of results) {
            if (!entry || !entry.slots || entry.slots.length === 0) continue
            result.days.push({
                date: entry.dateStr,
                day_name: weekdaysPt[entry.dayOfWeek],
                day_name_en: weekdaysEn[entry.dayOfWeek],
                slots: entry.slots
            })
            result.total_available += entry.slots.length
        }

        return result
    }

    async checkZipCoverage(zipCode: string): Promise<ZipCoverageResult> {
        logger.debug('checkZipCoverage')

        const { data, error } = await this.supabase
            .from('areas_atendidas')
            .select('id, nome, taxa_deslocamento')
            .eq('ativo', true)
            .contains('zip_codes', [zipCode])
            .limit(1)

        if (error) {
            logger.error('checkZipCoverage error', { code: error.code })
            // "Could not check" is not "we don't cover your area": the callers answer zip_check_error / update_failed
            throw new Error('checkZipCoverage failed')
        }

        const isCovered = data && data.length > 0
        return {
            covered: isCovered,
            area_name: isCovered ? data[0].nome : null,
            additional_fee: isCovered ? (data[0].taxa_deslocamento || 0) : 0
        }
    }

    /**
     * The weekdays (0 = Sunday) the company does not work: the ones the `operating_days` setting leaves out, the same
     * setting the FAQ reads out. Nothing stored, nothing readable or a failed read: only Sunday (the rule before the
     * setting was read here). Never throws: a settings read must not stop a booking.
     */
    async getClosedWeekdays(): Promise<number[]> {
        const { data, error } = await this.supabase.from('configuracoes').select('chave, valor').in('chave', ['operating_days'])
        if (error) logger.warn('getClosedWeekdays: read failed, only Sunday is closed', { code: error.code })
        const row = ((data ?? []) as { chave: string; valor: unknown }[]).find(r => r.chave === 'operating_days')
        const open = operatingDays(row?.valor).map(d => d.toLowerCase())
        const closed = WEEKDAY_CODES.map((_, day) => day).filter(day => !open.includes(WEEKDAY_CODES[day]))
        // Not one known weekday stored (7 closed days): that is an unreadable setting, not a company that never works
        return closed.length < 7 ? closed : [0]
    }

    /** Throws when the read fails: the FAQ handler then shows the fixed fallback instead of guessing. */
    async getBusinessInfo(): Promise<BusinessFacts> {
        const { data, error } = await this.supabase
            .from('configuracoes')
            .select('chave, valor')
            .in('chave', ['empresa_nome', 'empresa_telefone', 'empresa_email', 'horario_inicio', 'horario_fim', 'operating_days', 'faq_items'])
        if (error) throw new Error(`getBusinessInfo: ${error.message}`)

        const raw: Record<string, unknown> = {}
        for (const row of (data ?? []) as { chave: string; valor: unknown }[]) raw[row.chave] = row.valor
        // valor is JSONB: plain text may arrive as '"text"' (same unwrapping as business-config's parseValue)
        const text = (v: unknown): string => {
            const t = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
            return t.length > 1 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).trim() : t
        }

        let items: unknown = raw.faq_items
        if (typeof items === 'string') {
            try { items = JSON.parse(items) } catch { items = [] }
        }
        const faq = (Array.isArray(items) ? items : [])
            .map((i: { question?: unknown; answer?: unknown } | null) => ({ question: text(i?.question), answer: text(i?.answer) }))
            .filter(i => i.question && i.answer)

        const start = formatTime12(text(raw.horario_inicio))
        const end = formatTime12(text(raw.horario_fim))
        const cities = await getServiceAreaCities()
        const phone = text(raw.empresa_telefone)
        // A row that is missing or unreadable adds nothing
        const dayNames = operatingDays(raw.operating_days).map(d => d.charAt(0).toUpperCase() + d.slice(1))
        const times = start && end ? `${start} to ${end}` : ''

        return {
            name: text(raw.empresa_nome),
            // Only a plain 10-digit US number is reformatted; anything else is shown as stored
            phone: normalizePhone(phone) ? formatPhoneUS(phone) : phone,
            email: text(raw.empresa_email),
            hours: dayNames.length && times ? `${dayNames.join(', ')}: ${times}` : times,
            cities: [...cities.nc.map(c => `${c} NC`), ...cities.sc.map(c => `${c} SC`)],
            faq,
        }
    }

    // ═══════════════════════════════════════
    // ACTIONS (escrita)
    // ═══════════════════════════════════════

    async createLead(params: CreateLeadParams, sessionId?: string): Promise<LeadResult> {
        logger.info('createLead', { sessionId: sessionId ?? null })

        // Verificar se já existe
        if (params.phone) {
            // The same row findCustomerByPhone finds: the newest one that is not deleted
            const { data: rows, error: lookupError } = await this.supabase
                .from('clientes')
                .select('id, nome, status')
                .eq('telefone', params.phone)
                .is('deleted_at', null)
                .order('created_at', { ascending: false })
                .limit(1)

            // Not knowing whether the client exists writes no new row
            if (lookupError) {
                logger.error('createLead: phone lookup failed', { code: lookupError.code })
                return { status: 'error', client_id: null, client_name: null, message: 'Lookup failed' }
            }
            const existing = rows?.[0]
            if (existing) {
                return {
                    status: 'existing',
                    client_id: existing.id,
                    client_name: existing.nome,
                    message: 'Client already exists'
                }
            }
        }

        const insertData: Record<string, string | null> = {
            nome: cleanValue(params.name) || 'New Lead',
            telefone: cleanValue(params.phone),
            status: 'lead',
            origem: 'chat_carol',
            session_id_origem: sessionId || null
        }

        if (cleanValue(params.email)) insertData.email = cleanValue(params.email)
        if (cleanValue(params.zip_code)) insertData.zip_code = cleanValue(params.zip_code)
        if (cleanValue(params.address)) insertData.endereco_completo = cleanValue(params.address)
        if (cleanValue(params.notes)) insertData.notas = cleanValue(params.notes)
        if (cleanValue(params.service_interest)) insertData.tipo_servico_padrao = cleanValue(params.service_interest)

        const { data, error } = await this.supabase
            .from('clientes')
            .insert(insertData)
            .select()
            .single()

        if (error) {
            logger.error('createLead error', { code: error.code })
            return { status: 'error', client_id: null, client_name: null, message: 'Could not create the lead.' }
        }

        // No tracking event here: the one Lead conversion is fired by the caller that knows the browser (as for Schedule)

        return {
            status: 'created',
            client_id: data.id,
            client_name: data.nome,
            message: 'Lead created successfully'
        }
    }

    async updateLead(clientId: string, updates: UpdateLeadParams): Promise<UpdateResult> {
        logger.info('updateLead', { clientId, fields: Object.keys(updates) })

        const allowedFields = [
            'nome', 'email', 'zip_code', 'endereco_completo',
            'cidade', 'estado', 'tipo_residencia', 'bedrooms',
            'bathrooms', 'square_feet', 'tipo_servico_padrao',
            'frequencia', 'dia_preferido', 'tem_pets', 'pets_detalhes',
            'status', 'notas', 'canal_preferencia'
        ]

        const filtered: Record<string, string | number | boolean> = {}
        for (const [key, value] of Object.entries(updates)) {
            if (allowedFields.includes(key)) {
                const cleaned = cleanValue(value)
                if (cleaned !== null) {
                    if (key === 'tem_pets') {
                        filtered[key] = String(cleaned).toLowerCase() === 'true' || cleaned === 'yes'
                    } else if (['bedrooms', 'bathrooms', 'square_feet'].includes(key)) {
                        const num = Number(cleaned)
                        if (!isNaN(num)) filtered[key] = num
                    } else {
                        filtered[key] = cleaned
                    }
                }
            }
        }

        // Nothing to write is not 'updated', and a client that does not exist is still 'not_found'
        if (Object.keys(filtered).length === 0) {
            const { data: row } = await this.supabase.from('clientes').select('id').eq('id', clientId).maybeSingle()
            return row
                ? { status: 'no_changes', client_id: clientId, updated_fields: [], message: 'No fields to update' }
                : { status: 'not_found', client_id: clientId, updated_fields: [], message: 'Client not found' }
        }

        const { data: written, error } = await this.supabase
            .from('clientes')
            .update(filtered)
            .eq('id', clientId)
            .select('id')

        if (error) {
            logger.error('updateLead error', { clientId, code: error.code })
            return { status: 'error', client_id: clientId, updated_fields: [], message: error.message }
        }

        // Um update que não acha a linha não é erro para o banco: sem isto responderia 'updated' sem gravar nada
        if (!written?.length) {
            return { status: 'not_found', client_id: clientId, updated_fields: [], message: 'Client not found' }
        }

        return { status: 'updated', client_id: clientId, updated_fields: Object.keys(filtered) }
    }

    /**
     * Adds a line to a text column of the client and keeps what is already there: the current text is read here, in
     * the call that writes it. Nothing on file: the line alone, no leading newline.
     */
    // shortcut: read then write, so two lines for one client in the same instant can lose one; an SQL concat if that ever happens
    private async appendLine(clientId: string, column: 'notas' | 'pets_detalhes', line: string, also: UpdateLeadParams = {}): Promise<UpdateResult> {
        const { data: row, error } = await this.supabase
            .from('clientes')
            .select(column)
            .eq('id', clientId)
            .maybeSingle()

        if (error) {
            logger.error('appendLine: read failed', { clientId, column, code: error.code })
            return { status: 'error', client_id: clientId, updated_fields: [] }
        }
        if (!row) {
            return { status: 'not_found', client_id: clientId, updated_fields: [], message: 'Client not found' }
        }

        const current = (row as Record<string, unknown>)[column]
        return this.updateLead(clientId, { ...also, [column]: [cleanValue(current), cleanValue(line)].filter(Boolean).join('\n') })
    }

    /** Adds a line to the client's notes; the notes on file stay. */
    async appendLeadNote(clientId: string, note: string): Promise<UpdateResult> {
        return this.appendLine(clientId, 'notas', note)
    }

    /** Adds what the customer wrote about pets after what is on file (it may hold an instruction for the team), and marks the client as having pets. */
    async appendPetDetails(clientId: string, details: string): Promise<UpdateResult> {
        return this.appendLine(clientId, 'pets_detalhes', details, { tem_pets: 'true' })
    }

    /**
     * Books a visit. Called only after the customer confirmed (Carol) or by the internal actions route.
     * Order: client and address, not a past date, the limit of 3 future one-off visits, the slot list,
     * the per-IP limit, the insert, a re-check for a visit booked at the same moment (undone when it clashes
     * or cannot be checked). A request for a visit this client already holds returns that visit as `created`.
     */
    async createAppointment(params: CreateAppointmentParams, sessionId?: string): Promise<AppointmentResult> {
        logger.info('createAppointment', { client_id: params.client_id, date: params.date, time: params.time })

        // 1. Verificar se cliente existe e tem endereço
        const { data: client, error: clientError } = await this.supabase
            .from('clientes')
            .select('id, nome, telefone, endereco_completo, cidade, zip_code')
            .eq('id', params.client_id)
            .single()

        if (clientError || !client) {
            return { status: 'error' }
        }

        if (!client.endereco_completo || !client.zip_code) {
            return {
                status: 'missing_address',
                details: {
                    client_name: client.nome,
                    service: params.service_type,
                    date: params.date,
                    time: params.time,
                    duration: params.duration,
                    address: null
                }
            }
        }

        // Uma conversa parada no resumo por dias não agenda o passado
        const today = todayNY()
        if (params.date < today) {
            return { status: 'conflict', available_times: [] }
        }

        const time = normalizeClock(params.time)

        // Um turno que morreu depois do insert deixa a visita gravada sem a conversa saber o id. O mesmo pedido de novo
        // (mesmo cliente, dia e hora) É essa visita: não é conflito nem conta nos limites. Falha na busca = segue normal.
        // Só uma visita avulsa ainda de pé: nunca uma do plano, uma já feita ou uma linha de deslocamento do código antigo.
        const alreadyBooked = async (): Promise<AppointmentResult | null> => {
            if (!time) return null
            const { data: own, error: ownError } = await this.supabase
                .from('agendamentos')
                .select('id')
                .eq('cliente_id', params.client_id)
                .eq('data', params.date)
                .eq('horario_inicio', time)
                .is('recorrencia_id', null)
                .neq('tipo', 'deslocamento')
                .in('status', ['agendado', 'confirmado'])
                .limit(1)
            if (ownError || !own?.[0]) return null
            return {
                status: 'created',
                appointment_id: own[0].id,
                already_booked: true,
                details: {
                    client_name: client.nome,
                    service: params.service_type,
                    date: params.date,
                    time,
                    duration: params.duration,
                    address: client.endereco_completo
                }
            }
        }

        // 2. Limite por cliente: visitas avulsas futuras não canceladas. As do plano (recorrencia_id) não contam:
        //    um cliente semanal tem sempre 3 ou mais.
        let futureVisitsQuery = this.supabase
            .from('agendamentos')
            .select('id', { count: 'exact', head: true })
            .eq('cliente_id', params.client_id)
            .is('recorrencia_id', null)
            .neq('tipo', 'deslocamento') // linhas de deslocamento do código antigo não são visitas
            .not('status', 'in', '("cancelado","reagendado")')
            .gte('data', today)
        // Remarcação: a visita que esta substitui sai logo depois, não conta
        if (params.reschedule_from_id) {
            futureVisitsQuery = futureVisitsQuery.neq('id', params.reschedule_from_id)
        }
        const { count: futureVisits, error: countError } = await futureVisitsQuery

        if (countError) {
            logger.error('createAppointment: future visits count failed', { client_id: params.client_id, code: countError.code })
            return { status: 'error' }
        }
        if ((futureVisits ?? 0) >= MAX_FUTURE_VISITS) {
            return (await alreadyBooked()) ?? { status: 'limit' }
        }

        // 3. Vaga: o horário pedido tem de estar na lista de get_available_slots
        let openTimes: string[]
        try {
            openTimes = (await this.getAvailableSlots(params.date, params.duration)).slots.map(s => s.time)
        } catch {
            return { status: 'error' } // getAvailableSlots já registrou o erro
        }
        if (!time || !openTimes.includes(time)) {
            return (await alreadyBooked()) ?? { status: 'conflict', available_times: openTimes }
        }

        // A move keeps what the admin set on the old visit and the chat never holds: price (with the add-on value and
        // the discount the final price is computed from), team, notes, contact channel.
        // Only from a visit of this same client; a read that fails writes nothing.
        let kept: {
            valor?: number | null; valor_addons?: number | null; desconto_percentual?: number | null
            canal_preferencia?: string | null; equipe_id?: string | null; notas?: string | null
        } = {}
        if (params.reschedule_from_id) {
            const { data: old, error: oldError } = await this.supabase
                .from('agendamentos')
                .select('valor, valor_addons, desconto_percentual, canal_preferencia, equipe_id, notas')
                .eq('id', params.reschedule_from_id)
                .eq('cliente_id', params.client_id)
                .limit(1)
            if (oldError) {
                logger.error('createAppointment: the visit being moved could not be read', { client_id: params.client_id, code: oldError.code })
                return { status: 'error' }
            }
            kept = old?.[0] ?? {}
        }

        // 4. Limite por IP. checkRateLimit conta sempre, por isso fica colado no insert:
        //    uma tentativa recusada acima (limite, conflito) não gasta as 3 do cliente.
        const ip = params.client_ip
        if (ip && ip !== 'unknown' && !checkRateLimit(ip, RATE_LIMITS.booking)) {
            return { status: 'limit' }
        }

        // 5. Criar agendamento
        const [hours, minutes] = time.split(':').map(Number)
        const startMinutes = hours * 60 + minutes
        const endMinutes = startMinutes + params.duration
        const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`

        const { data: appointment, error } = await this.supabase
            .from('agendamentos')
            .insert({
                cliente_id: params.client_id,
                tipo: cleanValue(params.service_type) || 'regular',
                data: params.date,
                horario_inicio: time,
                horario_fim_estimado: endTime,
                duracao_minutos: params.duration,
                status: 'agendado',
                origem: 'chat_carol',
                notas: cleanValue(params.notes) ?? kept.notas ?? null,
                addons: params.addons && params.addons.length > 0 ? params.addons : [],
                equipe_id: params.equipe_id ?? kept.equipe_id ?? null,
                // Unset on the old visit: the column keeps its default
                ...(kept.valor != null ? { valor: kept.valor } : {}),
                ...(kept.valor_addons != null ? { valor_addons: kept.valor_addons } : {}),
                ...(kept.desconto_percentual != null ? { desconto_percentual: kept.desconto_percentual } : {}),
                ...(kept.canal_preferencia != null ? { canal_preferencia: kept.canal_preferencia } : {}),
            })
            .select()
            .single()

        if (error || !appointment) {
            logger.error('createAppointment: insert failed', { client_id: params.client_id, date: params.date, time, code: error?.code })
            return { status: 'error' }
        }

        // 6. Reconferir depois do insert (corrida): outra visita do mesmo dia que se sobrepõe desfaz a nossa
        const { data: sameDay, error: recheckError } = await this.supabase
            .from('agendamentos')
            .select('id, horario_inicio, duracao_minutos')
            .eq('data', params.date)
            .neq('tipo', 'deslocamento')
            .not('status', 'in', '("cancelado","reagendado")')
            .neq('id', appointment.id)

        const clash = sameDay?.some((apt: { horario_inicio: string; duracao_minutos: number | null }) => {
            const aptParts = apt.horario_inicio.split(':').map(Number)
            const aptStartMin = aptParts[0] * 60 + aptParts[1]
            const aptEndMin = aptStartMin + (apt.duracao_minutos || 180)
            return (startMinutes < aptEndMin) && (endMinutes > aptStartMin)
        })

        // Sem conseguir conferir também desfaz: nunca 'created' sobre uma corrida não verificada
        if (recheckError || clash) {
            const { error: undoError } = await this.supabase.from('agendamentos').delete().eq('id', appointment.id)
            if (undoError) {
                // A visita ficou gravada em cima de outra: nunca dizer 'created'; alguém precisa olhar
                logger.error('createAppointment: clash after insert and the undo failed', {
                    appointmentId: appointment.id, date: params.date, time, code: undoError.code, recheckCode: recheckError?.code
                })
                return { status: 'error' }
            }
            if (recheckError) {
                logger.error('createAppointment: race re-check failed, visit undone', {
                    appointmentId: appointment.id, date: params.date, time, code: recheckError.code
                })
                return { status: 'error' }
            }
            logger.warn('createAppointment: post-insert conflict detected, rolled back', {
                appointmentId: appointment.id, date: params.date, time
            })
            // Quando os dois desfazem um ao outro o horário volta a aparecer livre: não oferecer de volta o que acabou de falhar
            const stillOpen = await this.getAvailableSlots(params.date, params.duration)
                .then(r => r.slots.map(s => s.time), () => openTimes)
            return { status: 'conflict', available_times: stillOpen.filter(t => t !== time) }
        }

        // 7. Log da ação
        if (sessionId) {
            await this.supabase.from('action_logs').insert({
                session_id: sessionId,
                action_type: 'create_appointment',
                params: { client_id: params.client_id, date: params.date, time },
                result: { appointment_id: appointment.id }
            })
        }

        return {
            status: 'created',
            appointment_id: appointment.id,
            details: {
                client_name: client.nome,
                service: params.service_type,
                date: params.date,
                time,
                duration: params.duration,
                address: client.endereco_completo
            }
        }
    }

    /**
     * Cancels a visit of THIS client: the id alone is never enough. Only a visit still ahead (agendado/confirmado,
     * later today or after) is cancelled; anything else is `not_found` and nothing changes. A database error throws.
     */
    async cancelAppointment(appointmentId: string, clienteId: string, reason: string): Promise<CancelResult> {
        logger.info('cancelAppointment', { appointmentId, clienteId })

        const today = todayNY()
        const { data, error } = await this.supabase
            .from('agendamentos')
            .update({
                status: 'cancelado',
                motivo_cancelamento: cleanValue(reason) || 'Cancelled via chat'
            })
            .eq('id', appointmentId)
            .eq('cliente_id', clienteId)
            .in('status', ['agendado', 'confirmado'])
            .gte('data', today)
            .or(stillAhead(today))
            .select('id')

        if (error) {
            logger.error('cancelAppointment failed', { appointmentId, clienteId, code: error.code })
            throw new Error('cancelAppointment failed')
        }

        return { status: data && data.length > 0 ? 'cancelled' : 'not_found' }
    }

    async confirmAppointment(appointmentId: string): Promise<{ status: string; appointment_id: string }> {
        const { error } = await this.supabase
            .from('agendamentos')
            .update({ status: 'confirmado' })
            .eq('id', appointmentId)

        if (error) {
            return { status: 'error', appointment_id: appointmentId }
        }
        return { status: 'confirmed', appointment_id: appointmentId }
    }

    async scheduleCallback(params: CallbackParams, sessionId?: string): Promise<CallbackResult> {
        logger.info('scheduleCallback', { clientId: params.client_id ?? null, sessionId: sessionId ?? null })

        const { data, error } = await this.supabase
            .from('callbacks')
            .insert({
                cliente_id: params.client_id || null,
                session_id: sessionId || null,
                telefone: cleanValue(params.phone),
                horario_preferido: cleanValue(params.preferred_time),
                notas: cleanValue(params.notes),
                status: 'pending'
            })
            .select()
            .single()

        if (error) {
            logger.error('scheduleCallback error', { code: error.code })
            return { status: 'error', message: error.message }
        }

        return {
            status: 'scheduled',
            callback_id: data.id,
            message: 'Callback scheduled. Team will contact soon!'
        }
    }

    /**
     * Texts a 6-digit code to the phone and returns only its hash and expiry. `sent: false` when the phone already
     * got 3 codes this hour, when 30 were texted this hour to everyone together, or the SMS could not be sent
     * (Twilio not configured, or failed). The code and the phone are never logged.
     */
    async sendVerificationCode(phone: string, sessionId: string): Promise<{ sent: boolean; codeHash?: string; expiresAt?: string }> {
        const digits = normalizePhone(phone)
        // The limit of everyone is looked at first and counted last: a phone refused by it keeps its own 3 codes,
        // and a phone over its own limit does not use up the limit of everyone.
        const refused = !digits ? 'invalid_number'
            : isRateLimited(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal) ? 'global_limit'
            : !checkRateLimit(digits, RATE_LIMITS.smsCode) ? 'rate_limit'
            : !checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal) ? 'global_limit'
            : null
        if (!digits || refused) {
            logger.warn('sendVerificationCode: refused', { sessionId, reason: refused })
            return { sent: false }
        }

        const code = String(randomInt(100000, 1000000))
        let delivered = false
        try {
            delivered = (await sendSMS(digits, `Chesque Premium Cleaning: your verification code is ${code}. It expires in 10 minutes.`)).success
        } catch {
            // answered below
        }
        if (!delivered) {
            logger.warn('sendVerificationCode: refused', { sessionId, reason: 'sms_failed' })
            return { sent: false }
        }

        return {
            sent: true,
            codeHash: hashVerificationCode(code, sessionId),
            expiresAt: new Date(Date.now() + VERIFY_CODE_TTL_MS).toISOString(),
        }
    }

    // ═══════════════════════════════════════
    // SESSION (memória persistente)
    // ═══════════════════════════════════════

    async getSession(sessionId: string): Promise<SessionContext> {
        const { data } = await this.supabase
            .from('chat_sessions')
            .select('contexto')
            .eq('id', sessionId)
            .single()

        if (data?.contexto && data.contexto.state) {
            return data.contexto as SessionContext
        }

        // Contexto padrão para nova sessão
        return this.getDefaultContext()
    }

    getDefaultContext(): SessionContext {
        return {
            state: 'GREETING',
            previousState: null,
            cliente_id: null,
            cliente_nome: null,
            cliente_telefone: null,
            cliente_endereco: null,
            cliente_zip: null,
            cliente_email: null,
            is_returning: false,
            pending_cliente_id: null,
            verify_code_hash: null,
            verify_expires_at: null,
            verify_attempts: 0,
            verify_sends: 0,
            phone_verified: false,
            service_type: null,
            selected_date: null,
            selected_time: null,
            duration_minutes: null,
            available_slots: null,
            target_appointment_id: null,
            reschedule_from_id: null,
            appointments: null,
            booking_confirmed: false,
            booking_id: null,
            retry_count: 0,
            last_error: null,
            pets_info: null,
            allergy_info: null,
            intent_flow: null,
            intent_retry_count: 0,
            faq_question: null,
            update_request: null,
            _callback_retries: 0,
            _guardrail_retries: 0,
            selected_addons: null,
        }
    }

    async updateSession(sessionId: string, context: SessionContext): Promise<void> {
        const now = new Date().toISOString()
        // Store last_activity in context for optimistic locking
        context._last_activity = now

        const { error } = await this.supabase
            .from('chat_sessions')
            .upsert({
                id: sessionId,
                contexto: context,
                last_activity: now,
                status: 'active',
                cliente_id: context.cliente_id || null
            })

        if (error) {
            logger.error('updateSession error', { sessionId, code: error.code })
            // The caller must know: a count that was not stored is a count that does not exist.
            // The code only: Postgres quotes the row in its message.
            throw Object.assign(new Error('updateSession failed'), { code: error.code })
        }
    }

    async saveMessage(
        sessionId: string,
        role: 'user' | 'assistant',
        content: string,
        meta?: { state?: string; previousState?: string | null; execution_logs?: string }
    ): Promise<void> {
        await this.supabase
            .from('mensagens_chat')
            .insert({
                session_id: sessionId,
                role,
                content,
                source: 'website',
                intent_detected: meta?.state || null,
                execution_logs: meta?.execution_logs || null
            })
    }
}
