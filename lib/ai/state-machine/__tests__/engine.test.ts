// lib/ai/state-machine/__tests__/engine.test.ts
// Unit tests for the CarolStateMachine engine

import { CarolStateMachine, MAX_AUTO_TRANSITIONS, TECHNICAL_ISSUE } from '../engine'
import type { SessionContext } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '@/lib/ai/llm'

// ─────────────────────────────────────────────────────────────
// Mock helpers
// ─────────────────────────────────────────────────────────────

function makeDefaultContext(overrides: Partial<SessionContext> = {}): SessionContext {
  return {
    state: 'GREETING',
    previousState: null,
    language: 'en',
    cliente_id: null,
    cliente_nome: null,
    cliente_telefone: null,
    cliente_endereco: null,
    cliente_zip: null,
    cliente_email: null,
    is_returning: false,
    service_type: null,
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
    ...overrides,
  }
}

function makeServices(contextOverride?: Partial<SessionContext>): jest.Mocked<CarolServices> {
  const context = makeDefaultContext(contextOverride)
  return {
    getSession: jest.fn().mockResolvedValue(context),
    getDefaultContext: jest.fn().mockReturnValue(makeDefaultContext()),
    updateSession: jest.fn().mockResolvedValue(undefined),
    saveMessage: jest.fn().mockResolvedValue(undefined),
    findCustomerByPhone: jest.fn(),
    getClientHistory: jest.fn(),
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
    scheduleCallback: jest.fn(),
    getHistory: jest.fn(),
  } as unknown as jest.Mocked<CarolServices>
}

function makeLlm(): jest.Mocked<CarolLLM> {
  return {
    extract: jest.fn(),
    classifyIntent: jest.fn(),
    generate: jest.fn().mockResolvedValue('LLM response'),
    generateFaq: jest.fn(),
  } as unknown as jest.Mocked<CarolLLM>
}

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe('CarolStateMachine', () => {
  describe('process() — basic flow', () => {
    it('loads session context and executes the registered handler', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      const handler = jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Hello! What is your phone number?',
      })
      engine.registerHandler('GREETING', handler)

      const result = await engine.process('hi', 'session-1')

      expect(services.getSession).toHaveBeenCalledWith('session-1')
      expect(handler).toHaveBeenCalledTimes(1)
      expect(result.response).toBe('Hello! What is your phone number?')
      expect(result.state).toBe('COLLECT_PHONE')
    })

    it('persists the updated context after processing', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Hi there!',
        contextUpdates: { cliente_nome: 'Test User' },
      }))

      await engine.process('oi', 'session-2')

      expect(services.updateSession).toHaveBeenCalledTimes(1)
      const [sessionId, savedContext] = (services.updateSession as jest.Mock).mock.calls[0]
      expect(sessionId).toBe('session-2')
      expect(savedContext.cliente_nome).toBe('Test User')
      expect(savedContext.state).toBe('COLLECT_PHONE')
    })

    it('saves both user and assistant messages', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Please share your phone number.',
      }))

      await engine.process('hi', 'session-3')

      expect(services.saveMessage).toHaveBeenCalledTimes(2)
      const calls = (services.saveMessage as jest.Mock).mock.calls
      const roles = calls.map((c: any[]) => c[1])
      expect(roles).toContain('user')
      expect(roles).toContain('assistant')
    })

    it('initialises context with defaults when session has no state', async () => {
      const services = makeServices()
      // Return a context with no state set, simulating a brand-new session
      ;(services.getSession as jest.Mock).mockResolvedValue({})
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      const handler = jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Welcome!',
      })
      engine.registerHandler('GREETING', handler)

      const result = await engine.process('hi', 'new-session')

      // Handler was called — engine found the GREETING state from defaults
      expect(handler).toHaveBeenCalledTimes(1)
      expect(result.state).toBe('COLLECT_PHONE')
    })
  })

  describe('process() — context updates and state tracking', () => {
    it('merges contextUpdates into the context', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Hi!',
        contextUpdates: { cliente_telefone: '7045551234' },
      }))

      await engine.process('hi', 'session-ctx')

      const savedContext = (services.updateSession as jest.Mock).mock.calls[0][1]
      expect(savedContext.cliente_telefone).toBe('7045551234')
    })

    it('sets previousState correctly after a transition', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Phone?',
      }))

      await engine.process('hi', 'session-prev')

      const savedContext = (services.updateSession as jest.Mock).mock.calls[0][1]
      expect(savedContext.previousState).toBe('GREETING')
      expect(savedContext.state).toBe('COLLECT_PHONE')
    })

    it('resets retry_count to 0 when state changes', async () => {
      const services = makeServices({ state: 'COLLECT_PHONE', retry_count: 2 })
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      // Handler transitions to a different state
      engine.registerHandler('COLLECT_PHONE', jest.fn().mockResolvedValue({
        nextState: 'CONFIRM_PHONE',
        response: 'Confirm?',
      }))

      await engine.process('7045551234', 'session-retry')

      const savedContext = (services.updateSession as jest.Mock).mock.calls[0][1]
      expect(savedContext.retry_count).toBe(0)
    })

    it('does NOT reset retry_count when state stays the same', async () => {
      const services = makeServices({ state: 'COLLECT_PHONE', retry_count: 1 })
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      // Handler stays in the same state
      engine.registerHandler('COLLECT_PHONE', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Invalid phone, try again.',
      }))

      await engine.process('not a phone', 'session-noretry')

      const savedContext = (services.updateSession as jest.Mock).mock.calls[0][1]
      // retry_count is not reset because state did not change
      expect(savedContext.retry_count).toBe(1)
    })
  })

  describe('process() — silent auto-transitions', () => {
    it('chains two silent transitions and accumulates responses', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      // GREETING → silent → LOOKUP_CUSTOMER → non-silent → COLLECT_PHONE
      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER',
        response: '',
        silent: true,
      }))

      engine.registerHandler('LOOKUP_CUSTOMER', jest.fn().mockResolvedValue({
        nextState: 'NEW_CUSTOMER_NAME',
        response: 'What is your name?',
        silent: false,
      }))

      const result = await engine.process('hi', 'session-silent')

      expect(result.response).toBe('What is your name?')
      expect(result.state).toBe('NEW_CUSTOMER_NAME')
    })

    it('accumulates non-empty responses across silent chain with newlines', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER',
        response: 'Checking your account…',
        silent: true,
      }))

      engine.registerHandler('LOOKUP_CUSTOMER', jest.fn().mockResolvedValue({
        nextState: 'NEW_CUSTOMER_NAME',
        response: 'What is your name?',
      }))

      const result = await engine.process('hi', 'session-accum')

      expect(result.response).toBe('Checking your account…\n\nWhat is your name?')
    })

    it('passes empty string as message to silent-transition handlers', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      const silentHandler = jest.fn().mockResolvedValue({
        nextState: 'NEW_CUSTOMER_NAME',
        response: 'Name?',
      })

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER',
        response: '',
        silent: true,
      }))

      engine.registerHandler('LOOKUP_CUSTOMER', silentHandler)

      await engine.process('hi', 'session-empty-msg')

      // The silent handler should receive '' as message
      const [messageArg] = silentHandler.mock.calls[0]
      expect(messageArg).toBe('')
    })
  })

  describe('process() — MAX_AUTO_TRANSITIONS guard', () => {
    it('breaks the silent chain after MAX_AUTO_TRANSITIONS iterations and does not loop forever', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      // Every handler silently transitions to the next, creating an infinite loop.
      // We register handlers for all states in the cycle.
      const silentHandler = jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER',
        response: '',
        silent: true,
      })

      engine.registerHandler('GREETING', silentHandler)
      engine.registerHandler('LOOKUP_CUSTOMER', silentHandler)

      // Should resolve without infinite recursion
      const result = await engine.process('hi', 'session-maxloop')

      // 1 initial + up to MAX_AUTO_TRANSITIONS auto-transitions
      expect(silentHandler.mock.calls.length).toBeLessThanOrEqual(MAX_AUTO_TRANSITIONS + 1)
      expect(result.response).toBe(TECHNICAL_ISSUE)
      expect(result.state).toBe('LOOKUP_CUSTOMER')
    })
  })

  describe('process() — error handling', () => {
    it('returns a fallback message when no handler is registered for the current state', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)
      // No handler registered for GREETING

      const result = await engine.process('hi', 'session-no-handler')

      expect(result.response).toBe(TECHNICAL_ISSUE)
      expect(result.state).toBe('GREETING')
    })

    it('returns a fallback message when a handler throws an error', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockRejectedValue(new Error('DB exploded')))

      const result = await engine.process('hi', 'session-throw')

      expect(result.response).toBe(TECHNICAL_ISSUE)
      expect(result.state).toBe('GREETING')
    })

    it('continues after a silent handler throws, breaking the chain gracefully', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER',
        response: 'Checking…',
        silent: true,
      }))

      // The silent handler throws
      engine.registerHandler('LOOKUP_CUSTOMER', jest.fn().mockRejectedValue(new Error('Timeout')))

      const result = await engine.process('hi', 'session-silent-throw')

      // Earlier replies are kept, followed by the technical-issue reply
      expect(result.response).toBe(`Checking…

${TECHNICAL_ISSUE}`)
      // Saved state is the failing handler's, so the next message repeats it
      expect(result.state).toBe('LOOKUP_CUSTOMER')
    })

    it('never returns an empty response when a chained handler throws', async () => {
      const services = makeServices()
      const engine = new CarolStateMachine(services, makeLlm())
      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'LOOKUP_CUSTOMER', response: '', silent: true,
      }))
      engine.registerHandler('LOOKUP_CUSTOMER', jest.fn().mockRejectedValue(new Error('boom')))

      const result = await engine.process('hi', 'session-chain-throw')

      expect(result.response).toContain(TECHNICAL_ISSUE)
      expect(result.state).toBe('LOOKUP_CUSTOMER')
      expect((services.updateSession as jest.Mock).mock.calls[0][1].state).toBe('LOOKUP_CUSTOMER')
    })

    it('replaces an empty reply from a non-silent handler with TECHNICAL_ISSUE', async () => {
      const services = makeServices()
      const engine = new CarolStateMachine(services, makeLlm())
      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({ nextState: 'COLLECT_PHONE', response: '  ' }))

      const result = await engine.process('hi', 'session-empty')

      expect(result.response).toBe(TECHNICAL_ISSUE)
      const assistant = (services.saveMessage as jest.Mock).mock.calls.find((c: any[]) => c[1] === 'assistant')
      expect(assistant[2]).toBe(TECHNICAL_ISSUE)
    })

    it('persists the session when the first handler throws', async () => {
      const services = makeServices()
      const engine = new CarolStateMachine(services, makeLlm())
      engine.registerHandler('GREETING', jest.fn().mockRejectedValue(new Error('oops')))

      await engine.process('hi', 'session-persist-on-error')

      expect((services.updateSession as jest.Mock).mock.calls[0][1].state).toBe('GREETING')
    })

    it('still returns a response when updateSession fails', async () => {
      const services = makeServices()
      ;(services.updateSession as jest.Mock).mockRejectedValue(new Error('Supabase down'))
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({
        nextState: 'COLLECT_PHONE',
        response: 'Hi!',
      }))

      const result = await engine.process('hi', 'session-update-fail')

      // Despite persist failure, process should still resolve
      expect(result.response).toBe('Hi!')
      expect(result.state).toBe('COLLECT_PHONE')
    })
  })

  describe('registerHandler', () => {
    it('overwrites an existing handler when registered twice for the same state', async () => {
      const services = makeServices()
      const llm = makeLlm()
      const engine = new CarolStateMachine(services, llm)

      const firstHandler = jest.fn().mockResolvedValue({ nextState: 'COLLECT_PHONE', response: 'First' })
      const secondHandler = jest.fn().mockResolvedValue({ nextState: 'COLLECT_PHONE', response: 'Second' })

      engine.registerHandler('GREETING', firstHandler)
      engine.registerHandler('GREETING', secondHandler)

      const result = await engine.process('hi', 'session-overwrite')

      expect(firstHandler).not.toHaveBeenCalled()
      expect(secondHandler).toHaveBeenCalledTimes(1)
      expect(result.response).toBe('Second')
    })
  })

  describe('process() — per-session ordering', () => {
    function slowEngine(order: string[], delays: Record<string, number>) {
      const services = makeServices()
      const engine = new CarolStateMachine(services, makeLlm())
      engine.registerHandler('GREETING', async (msg: string) => {
        order.push(`start${msg}`)
        await new Promise((r) => setTimeout(r, delays[msg] ?? 0))
        order.push(`end${msg}`)
        return { nextState: 'GREETING', response: `r${msg}` }
      })
      return engine
    }

    it('processes two messages of the same session one after the other', async () => {
      const order: string[] = []
      const engine = slowEngine(order, { '1': 30 })
      await Promise.all([engine.process('1', 'same'), engine.process('2', 'same')])
      expect(order).toEqual(['start1', 'end1', 'start2', 'end2'])
    })

    it('different sessions do not wait for each other', async () => {
      const order: string[] = []
      const engine = slowEngine(order, { '1': 30 })
      await Promise.all([engine.process('1', 'a'), engine.process('2', 'b')])
      expect(order).toEqual(['start1', 'start2', 'end2', 'end1'])
    })

    it('a rejected turn does not block the next message of the session', async () => {
      const services = makeServices()
      ;(services.getSession as jest.Mock).mockRejectedValueOnce(new Error('db down'))
      const engine = new CarolStateMachine(services, makeLlm())
      engine.registerHandler('GREETING', jest.fn().mockResolvedValue({ nextState: 'GREETING', response: 'ok' }))
      const first = engine.process('1', 'rej')
      const second = engine.process('2', 'rej')
      await expect(first).rejects.toThrow('db down')
      await expect(second).resolves.toMatchObject({ response: 'ok' })
    })
  })
})
