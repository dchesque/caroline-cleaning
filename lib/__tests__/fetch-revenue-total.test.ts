import { fetchRevenueTotal } from '@/lib/date-range'

function fakeClient(result: { data: any; error: any }) {
  const calls: Array<[string, ...any[]]> = []
  const chain: any = new Proxy({}, {
    get: (_t, prop: string) => {
      if (prop === 'then') return (res: any) => res(result)
      return (...args: any[]) => { calls.push([prop, ...args]); return chain }
    },
  })
  return { client: chain, calls }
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
