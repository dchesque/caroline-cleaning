import { z } from 'zod'
import { timingSafeEqual } from 'crypto'
import { normalizePhone } from '@/lib/formatters'
import type { TrackingEventName } from '@/lib/tracking/types'
import type { LeadContext } from '@/types/lead-chat'

// These strings are stored in the session's JSONB: Postgres refuses \u0000 and an unpaired surrogate, and a
// session that cannot be written cannot count anything. A chat message may have line breaks and tabs; nothing else may.
const NO_CONTROL = /[\u0000-\u001F]|\p{Cs}/u
const NO_CONTROL_BUT_BREAKS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]|\p{Cs}/u
const plain = (max: number) => z.string().max(max).refine(v => !NO_CONTROL.test(v))

export const BrowserContextSchema = z.object({
    fbc: plain(500).optional(),
    fbp: plain(500).optional(),
    userAgent: plain(1000).optional(),
    eventSourceUrl: plain(2000).optional(),
    referrer: plain(2000).optional(),
}).optional()

export const ChatRequestSchema = z.object({
    message: z.string().min(1).max(2000).refine(v => !NO_CONTROL_BUT_BREAKS.test(v)),
    sessionId: z.string().min(1).max(100).refine(v => !NO_CONTROL.test(v)).optional(),
    browserContext: BrowserContextSchema,
})

export const ContactRequestSchema = z.object({
    nome: z.string().min(1).max(200),
    telefone: z
        .string()
        .max(30)
        .transform((v, ctx) => {
            const phone = normalizePhone(v)
            if (!phone) {
                ctx.addIssue({ code: 'custom', message: 'Please enter a valid 10-digit phone number' })
                return z.NEVER
            }
            return phone
        }),
    cidade: z.string().max(100).optional(),
    mensagem: z.string().max(500).optional(),
})

const CarolQueryType = z.enum([
    'client_info',
    'client_history',
    'available_slots',
    'service_pricing',
    'service_areas',
    'business_info',
])

export const CarolQuerySchema = z.object({
    type: CarolQueryType,
    params: z.record(z.string(), z.unknown()).optional().default({}),
})

const CarolActionType = z.enum([
    'create_lead',
    'update_lead',
    'create_appointment',
    'confirm_appointment',
    'cancel_appointment',
    'send_quote',
    'schedule_callback',
])

export const CarolActionsSchema = z.object({
    action: CarolActionType,
    session_id: z.string().min(1).max(100),
    params: z.record(z.string(), z.unknown()).optional().default({}),
})

// The ten literals are tied to TrackingEventName by `satisfies`; the exhaustive check below catches a missing one.
const TRACKING_EVENT_NAMES = [
    'PageView', 'InitiateChat', 'Lead', 'CompleteRegistration', 'Schedule',
    'Contact', 'ClickToCall', 'ClickToWhatsApp', 'ViewContent', 'Search',
] as const satisfies readonly TrackingEventName[]
type _AllEventNamesListed = TrackingEventName extends (typeof TRACKING_EVENT_NAMES)[number] ? true : never
const _allEventNamesListed: _AllEventNamesListed = true
void _allEventNamesListed

export const TrackingEventSchema = z.object({
    event_name: z.enum(TRACKING_EVENT_NAMES),
    event_id: z.string().min(1).max(100),
    event_time: z.number().int().positive().optional(),
    event_source_url: z.string().max(2000).optional(),
    action_source: z.string().max(50).optional(),
    user_data: z.record(z.string(), z.unknown()).optional(),
    custom_data: z.record(z.string(), z.unknown()).optional(),
})

const leadText = z.string().max(200).nullable().optional()
const leadCount = z.number().int().min(0).max(100)

// Bounds only: values are client-supplied and must be revalidated before they are persisted.
export const LeadContextSchema = z.object({
    name: leadText,
    phone: leadText,
    zip: leadText,
    address: leadText,
    leadId: z.guid().nullable().optional(), // written to chat_logs.cliente_id, a UUID column
    zipConfirmed: z.boolean().optional(),
    leadSaved: z.boolean().optional(),
    askedClosingQuestion: z.boolean().optional(),
    shouldCloseChat: z.boolean().optional(),
    zipRejectedCount: leadCount.optional(),
    offTopicCount: leadCount.optional(),
    postSaveInteractionCount: leadCount.optional(),
    attempts: z.object({ name: leadCount, phone: leadCount, zip: leadCount, address: leadCount }).optional(),
}) satisfies z.ZodType<Partial<LeadContext>>
// `satisfies Partial<…>` alone accepts a forgotten field, so also require every key.
type _AllLeadFieldsListed = keyof LeadContext extends keyof z.infer<typeof LeadContextSchema> ? true : never
const _allLeadFieldsListed: _AllLeadFieldsListed = true
void _allLeadFieldsListed

/** True when the Authorization header is exactly `Bearer <secret>` (constant-time). False when the secret is not set. */
export function hasBearer(request: Request, secret: string | undefined): boolean {
    if (!secret) return false
    const given = Buffer.from(request.headers.get('authorization') ?? '')
    const expected = Buffer.from(`Bearer ${secret}`)
    // Byte lengths, not string lengths: timingSafeEqual throws when the buffers differ in size.
    return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function parseJson<T>(
    request: Request,
    schema: z.ZodType<T>,
    maxBytes = 10_000,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
    const ct = request.headers.get('content-type') ?? ''
    if (!ct.includes('application/json')) {
        return { ok: false, status: 415, error: 'Content-Type must be application/json' }
    }
    const text = await request.text()
    if (text.length > maxBytes) {
        return { ok: false, status: 413, error: 'Request body too large' }
    }
    let body: unknown
    try {
        body = JSON.parse(text)
    } catch {
        return { ok: false, status: 400, error: 'Invalid JSON' }
    }
    const result = schema.safeParse(body)
    if (!result.success) {
        return { ok: false, status: 400, error: 'Invalid request shape' }
    }
    return { ok: true, data: result.data }
}
