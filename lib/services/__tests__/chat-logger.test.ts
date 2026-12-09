// logInteraction with Supabase mocked: a conversation is never lost from the logs because of a client id.

const insert = jest.fn()
jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

import { chatLogger } from '../chat-logger'
import { logger } from '@/lib/logger'

const log = (clienteId?: string) =>
  chatLogger.logInteraction({
    sessionId: 's1', clienteId, direction: 'user', messageContent: 'hi', llmCalls: [], toolCalls: [],
    handlersExecuted: [], extractedData: {}, contextSnapshot: {}, errors: [], responseTimeMs: 5,
  })

const NO_SUCH_CLIENT = { code: '23503', message: 'violates foreign key constraint "chat_logs_cliente_id_fkey"' }

beforeEach(() => {
  jest.clearAllMocks()
  insert.mockResolvedValue({ error: null })
})

describe('chatLogger.logInteraction', () => {
  it('writes the row once, with the client id', async () => {
    await log('c1')
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0][0]).toMatchObject({ session_id: 's1', cliente_id: 'c1', message_content: 'hi' })
  })

  it('a client id that is in no row of clientes: the same row is written again without the id', async () => {
    insert.mockResolvedValueOnce({ error: NO_SUCH_CLIENT })
    await log('00000000-0000-4000-8000-000000000001')
    expect(insert).toHaveBeenCalledTimes(2)
    expect(insert.mock.calls[1][0]).toEqual({ ...insert.mock.calls[0][0], cliente_id: null })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('the second try fails too: logged, one retry only, nothing thrown', async () => {
    insert.mockResolvedValue({ error: NO_SUCH_CLIENT })
    await expect(log('c1')).resolves.toBeUndefined()
    expect(insert).toHaveBeenCalledTimes(2)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('any other error is not retried', async () => {
    insert.mockResolvedValue({ error: { code: '23514', message: 'check' } })
    await log('c1')
    expect(insert).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})
