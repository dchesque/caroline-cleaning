import { NextRequest } from 'next/server'

const chat = jest.fn()
const logInteraction = jest.fn(async () => undefined)

jest.mock('@/lib/ai/carol-agent', () => ({ CarolAgent: jest.fn(() => ({ chat: (...a: unknown[]) => chat(...a) })) }))
jest.mock('@/lib/services/chat-logger', () => ({ chatLogger: { logInteraction: (...a: unknown[]) => logInteraction(...(a as [])) } }))
jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ eq: async () => ({ count: 0, error: null }) }) }) }),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('nanoid', () => ({ nanoid: () => 'generated-session' }))
jest.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser: jest.fn() } }) }))

import { POST } from '../route'
import { middleware } from '../../../../middleware'

const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))

// What the agent hands the route for a verified customer's turn
const TURN = {
  message: 'Welcome back, John!',
  session_id: 's1',
  state: 'DETECT_INTENT',
  timestamp: '2026-12-07T15:00:00.000Z',
  cliente_id: 'client-001',
  state_before: 'VERIFY_PHONE',
  conversion: { eventId: 'evt-1', eventName: 'Lead' },
  metrics: {
    llmCalls: [{ prompt: 'system prompt' }],
    handlersExecuted: [{ handler: 'VERIFY_PHONEHandler', duration_ms: 3 }],
    extractedData: { cliente_nome: 'John Smith', cliente_endereco: '123 Main St', appointments: [{ id: 'appt-1' }] },
    contextSnapshot: { cliente_id: 'client-001', cliente_telefone: '7045551234' },
    errors: [],
  },
}

describe('POST /api/chat', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    chat.mockResolvedValue(TURN)
  })

  it('answers the browser with the reply, the session, the state, the time and the conversion, and nothing else', async () => {
    const res = await post({ message: '123456', sessionId: 's1' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      message: TURN.message, session_id: 's1', state: 'DETECT_INTENT', timestamp: TURN.timestamp, conversion: TURN.conversion,
    })
    expect(JSON.stringify(body)).not.toMatch(/client-001|Smith|123 Main|7045551234|system prompt|VERIFY_PHONE|metrics/)
  })

  it('the chat log on the server still gets the client id, the states and the metrics', async () => {
    await post({ message: '123456', sessionId: 's1' })
    expect(logInteraction).toHaveBeenCalledTimes(2)
    expect(logInteraction).toHaveBeenLastCalledWith(expect.objectContaining({
      sessionId: 's1', clienteId: 'client-001', direction: 'assistant', stateBefore: 'VERIFY_PHONE', stateAfter: 'DETECT_INTENT',
      llmCalls: TURN.metrics.llmCalls, extractedData: TURN.metrics.extractedData,
    }))
  })

  it('a turn that throws is logged by its error class, never by a message that may quote a row', async () => {
    const { logger } = jest.requireMock('@/lib/logger') as { logger: { error: jest.Mock } }
    class PostgrestError extends Error {}
    chat.mockRejectedValue(new PostgrestError('Failing row contains (John Smith, 7045551234, 9 Oak Ave)'))

    const res = await post({ message: 'hi', sessionId: 's1' })
    expect(res.status).toBe(500)
    expect(logger.error).toHaveBeenCalledWith('Chat processing failed', expect.objectContaining({ error: 'PostgrestError' }))
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/John|7045551234|Oak Ave/)
    expect(JSON.stringify(await res.json())).not.toMatch(/John|7045551234|Oak Ave/)
  })

  it.each([
    ['a NUL in the message', { message: 'my code is 123456\u0000', sessionId: 's1' }],
    ['a NUL in the user agent', { message: 'hi', sessionId: 's1', browserContext: { userAgent: 'Mozilla\u0000' } }],
  ])('%s: 400, the conversation is never reached', async (_what, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid request shape' })
    expect(chat).not.toHaveBeenCalled()
  })
})

describe('/api/chat rate limit (middleware, then route)', () => {
  it('each message counts once: 20 a minute pass, the 21st is refused', async () => {
    const savedProxy = process.env.TRUST_PROXY
    process.env.TRUST_PROXY = '1'
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    chat.mockResolvedValue(TURN)
    // One message as production runs it: the middleware first, then the route if the middleware lets it through
    const send = async () => {
      const make = () => new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.77' },
        body: JSON.stringify({ message: 'hi', sessionId: 's1' }),
      })
      const gate = await middleware(make())
      return gate.status === 429 ? gate : POST(make())
    }
    try {
      for (let i = 1; i <= 20; i++) expect({ i, status: (await send()).status }).toEqual({ i, status: 200 })
      now.mockReturnValue(1_800_000_000_000 + 59_000) // still inside the minute
      expect((await send()).status).toBe(429)
      expect(chat).toHaveBeenCalledTimes(20)
    } finally {
      now.mockRestore()
      if (savedProxy === undefined) delete process.env.TRUST_PROXY
      else process.env.TRUST_PROXY = savedProxy
    }
  })
})
