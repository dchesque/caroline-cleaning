import { fetchRevenueTotal } from '@/lib/date-range'

function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, ...unknown[]]> = []
  let start = 0 // like the server, a range past the last row is an empty page
  const chain: object = new Proxy({}, {
    get: (_t, prop: string) => {
      if (prop === 'then') return (res: (r: unknown) => unknown) => res(Array.isArray(result.data) ? { ...result, data: result.data.slice(start) } : result)
      return (...args: unknown[]) => { if (prop === 'range') start = args[0] as number; calls.push([prop, ...args]); return chain }
    },
  })
  return { client: chain as never, calls }
}

describe('fetchRevenueTotal', () => {
  it('sums paid revenue filtered by tipo, status and data', async () => {
    const { client, calls } = fakeClient({ data: [{ valor: '10.5' }, { valor: 4 }], error: null })
    expect(await fetchRevenueTotal(client, 'month')).toEqual({ total: 14.5, error: null })
    expect(calls).toEqual(expect.arrayContaining([
      ['eq', 'tipo', 'receita'], ['eq', 'status', 'pago'], ['gte', 'data', expect.any(String)], ['lte', 'data', expect.any(String)],
    ]))
  })

  it('returns the error instead of a zero total', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'boom' } })
    expect(await fetchRevenueTotal(client, 'last_month')).toEqual({ total: 0, error: 'boom' })
  })
})
