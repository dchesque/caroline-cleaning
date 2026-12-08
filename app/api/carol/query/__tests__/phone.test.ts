import { NextRequest } from 'next/server'

process.env.CRON_SECRET = 'test-secret'

// CarolServices and the phone normaliser are the real ones here; only the Supabase client is fake.
// Like the table, it finds the client only by the stored form of the phone: 10 digits.
const STORED = '7045550142'
const eqs: Array<[table: string, col: string, val: unknown]> = []

const chain = (table: string) => {
  let phone: unknown
  let id: unknown
  const rows = () =>
    table === 'clientes' && (phone === STORED || id === 'c9') ? [{ id: 'c9', nome: 'Ana', telefone: STORED }] : []
  const c: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null }),
    single: async () => ({ data: rows()[0] ?? null, error: rows()[0] ? null : { code: 'PGRST116' } }),
  }
  for (const m of ['select', 'is', 'order', 'limit', 'not', 'gte']) c[m] = () => c
  c.eq = (col: string, val: unknown) => {
    eqs.push([table, col, val])
    if (col === 'telefone') phone = val
    if (col === 'id') id = val
    return c
  }
  return c
}

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ from: (table: string) => chain(table) }) }))
jest.mock('@/lib/twilio', () => ({ sendSMS: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

import { POST } from '../route'

const query = async (type: string, params: Record<string, unknown>) => {
  const res = await POST(new NextRequest('http://localhost/api/carol/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-secret' },
    body: JSON.stringify({ type, params }),
  }))
  return (await res.json()).data
}

beforeEach(() => {
  eqs.length = 0
})

// The same client, with the phone written the ways n8n sends it.
describe.each(['+1 (704) 555-0142', '+17045550142', '17045550142', '(704) 555-0142', '704-555-0142', '7045550142'])(
  'POST /api/carol/query with the phone as %s',
  phone => {
    it('client_info finds the client, looking up the stored form only', async () => {
      expect(await query('client_info', { phone })).toMatchObject({ id: 'c9', nome: 'Ana' })
      expect(eqs.filter(([, col]) => col === 'telefone').map(([, , val]) => val)).toEqual([STORED])
    })

    it('client_history reads the visits of that client', async () => {
      expect(await query('client_history', { phone })).toMatchObject({ client_id: 'c9' })
      expect(eqs).toContainEqual(['agendamentos', 'cliente_id', 'c9'])
    })
  },
)

it('a phone that is not on file finds nobody', async () => {
  expect(await query('client_info', { phone: '+1 (980) 555-0177' })).toBeNull()
})
