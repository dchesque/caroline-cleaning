import { conversionRate, countLeadsAndConversions, sumByDay } from '@/lib/analytics'
import { fetchAll } from '@/lib/supabase/fetch-all'
import { toTimestampBounds } from '@/lib/date-range'

type Call = [string, ...unknown[]]
type Result = { data: unknown; error: { message: string } | null }

function fakeClient(tables: Record<string, Result>) {
  const calls: Record<string, Call[][]> = {}
  const client = {
    from: (table: string) => {
      const log: Call[] = []
      ;(calls[table] = calls[table] ?? []).push(log)
      let start = 0 // like the server, a range past the last row is an empty page
      const chain: object = new Proxy({}, {
        get: (_t, prop: string) => {
          if (prop === 'then') return (res: (r: Result) => unknown) => {
            const result = tables[table]
            return res(Array.isArray(result.data) ? { ...result, data: result.data.slice(start) } : result)
          }
          return (...args: unknown[]) => { if (prop === 'range') start = args[0] as number; log.push([prop, ...args]); return chain }
        },
      })
      return chain
    },
  } as never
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
    expect(calls.clientes[0]).toEqual(expect.arrayContaining([
      ['in', 'origem', ['chat_carol']], ['gte', 'created_at', from], ['lt', 'created_at', to],
      ['is', 'deleted_at', null], // archived customers are not counted
    ]))
    const isLinks = (q: Call[]) => q.some(c => c[0] === 'not')
    const periodQuery = calls.contact_leads.find(q => !isLinks(q))!
    const linksQuery = calls.contact_leads.find(isLinks)!
    expect(periodQuery).toEqual(expect.arrayContaining([['gte', 'created_at', from], ['lt', 'created_at', to]]))
    // links are not limited to the period, and only rows with a client count
    expect(linksQuery).toEqual(expect.arrayContaining([['not', 'cliente_id', 'is', null]]))
    expect(linksQuery.some(c => c[0] === 'gte' || c[0] === 'lt' || c[0] === 'lte')).toBe(false)

    const chatOnly = fakeClient({ clientes: { error: null, data: [] }, contact_leads: { error: null, data: [] } })
    await countLeadsAndConversions(chatOnly.client, range, { includeForms: false })
    expect(chatOnly.calls.contact_leads).toBeUndefined()
  })

  it('throws on a Supabase error', async () => {
    const { client } = fakeClient({ clientes: { data: null, error: { message: 'boom' } }, contact_leads: { data: [], error: null } })
    await expect(countLeadsAndConversions(client, range)).rejects.toThrow('boom')
  })
})

describe('sumByDay', () => {
  it('sums per day, zero-fills gaps and ignores rows outside the range', () => {
    const rows = [
      { date: '2026-12-01', value: 10 }, { date: '2026-12-01', value: 5 },
      { date: '2026-12-03', value: 1 }, { date: '2026-12-09', value: 99 },
    ]
    expect(sumByDay(rows, { start: '2026-12-01', end: '2026-12-03' })).toEqual([
      { date: '2026-12-01', total: 15 }, { date: '2026-12-02', total: 0 }, { date: '2026-12-03', total: 1 },
    ])
  })
})

describe('fetchAll', () => {
  it('reads pages of 1000 until an empty page', async () => {
    const sizes = [1000, 1000, 200, 0]
    const ranges: Array<[number, number]> = []
    const rows = await fetchAll<number>(async (from, to) => {
      ranges.push([from, to])
      return { data: Array(sizes[ranges.length - 1]).fill(1), error: null }
    })
    expect(rows).toHaveLength(2200)
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999], [2200, 3199]])
  })

  it('a short page is not the end: the server may cap rows below the page size', async () => {
    const sizes = [400, 400, 150, 0]
    const ranges: Array<[number, number]> = []
    const rows = await fetchAll<number>(async (from, to) => {
      ranges.push([from, to])
      return { data: Array(sizes[ranges.length - 1]).fill(1), error: null }
    })
    expect(rows).toHaveLength(950)
    expect(ranges).toEqual([[0, 999], [400, 1399], [800, 1799], [950, 1949]])
  })

  it('throws on the first error', async () => {
    await expect(fetchAll(async () => ({ data: null, error: { message: 'boom' } }))).rejects.toThrow('boom')
  })

  it('stops after 50 pages', async () => {
    let calls = 0
    await expect(fetchAll(async () => { calls++; return { data: Array(1000).fill(1), error: null } })).rejects.toThrow('50')
    expect(calls).toBe(50)
  })
})
