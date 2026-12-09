import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

// CarolServices and the phone normaliser are the real ones here; only the Supabase client is fake.
// Like the table, it finds the client only by the stored form of the phone: 10 digits.
const STORED = '7045550142'
const eqs: Array<[table: string, col: string, val: unknown]> = []
const writes: Array<{ table: string; op: string; row: Record<string, unknown> }> = []

const chain = (table: string) => {
  let phone: unknown
  let wrote: Record<string, unknown> | undefined
  const rows = () =>
    wrote ? [{ id: 'new-1', ...wrote }] : table === 'clientes' && phone === STORED ? [{ id: 'c9', nome: 'Ana', status: 'lead' }] : []
  const c: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null }),
    single: async () => ({ data: rows()[0] ?? null, error: null }),
  }
  for (const m of ['select', 'is', 'order', 'limit', 'not', 'gte']) c[m] = () => c
  c.eq = (col: string, val: unknown) => {
    eqs.push([table, col, val])
    if (col === 'telefone') phone = val
    return c
  }
  for (const op of ['insert', 'update']) {
    c[op] = (row: Record<string, unknown>) => {
      if (table !== 'action_logs') writes.push({ table, op, row }) // the route's own log of the call
      wrote = row
      return c
    }
  }
  return c
}

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: (table: string) => chain(table) }) }))
jest.mock('@/lib/twilio', () => ({ sendSMS: jest.fn() }))
jest.mock('@/lib/tracking/server', () => ({ fireServerConversion: jest.fn() }))
jest.mock('@/lib/services/evolutionService', () => ({ notifyAdmins: jest.fn(async () => undefined) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'

const act = async (action: string, params: Record<string, unknown>) => {
  const res = await POST(new NextRequest('http://localhost/api/carol/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
    body: JSON.stringify({ action, session_id: 's1', params }),
  }))
  return (await res.json()).result
}
const phoneLookups = () => eqs.filter(([, col]) => col === 'telefone').map(([, , val]) => val)

beforeEach(() => {
  eqs.length = 0
  writes.length = 0
})

// The same client, with the phone written the ways n8n sends it.
const SAME_PHONE = ['+1 (704) 555-0142', '+17045550142', '17045550142', '(704) 555-0142', '704-555-0142', '7045550142']

describe('POST /api/carol/actions: the phone is looked up in its stored form', () => {
  it.each(SAME_PHONE)('update_lead finds the client by %s', async phone => {
    const result = await act('update_lead', { phone, updates: { nome: 'Ana B' } })
    expect(result).toMatchObject({ status: 'updated', client_id: 'c9' })
    expect(phoneLookups()).toEqual([STORED])
  })

  it.each(SAME_PHONE)('create_lead sees that %s is already on file', async phone => {
    const result = await act('create_lead', { name: 'Ana', phone })
    expect(result).toMatchObject({ status: 'existing', client_id: 'c9' })
    expect(writes).toHaveLength(0)
  })

  it('a phone that is not on file is still "not found"', async () => {
    expect(await act('update_lead', { phone: '+1 (980) 555-0177', updates: { nome: 'Ana B' } })).toMatchObject({ status: 'not_found' })
    expect(writes).toHaveLength(0)
  })
})

describe('POST /api/carol/actions: the phone is written in its stored form', () => {
  it.each(['+1 (980) 555-0177', '19805550177', '(980) 555-0177', '9805550177'])('create_lead stores %s as 10 digits', async phone => {
    expect(await act('create_lead', { name: 'Bia', phone })).toMatchObject({ status: 'created' })
    expect(writes).toEqual([{ table: 'clientes', op: 'insert', row: expect.objectContaining({ telefone: '9805550177' }) }])
  })

  it('schedule_callback stores the phone as 10 digits', async () => {
    expect(await act('schedule_callback', { phone: '+1 (980) 555-0177', preferred_time: 'morning' })).toMatchObject({ status: 'scheduled' })
    expect(writes).toEqual([{ table: 'callbacks', op: 'insert', row: expect.objectContaining({ telefone: '9805550177' }) }])
  })
})
