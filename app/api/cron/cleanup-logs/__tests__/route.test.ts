import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'secret'

const lt = jest.fn()

jest.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({ delete: () => ({ lt: (...a: unknown[]) => { lt(...a); return { select: async () => ({ data: [{ id: '1' }], error: null }) } } }) }),
  }),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }))

import { GET } from '../route'

const call = (authorization?: string) =>
  GET(new NextRequest('http://localhost/api/cron/cleanup-logs', { headers: authorization ? { authorization } : {} }))

describe('GET /api/cron/cleanup-logs', () => {
  beforeEach(() => jest.clearAllMocks())

  it('runs with the secret', async () => {
    const res = await call('Bearer secret')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ deleted: 1 })
  })

  it.each([undefined, 'Bearer wrong!', 'secret'])('answers 401 to %j', async (authorization) => {
    expect((await call(authorization)).status).toBe(401)
    expect(lt).not.toHaveBeenCalled()
  })

  // Same number of characters as "Bearer secret", one more byte: the comparison used to throw (500).
  it('answers 401, not an error, to a header with an accented letter', async () => {
    expect((await call('Bearer secrét')).status).toBe(401)
    expect(lt).not.toHaveBeenCalled()
  })
})
