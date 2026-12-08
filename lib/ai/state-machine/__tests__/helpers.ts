// lib/ai/state-machine/__tests__/helpers.ts
// Mock factories shared by the flow tests: the real engine and handlers, services mocked at the boundary.
// Replies are the real ones (REPLIES); the "model" only answers what no parser can read.

import { CarolStateMachine } from '../engine'
import { registerAllHandlers } from '../handlers/index'
import { REPLIES } from '@/lib/ai/replies'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '@/lib/ai/llm'
import type { SessionContext } from '../types'
import { getDurationForService, hashVerificationCode } from '../validators'

/** The code the mocked SMS "texts": an existing customer types it at VERIFY_PHONE. */
export const SMS_CODE = '123456'

export function makeContext(overrides: Partial<SessionContext> = {}): SessionContext {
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
    service_type: null,
    selected_addons: null,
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
    pending_cliente_id: null,
    verify_code_hash: null,
    verify_expires_at: null,
    verify_attempts: 0,
    verify_sends: 0,
    phone_verified: false,
    ...overrides,
  }
}

/** Services with an in-memory session (as Supabase would keep it). Every other method is a bare jest.fn(). */
export function buildMockServices(initial: SessionContext = makeContext()): jest.Mocked<CarolServices> {
  // Stamped like the real updateSession does on every write (pass `_last_activity: undefined` for a row without it)
  const stamp = () => new Date().toISOString()
  let stored: SessionContext = { _last_activity: stamp(), ...initial }
  return {
    getSession: jest.fn(async () => ({ ...stored })),
    getDefaultContext: jest.fn(() => makeContext()),
    updateSession: jest.fn(async (_id: string, ctx: SessionContext) => { ctx._last_activity = stamp(); stored = { ...ctx } }),
    saveMessage: jest.fn(async () => undefined),
    findCustomerByPhone: jest.fn(),
    // No SMS: the "texted" code is always SMS_CODE, good for 10 minutes
    sendVerificationCode: jest.fn(async (_phone: string, sessionId: string) => ({
      sent: true, codeHash: hashVerificationCode(SMS_CODE, sessionId), expiresAt: new Date(Date.now() + 600_000).toISOString(),
    })),
    getClientHistory: jest.fn(),
    getAddons: jest.fn(async () => []),
    getServiceDuration: jest.fn(async (type: string) => getDurationForService(type)), // nothing stored: the fixed table
    getClosedWeekdays: jest.fn(async () => [0]), // Sunday only: what the service answers when no operating days are stored
    getAvailableSlots: jest.fn(),
    getAvailableSlotsMultiDay: jest.fn(),
    checkZipCoverage: jest.fn(),
    getBusinessInfo: jest.fn(),
    createLead: jest.fn(),
    updateLead: jest.fn(),
    appendLeadNote: jest.fn(),
    appendPetDetails: jest.fn(),
    createAppointment: jest.fn(),
    cancelAppointment: jest.fn(),
    confirmAppointment: jest.fn(),
    scheduleCallback: jest.fn(),
  } as unknown as jest.Mocked<CarolServices>
}

/**
 * `generate` is the real deterministic one. `extract` answers from `extracts` (by kind) and null otherwise;
 * `classifyIntent` says 'unknown' unless a test sets it.
 */
export function buildMockLlm(extracts: Record<string, unknown> = {}): jest.Mocked<CarolLLM> {
  return {
    generate: jest.fn(async (key: keyof typeof REPLIES, data: unknown) => (REPLIES[key] as (d: unknown) => string)(data)),
    extract: jest.fn(async (kind: string) => extracts[kind] ?? null),
    classifyIntent: jest.fn(async () => 'unknown'),
    generateFaq: jest.fn(),
  } as unknown as jest.Mocked<CarolLLM>
}

/** "Yes, that is my number" from an EXISTING customer, then the texted code. Returns Carol's reply to the code. */
export async function confirmPhoneWithCode(say: (message: string) => Promise<string>): Promise<string> {
  await say('yes')
  return say(SMS_CODE)
}

/** The real engine with every handler registered. `say` sends one customer message and returns Carol's reply. */
export function startConversation(services: jest.Mocked<CarolServices>, llm: jest.Mocked<CarolLLM>, sessionId: string) {
  const engine = new CarolStateMachine(services, llm)
  registerAllHandlers(engine)
  return {
    say: async (message: string, ip?: string) =>
      (await engine.process(message, sessionId, ip ? { clientIp: ip } : undefined)).response,
    /** The whole turn result: what is logged, and what the route answers from. */
    turn: (message: string) => engine.process(message, sessionId),
    /** The session as last persisted. */
    context: (): SessionContext => (services.updateSession as jest.Mock).mock.calls.at(-1)?.[1],
  }
}
