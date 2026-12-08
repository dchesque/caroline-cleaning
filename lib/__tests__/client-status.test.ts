import { setClientStatus } from '../archive-client'

type Result = { data?: unknown; error?: { code: string } | null; count?: number | null }

/** A Supabase stand-in: every chain on a table resolves to that table's result; writes are recorded. */
function mockSupabase(results: Record<string, Result>) {
  const calls: { table: string; op: string; args: unknown[] }[] = []
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const op of ['update', 'select', 'eq', 'gte', 'not']) {
      chain[op] = (...args: unknown[]) => {
        calls.push({ table, op, args })
        return chain
      }
    }
    chain.then = (resolve: (r: Result) => unknown) => resolve({ error: null, ...results[table] })
    return chain
  }
  return { supabase: { from } as never, calls }
}

const updates = (calls: { table: string; op: string; args: unknown[] }[]) =>
  calls.filter((c) => c.op === 'update').map((c) => [c.table, c.args[0]])

describe('setClientStatus', () => {
  beforeAll(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterAll(() => jest.restoreAllMocks())

  it.each(['pausado', 'cancelado'])('%s: turns the recurrences off first, then the status, and counts the visits still ahead', async (status) => {
    const { supabase, calls } = mockSupabase({
      recorrencias: { data: [{ id: 'r1' }] },
      clientes: { data: [{ id: 'c1' }] },
      agendamentos: { count: 6 },
    })
    expect(await setClientStatus(supabase, 'c1', status, '2026-12-08')).toEqual({
      result: 'ok',
      stopped: { recurrences: 1, futureVisits: 6 },
    })
    expect(updates(calls)).toEqual([['recorrencias', { ativo: false }], ['clientes', { status }]])
    // today's visit still counts; visits that are over or called off do not
    expect(calls).toContainEqual({ table: 'agendamentos', op: 'gte', args: ['data', '2026-12-08'] })
    expect(calls).toContainEqual({ table: 'agendamentos', op: 'not', args: ['status', 'in', '(cancelado,reagendado,concluido,no_show)'] })
    expect(calls).toContainEqual({ table: 'recorrencias', op: 'eq', args: ['cliente_id', 'c1'] })
  })

  it.each(['ativo', 'lead', 'inativo'])('%s: only the status changes', async (status) => {
    const { supabase, calls } = mockSupabase({ clientes: { data: [{ id: 'c1' }] } })
    expect(await setClientStatus(supabase, 'c1', status)).toEqual({ result: 'ok' })
    expect(updates(calls)).toEqual([['clientes', { status }]])
  })

  it('changes nothing when the recurrences cannot be turned off', async () => {
    const { supabase, calls } = mockSupabase({ recorrencias: { error: { code: 'XX000' } } })
    expect(await setClientStatus(supabase, 'c1', 'pausado')).toEqual({ result: 'recurrences_failed' })
    expect(updates(calls)).toEqual([['recorrencias', { ativo: false }]])
  })

  it('reports a status write that failed or matched no row, with the recurrences already off', async () => {
    const failed = mockSupabase({ recorrencias: { data: [{ id: 'r1' }, { id: 'r2' }] }, clientes: { error: { code: 'XX000' } } })
    expect(await setClientStatus(failed.supabase, 'c1', 'cancelado')).toEqual({ result: 'status_failed', recurrences: 2 })
    const noRow = mockSupabase({ clientes: { data: [] } })
    expect(await setClientStatus(noRow.supabase, 'c1', 'ativo')).toEqual({ result: 'status_failed', recurrences: 0 })
  })

  it('says the count is unknown (null) when the visits cannot be read, never zero', async () => {
    const { supabase } = mockSupabase({
      recorrencias: { data: [] },
      clientes: { data: [{ id: 'c1' }] },
      agendamentos: { error: { code: 'XX000' }, count: null },
    })
    expect(await setClientStatus(supabase, 'c1', 'pausado')).toEqual({
      result: 'ok',
      stopped: { recurrences: 0, futureVisits: null },
    })
  })
})
