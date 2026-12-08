// lib/ai/state-machine/__tests__/helpers.ts
// Mock factories shared by the flow tests: the real engine and handlers, services mocked at the boundary.
// Replies are the real ones (REPLIES); the "model" only answers what no parser can read.

import { CarolStateMachine } from '../engine'
import { registerAllHandlers } from '../handlers/index'
import { REPLIES } from '@/lib/ai/replies'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '@/lib/ai/llm'
import type { SessionContext } from '../types'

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
    appointments: null,
    booking_confirmed: false,
    booking_id: null,
    canal_preferencia: null,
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
    ...overrides,
  }
}

/** Services with an in-memory session (as Supabase would keep it). Every other method is a bare jest.fn(). */
export function buildMockServices(initial: SessionContext = makeContext()): jest.Mocked<CarolServices> {
  let stored: SessionContext = { ...initial }
  return {
    getSession: jest.fn(async () => ({ ...stored })),
    getDefaultContext: jest.fn(() => makeContext()),
    updateSession: jest.fn(async (_id: string, ctx: SessionContext) => { stored = { ...ctx } }),
    saveMessage: jest.fn(async () => undefined),
    findCustomerByPhone: jest.fn(),
    getClientHistory: jest.fn(),
    getAddons: jest.fn(async () => []),
    getAvailableSlots: jest.fn(),
    getAvailableSlotsMultiDay: jest.fn(),
    checkZipCoverage: jest.fn(),
    getServicePricing: jest.fn(),
    getBusinessInfo: jest.fn(),
    getSystemConfig: jest.fn(),
    createLead: jest.fn(),
    updateLead: jest.fn(),
    createAppointment: jest.fn(),
    cancelAppointment: jest.fn(),
    confirmAppointment: jest.fn(),
    updateAppointmentPreference: jest.fn(),
    scheduleCallback: jest.fn(),
    getHistory: jest.fn(),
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

/** The real engine with every handler registered. `say` sends one customer message and returns Carol's reply. */
export function startConversation(services: jest.Mocked<CarolServices>, llm: jest.Mocked<CarolLLM>, sessionId: string) {
  const engine = new CarolStateMachine(services, llm)
  registerAllHandlers(engine)
  return {
    say: async (message: string, ip?: string) =>
      (await engine.process(message, sessionId, ip ? { clientIp: ip } : undefined)).response,
    /** The session as last persisted. */
    context: (): SessionContext => (services.updateSession as jest.Mock).mock.calls.at(-1)?.[1],
  }
}
