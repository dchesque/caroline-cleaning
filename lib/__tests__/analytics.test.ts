import { conversionRate, countLeadsAndConversions } from '@/lib/analytics'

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
