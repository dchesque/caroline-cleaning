import { conversionRate, countLeadsAndConversions, sumByDay } from '@/lib/analytics'
import { fetchAll } from '@/lib/supabase/fetch-all'

function fakeClient(tables: Record<string, { data: any; error: any }>) {
  return {
    from: (table: string) => {
      const chain: any = new Proxy({}, {
        get: (_t, prop: string) => (prop === 'then' ? (res: any) => res(tables[table]) : () => chain),
      })
      return chain
    },
  } as any
}

describe('conversionRate', () => {
  it('is 0 without leads', () => expect(conversionRate(0, 0)).toBe(0))
  it('computes a percentage', () => expect(conversionRate(8, 2)).toBe(25))
  it('rounds to one decimal', () => expect(conversionRate(3, 1)).toBe(33.3))
})

describe('countLeadsAndConversions', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' }

  it('counts chat and form leads; converted = non-cancelled visit or status convertido', async () => {
    const client = fakeClient({
      clientes: { error: null, data: [
        { id: 'a', agendamentos: [{ status: 'cancelado' }, { status: 'concluido' }] },
        { id: 'b', agendamentos: [{ status: 'cancelado' }] },
        { id: 'c', agendamentos: [] },
      ] },
      contact_leads: { error: null, data: [{ status: 'convertido' }, { status: 'novo' }] },
    })
    expect(await countLeadsAndConversions(client, range)).toEqual({ leads: 5, converted: 2 })
  })

  it('ignores forms when includeForms is false', async () => {
    const client = fakeClient({
      clientes: { error: null, data: [{ id: 'a', agendamentos: [{ status: 'agendado' }] }] },
      contact_leads: { error: null, data: [{ status: 'convertido' }] },
    })
    expect(await countLeadsAndConversions(client, range, { includeForms: false })).toEqual({ leads: 1, converted: 1 })
  })

  it('throws on a Supabase error', async () => {
    const client = fakeClient({ clientes: { data: null, error: { message: 'boom' } }, contact_leads: { data: [], error: null } })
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
  it('reads pages of 1000 until a short page', async () => {
    const sizes = [1000, 1000, 200]
    const ranges: Array<[number, number]> = []
    const rows = await fetchAll<number>(async (from, to) => {
      ranges.push([from, to])
      return { data: Array(sizes[ranges.length - 1]).fill(1), error: null }
    })
    expect(rows).toHaveLength(2200)
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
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
