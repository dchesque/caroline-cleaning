import { conversionRate, countLeadsAndConversions } from '@/lib/analytics'
import { toTimestampBounds } from '@/lib/date-range'

type Call = [string, ...unknown[]]
type Result = { data: unknown; error: { message: string } | null }

function fakeClient(tables: Record<string, Result>) {
  const calls: Record<string, Call[]> = {}
  const client = {
    from: (table: string) => {
      const log = (calls[table] = calls[table] ?? [])
      const chain: any = new Proxy({}, {
        get: (_t, prop: string) => {
          if (prop === 'then') return (res: (r: Result) => unknown) => res(tables[table])
          return (...args: unknown[]) => { log.push([prop, ...args]); return chain }
        },
      })
      return chain
    },
  } as any
  return { client, calls }
}

describe('conversionRate', () => {
  it('is 0 without leads', () => expect(conversionRate(0, 0)).toBe(0))
  it('computes a percentage', () => expect(conversionRate(8, 2)).toBe(25))
  it('rounds to one decimal', () => expect(conversionRate(3, 1)).toBe(33.3))
})

describe('countLeadsAndConversions', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' }
  const { from, to } = toTimestampBounds(range)

  it('counts chat and form leads; converted = non-cancelled visit or status convertido', async () => {
    const { client } = fakeClient({
      clientes: { error: null, data: [
        { id: 'a', agendamentos: [{ status: 'cancelado' }, { status: 'concluido' }] },
        { id: 'b', agendamentos: [{ status: 'cancelado' }] },
        { id: 'c', agendamentos: [] },
      ] },
      contact_leads: { error: null, data: [{ id: 'f1', status: 'convertido', cliente_id: null }, { id: 'f2', status: 'novo', cliente_id: null }] },
    })
    expect(await countLeadsAndConversions(client, range)).toEqual({ leads: 5, converted: 2 })
  })

  it('counts a form lead linked to a client in the list once', async () => {
    const { client } = fakeClient({
      clientes: { error: null, data: [{ id: 'a', agendamentos: [{ status: 'agendado' }] }, { id: 'b', agendamentos: [] }] },
      contact_leads: { error: null, data: [{ id: 'f1', status: 'convertido', cliente_id: 'a' }] },
    })
    // client 'a' is represented by the form row; 'b' stays
    expect(await countLeadsAndConversions(client, range)).toEqual({ leads: 2, converted: 1 })
  })

  it('sends origins, period bounds and the form query to Supabase', async () => {
    const { client, calls } = fakeClient({
      clientes: { error: null, data: [] },
      contact_leads: { error: null, data: [] },
    })
    await countLeadsAndConversions(client, range, { origins: ['chat_carol'] })
    expect(calls.clientes).toEqual(expect.arrayContaining([
      ['in', 'origem', ['chat_carol']], ['gte', 'created_at', from], ['lt', 'created_at', to],
    ]))
    expect(calls.contact_leads).toEqual(expect.arrayContaining([['gte', 'created_at', from], ['lt', 'created_at', to]]))

    const chatOnly = fakeClient({ clientes: { error: null, data: [] }, contact_leads: { error: null, data: [] } })
    await countLeadsAndConversions(chatOnly.client, range, { includeForms: false })
    expect(chatOnly.calls.contact_leads).toBeUndefined()
  })

  it('throws on a Supabase error', async () => {
    const { client } = fakeClient({ clientes: { data: null, error: { message: 'boom' } }, contact_leads: { data: [], error: null } })
    await expect(countLeadsAndConversions(client, range)).rejects.toThrow('boom')
  })
})
