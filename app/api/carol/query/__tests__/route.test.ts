import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

const findCustomerByPhone = jest.fn()
const eq = jest.fn()

// Every query resolves to no rows; .eq() calls are recorded.
const chain = () => {
  const c: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    single: async () => ({ data: { id: 'c9', nome: 'Ana' }, error: null }),
  }
  for (const m of ['select', 'is', 'order', 'limit']) c[m] = () => c
  c.eq = (...a: unknown[]) => { eq(...a); return c }
  return c
}

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: () => chain() }) }))
jest.mock('@/lib/services/carol-services', () => ({
  CarolServices: jest.fn(() => ({ findCustomerByPhone: (...a: unknown[]) => findCustomerByPhone(...a) })),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'

const query = (type: string, params: Record<string, unknown>) =>
  POST(new NextRequest('http://localhost/api/carol/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
    body: JSON.stringify({ type, params }),
  }))

// The phone arrives as n8n has it (+1, parentheses, dashes); the stored one is 10 digits.
describe('POST /api/carol/query: lookups by phone', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    findCustomerByPhone.mockResolvedValue({ found: true, client_id: 'c9' })
  })

  it('client_history finds the client through findCustomerByPhone', async () => {
    const res = await query('client_history', { phone: '+1 (704) 555-1234' })
    expect(findCustomerByPhone).toHaveBeenCalledWith('+1 (704) 555-1234')
    expect((await res.json()).data).toMatchObject({ client_id: 'c9' })
    expect(eq).not.toHaveBeenCalledWith('telefone', expect.anything())
  })

  it('client_info reads the row findCustomerByPhone found', async () => {
    const res = await query('client_info', { phone: '+1 (704) 555-1234' })
    expect(findCustomerByPhone).toHaveBeenCalledWith('+1 (704) 555-1234')
    expect(eq).toHaveBeenCalledWith('id', 'c9')
    expect(eq).not.toHaveBeenCalledWith('telefone', expect.anything())
    expect((await res.json()).data).toMatchObject({ id: 'c9' })
  })

  it('client_info answers null when the phone is not on file', async () => {
    findCustomerByPhone.mockResolvedValue({ found: false })
    const res = await query('client_info', { phone: '7045559999' })
    expect((await res.json()).data).toBeNull()
  })
})
