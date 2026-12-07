import { NextRequest } from 'next/server'

process.env.N8N_WEBHOOK_SECRET = 'test-secret'

const select = jest.fn()
const eq = jest.fn(() => ({ select }))
const update = jest.fn(() => ({ eq }))
const from = jest.fn(() => ({ update }))
const createClient = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from }),
  createClient: (...a: unknown[]) => createClient(...a),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { POST } from '../route'

const call = (headers: Record<string, string> = {}) =>
  POST(
    new NextRequest('http://localhost/api/webhook/n8n', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': 'test-secret', ...headers },
      body: JSON.stringify({
        event: 'client.update',
        timestamp: new Date().toISOString(),
        data: { client_id: 'c1', updates: { nome: 'Ana' } },
      }),
    })
  )

describe('POST /api/webhook/n8n', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    select.mockResolvedValue({ data: [{ id: 'c1' }], error: null })
  })

  it('rejects a request without x-webhook-timestamp', async () => {
    expect((await call()).status).toBe(401)
    expect(from).not.toHaveBeenCalled()
  })

  it('rejects a timestamp older than 5 minutes', async () => {
    const old = new Date(Date.now() - 6 * 60_000).toISOString()
    expect((await call({ 'x-webhook-timestamp': old })).status).toBe(401)
  })

  it('accepts a fresh timestamp and updates with the admin client', async () => {
    const res = await call({ 'x-webhook-timestamp': new Date().toISOString() })
    expect(res.status).toBe(200)
    expect(select).toHaveBeenCalledWith('id')
    expect(createClient).not.toHaveBeenCalled()
  })

  it('returns 404 when the update matches no row', async () => {
    select.mockResolvedValue({ data: [], error: null })
    const res = await call({ 'x-webhook-timestamp': new Date().toISOString() })
    expect(res.status).toBe(404)
  })
})
