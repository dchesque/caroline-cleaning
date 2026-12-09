// lib/services/__tests__/carol-services.test.ts
// createAppointment with the Supabase client mocked: what is checked before the insert, and what is written.

import { CarolServices, type AddonInfo } from '../carol-services'
import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'
import { sendSMS } from '@/lib/twilio'
import { hashVerificationCode } from '@/lib/ai/state-machine/validators'
import { checkRateLimit, RATE_LIMITS, SMS_CODE_GLOBAL_KEY } from '@/lib/rate-limit'

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))
jest.mock('@/lib/twilio', () => ({ sendSMS: jest.fn() })) // no SMS is ever sent from a test

type Row = Record<string, unknown>
type Query = {
  table: string; op: 'select' | 'insert' | 'update' | 'delete'; payload: Row; count?: boolean
  cols: string[]; filters: ((row: Row) => boolean)[]
  eq: Row // the values of the eq filters, by column
  order: [col: string, ascending: boolean][]; limit?: number; one?: boolean
}
type Kind = 'count' | 'own' | 'recheck' | 'kept'
type Options = {
  client?: unknown; clients?: Row[]; rows?: Row[]; slots?: string[]; config?: Row[]; serviceTypes?: Row[]
  insertError?: unknown; undoError?: unknown; updateError?: unknown; readError?: unknown; tableErrors?: Record<string, unknown>; errors?: Partial<Record<Kind, unknown>>
}

// A TIME column: '14:00' and '14:00:00' are the same value
const same = (col: string, a: unknown, b: unknown) =>
  col === 'horario_inicio' ? String(a).slice(0, 5) === String(b).slice(0, 5) : a === b

/**
 * A Supabase client over in-memory `agendamentos` and `clientes` rows. A select returns only the rows its filters keep
 * (eq, neq, is, gte, in, not-in), in the order it asks for and no more than its limit, so a query that drops one
 * gives a different answer. A filter this fake does not know throws. The slot list is NOT derived from the rows:
 * each test sets `slots`.
 */
function db(o: Options = {}) {
  const queries: Query[] = []
  // what the select asked for: its filters, then its order, then its limit
  const pick = (rows: Row[], q: Query) => {
    const kept = rows.filter(row => q.filters.every(keep => keep(row)))
    for (const [col, ascending] of [...q.order].reverse()) {
      kept.sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (ascending ? 1 : -1))
    }
    return q.limit === undefined ? kept : kept.slice(0, q.limit)
  }
  const answer = (q: Query) => {
    const client = (o.client === undefined ? CLIENT : o.client) as Row | null
    // any query on that table fails
    if (o.tableErrors?.[q.table]) return { data: null, error: o.tableErrors[q.table] }
    // a new client row
    if (q.table === 'clientes' && q.op === 'insert') {
      return o.insertError ? { data: null, error: o.insertError } : { data: { id: 'lead-1', nome: q.payload.nome }, error: null }
    }
    // an update answers with the rows it changed: none when no client has that id
    if (q.table === 'clientes' && q.op === 'update') {
      return o.updateError ? { data: null, error: o.updateError } : { data: client && client.id === q.eq.id ? [{ id: client.id }] : [], error: null }
    }
    // a read answers with the client rows its filters keep: one row (or none) when it asked for a single one
    if (q.table === 'clientes') {
      if (o.readError) return { data: null, error: o.readError }
      const found = pick(o.clients ?? (client ? [client] : []), q)
      return { data: q.one ? found[0] ?? null : found, error: null }
    }
    if (q.table === 'configuracoes') return { data: pick(o.config ?? [], q), error: null }
    if (q.table === 'servicos_tipos') return { data: pick(o.serviceTypes ?? [], q), error: null }
    if (q.table !== 'agendamentos') return { data: null, error: null }
    if (q.op === 'insert') return o.insertError ? { data: null, error: o.insertError } : { data: { id: 'appt-1' }, error: null }
    if (q.op === 'delete') return { error: o.undoError ?? null }
    // an update of a visit answers with the rows its filters kept (see `found` below)
    if (q.op === 'update' && o.updateError) return { data: null, error: o.updateError }
    // count: the future-visits limit; kept: the visit a move replaces, read by its id; recheck: the race check after
    // the insert (it excludes our id); own: the lost-turn lookup
    const kind: Kind = q.count ? 'count' : q.eq.id !== undefined ? 'kept' : q.cols.includes('id') ? 'recheck' : 'own'
    if (o.errors?.[kind]) return { data: null, count: null, error: o.errors[kind] }
    const found = pick(o.rows ?? [], q)
    return q.count ? { count: found.length, error: null } : { data: found, error: null }
  }
  const from = (table: string) => {
    const q: Query = { table, op: 'select', payload: {}, cols: [], filters: [], eq: {}, order: [] }
    queries.push(q)
    const where = (col: string, test: (value: unknown) => boolean) => { q.cols.push(col); q.filters.push(row => test(row[col])) }
    const builder: object = new Proxy({}, {
      get: (_target, prop: string) => {
        if (prop === 'then') return (ok: (value: unknown) => unknown, fail: (reason: unknown) => unknown) => Promise.resolve(answer(q)).then(ok, fail)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- fake query builder: each method gets whatever the code under test passes it
        return (...a: any[]) => {
          if (prop === 'insert' || prop === 'update' || prop === 'delete') { q.op = prop; q.payload = a[0] }
          else if (prop === 'select') { if (a[1]?.count) q.count = true }
          else if (prop === 'eq') { q.eq[a[0]] = a[1]; where(a[0], v => same(a[0], v, a[1])) }
          else if (prop === 'in') where(a[0], v => (a[1] as unknown[]).includes(v))
          else if (prop === 'neq') where(a[0], v => !same(a[0], v, a[1]))
          else if (prop === 'is') where(a[0], v => (v ?? null) === a[1])
          else if (prop === 'gte') where(a[0], v => String(v) >= String(a[1]))
          else if (prop === 'or') {
            // 'col.gt.value,col.gt.value': the row is kept when one of them holds
            const tests = String(a[0]).split(',').map(part => {
              const [col, op, ...value] = part.split('.')
              if (op !== 'gt') throw new Error(`fake db: or-filter not supported: ${part}`)
              return (row: Row) => String(row[col]) > value.join('.')
            })
            q.filters.push(row => tests.some(test => test(row)))
          }
          else if (prop === 'not' && a[1] === 'in') {
            const list: string[] = String(a[2]).match(/[\w-]+/g) ?? []
            where(a[0], v => !list.includes(String(v)))
          } else if (prop === 'order') q.order.push([a[0], a[1]?.ascending !== false])
          else if (prop === 'limit') q.limit = a[0]
          else if (prop === 'single' || prop === 'maybeSingle') q.one = true
          else if (!['contains', 'upsert'].includes(prop)) throw new Error(`fake db: filter not supported: ${prop}`)
          return builder
        }
      },
    })
    return builder
  }
  const slots = o.slots ?? ['10:00', '14:00', '16:00']
  const rpc = jest.fn(async () => ({
    data: slots.map(t => ({ slot_inicio: `${t}:00`, slot_fim: `${t}:00`, disponivel: true })), error: null,
  }))
  ;(createAdminClient as jest.Mock).mockReturnValue({ from, rpc })
  const on = (op: Query['op']) => queries.filter(q => q.table === 'agendamentos' && q.op === op)
  const updates = () => queries.filter(q => q.table === 'clientes' && q.op === 'update')
  return { queries, rpc, inserts: () => on('insert'), deletes: () => on('delete'), cancels: () => on('update'), updates }
}

const CLIENT = {
  id: 'c1', nome: 'John Smith', telefone: '7045551234', endereco_completo: '123 Main St, Fort Mill, SC', cidade: 'Fort Mill', zip_code: '29708',
}
const PARAMS = { client_id: 'c1', service_type: 'regular', date: '2099-06-15', time: '14:00', duration: 120 }

let rowId = 0
/** A visit of client c1 booked in chat, on a day that is not PARAMS.date. */
const visit = (o: Row = {}): Row => ({
  id: `v${++rowId}`, cliente_id: 'c1', data: '2099-07-01', horario_inicio: '09:00:00', duracao_minutos: 120,
  status: 'agendado', recorrencia_id: null, ...o,
})
const book = (params: Partial<typeof PARAMS> & { client_ip?: string | null; reschedule_from_id?: string | null; addons?: AddonInfo[]; notes?: string } = {}) =>
  new CarolServices().createAppointment({ ...PARAMS, ...params })

const fetchSpy = jest.fn()
beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchSpy as unknown as typeof fetch
})

describe('createAppointment', () => {
  it('books an open time: one row, no travel row, no tracking event of its own', async () => {
    const { rpc, inserts } = db()
    const result = await book()

    expect(result).toEqual({
      status: 'created', appointment_id: 'appt-1',
      details: { client_name: 'John Smith', service: 'regular', date: '2099-06-15', time: '14:00', duration: 120, address: CLIENT.endereco_completo },
    })
    expect(rpc).toHaveBeenCalledWith('get_available_slots', { p_data: '2099-06-15', p_duracao_minutos: 120, p_equipe_id: null })
    expect(inserts()).toHaveLength(1)
    expect(inserts()[0].payload).toMatchObject({
      cliente_id: 'c1', tipo: 'regular', data: '2099-06-15', horario_inicio: '14:00', horario_fim_estimado: '16:00', status: 'agendado',
    })
    expect(inserts().some(q => q.payload.tipo === 'deslocamento')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled() // the Schedule conversion is the handler's, fired once
  })

  it('compares the time as HH:MM', async () => {
    const { inserts } = db()
    expect((await book({ time: '14:00:00' })).status).toBe('created')
    expect(inserts()[0].payload.horario_inicio).toBe('14:00')
  })

  it.each(['15:00', '2pm', ''])('time %p is not in the slot list: conflict with the open times, nothing written', async time => {
    const { inserts } = db()
    expect(await book({ time })).toEqual({ status: 'conflict', available_times: ['10:00', '14:00', '16:00'] })
    expect(inserts()).toHaveLength(0)
  })

  it('a date before today (New York) is refused before any slot check or write', async () => {
    const { rpc, inserts } = db()
    expect(await book({ date: '2000-01-03' })).toEqual({ status: 'conflict', available_times: [] })
    expect(rpc).not.toHaveBeenCalled()
    expect(inserts()).toHaveLength(0)
  })

  describe('limit of 3 future visits', () => {
    // None of these is a future visit booked one by one for c1
    const notCounted = [
      ...Array.from({ length: 5 }, () => visit({ recorrencia_id: 'plan-1' })), // the weekly plan
      visit({ data: '2000-01-03' }), // already happened
      visit({ status: 'cancelado' }),
      visit({ status: 'reagendado' }),
      ...Array.from({ length: 3 }, () => visit({ cliente_id: 'c2' })), // someone else
    ]

    it('plan visits, past, cancelled and other customers do not count: 2 chat visits still book', async () => {
      db({ rows: [...notCounted, visit(), visit()] })
      expect((await book()).status).toBe('created')
    })

    it('a travel row left by the old code is not a visit: 2 chat visits and one travel row still book', async () => {
      db({ rows: [visit(), visit(), visit({ tipo: 'deslocamento' })] })
      expect((await book()).status).toBe('created')
    })

    it('3 chat visits: limit, before any slot check or write', async () => {
      const { rpc, inserts } = db({ rows: [...notCounted, visit(), visit(), visit()] })
      expect(await book()).toEqual({ status: 'limit' })
      expect(rpc).not.toHaveBeenCalled()
      expect(inserts()).toHaveLength(0)
    })

    it('a reschedule does not count the visit it replaces: the customer at the limit can still move a visit', async () => {
      const { inserts } = db({ rows: [...notCounted, visit({ id: 'old' }), visit(), visit()] })
      expect((await book({ reschedule_from_id: 'old' })).status).toBe('created')
      expect(inserts()).toHaveLength(1)
    })

    it.each([
      ['a visit of another customer', 'other'],
      ['an id that does not exist', 'ghost'],
    ])('only that one visit is left out: naming %s changes nothing', async (_what, id) => {
      db({ rows: [visit(), visit(), visit(), visit({ id: 'other', cliente_id: 'c2' })] })
      expect(await book({ reschedule_from_id: id })).toEqual({ status: 'limit' })
    })

    it('the count failing is an error, not a free pass', async () => {
      const { inserts } = db({ errors: { count: { code: '57014' } } })
      expect(await book()).toEqual({ status: 'error' })
      expect(inserts()).toHaveLength(0)
    })
  })

  describe('a turn that died after the insert (the visit exists, the conversation never learned its id)', () => {
    const taken = { slots: ['10:00', '16:00'] } // 14:00 is no longer open: the customer's own row holds it
    const orphan = (o: Row = {}) => visit({ id: 'orphan', data: PARAMS.date, horario_inicio: '14:00:00', ...o })

    it('the same request again is that visit: created with its id, no second row', async () => {
      const { inserts } = db({ ...taken, rows: [orphan()] })
      // already_booked: the caller must not announce it as a new visit
      expect(await book()).toMatchObject({ status: 'created', appointment_id: 'orphan', already_booked: true, details: { date: PARAMS.date, time: '14:00' } })
      expect(inserts()).toHaveLength(0)
    })

    it('a visit the team already confirmed is still that visit', async () => {
      db({ ...taken, rows: [orphan({ status: 'confirmado' })] })
      expect(await book()).toMatchObject({ status: 'created', appointment_id: 'orphan' })
    })

    it('it is not refused by the limits: not by 3 future visits (it is one of them), not by the IP count', async () => {
      const ip = '203.0.113.60'
      for (let i = 0; i < 3; i++) {
        db()
        expect((await book({ client_ip: ip })).status).toBe('created')
      }
      db()
      expect((await book({ client_ip: ip })).status).toBe('limit') // the IP is used up
      const { inserts } = db({ ...taken, rows: [orphan(), visit(), visit()] }) // and the orphan is the 3rd visit
      expect(await book({ client_ip: ip })).toMatchObject({ status: 'created', appointment_id: 'orphan' })
      expect(inserts()).toHaveLength(0)
    })

    it.each([
      ['of another customer', orphan({ cliente_id: 'c2' })],
      ['that was cancelled', orphan({ status: 'cancelado' })],
      ['already done', orphan({ status: 'concluido' })],
      ['of the weekly plan', orphan({ recorrencia_id: 'plan-1' })],
      ['that is a travel row of the old code (one hour before, same customer)', orphan({ tipo: 'deslocamento' })],
      ['at another time', orphan({ horario_inicio: '13:00:00' })],
      ['on another day', orphan({ data: '2099-06-16' })],
    ])('a visit %s is not ours: conflict', async (_what, row) => {
      const { inserts } = db({ ...taken, rows: [row] })
      expect(await book()).toEqual({ status: 'conflict', available_times: ['10:00', '16:00'] })
      expect(inserts()).toHaveLength(0)
    })

    it('the lookup failing falls back to the normal conflict', async () => {
      db({ ...taken, rows: [orphan()], errors: { own: { code: '57014' } } })
      expect(await book()).toEqual({ status: 'conflict', available_times: ['10:00', '16:00'] })
    })
  })

  it('no address on file: missing_address, nothing written', async () => {
    const { inserts } = db({ client: { ...CLIENT, zip_code: null } })
    expect((await book()).status).toBe('missing_address')
    expect(inserts()).toHaveLength(0)
  })

  it('unknown client: error', async () => {
    db({ client: null })
    expect(await book()).toEqual({ status: 'error' })
  })

  it('insert error: error, and the log carries ids only', async () => {
    db({ insertError: { code: '23514', message: 'violates check', details: 'Failing row contains (John Smith, 7045551234)' } })
    expect(await book()).toEqual({ status: 'error' })
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toMatch(/John|7045551234|Main St/)
  })

  it('per-IP limit: the 4th booking in the hour is refused, and refused attempts do not count', async () => {
    const ip = '203.0.113.50'
    // Five attempts that never reach the insert
    for (let i = 0; i < 5; i++) {
      db()
      expect((await book({ time: '15:00', client_ip: ip })).status).toBe('conflict')
    }
    for (let i = 0; i < 3; i++) {
      db()
      expect((await book({ client_ip: ip })).status).toBe('created')
    }
    const { inserts } = db()
    expect(await book({ client_ip: ip })).toEqual({ status: 'limit' })
    expect(inserts()).toHaveLength(0)
    // Another IP has its own count
    db()
    expect((await book({ client_ip: '203.0.113.51' })).status).toBe('created')
    // No IP, or one the proxy could not tell: the IP limit is skipped, it does not block
    for (const none of [undefined, null, 'unknown']) {
      for (let i = 0; i < 4; i++) {
        db()
        expect((await book({ client_ip: none })).status).toBe('created')
      }
    }
  })

  describe('the race check after the insert', () => {
    const other = (start: string) => visit({ id: 'other', cliente_id: 'c2', data: PARAMS.date, horario_inicio: start })

    it('a visit booked at the same moment: ours is undone and the answer is conflict', async () => {
      const { deletes } = db({ rows: [other('15:00:00')] })
      const result = await book()
      expect(result.status).toBe('conflict')
      expect(result.appointment_id).toBeUndefined()
      expect(deletes()).toHaveLength(1)
      expect(deletes()[0].eq).toEqual({ id: 'appt-1' }) // ours and only ours, never the other visit
    })

    it('a travel row left by the old code on top of our time is not a clash', async () => {
      const { deletes } = db({ rows: [{ ...other('14:00:00'), tipo: 'deslocamento' }] })
      expect((await book()).status).toBe('created')
      expect(deletes()).toHaveLength(0)
    })

    it('both undid each other and the time reads open again: it is still not offered back', async () => {
      db({ rows: [other('14:00:00')] }) // the fresh list still has 14:00
      expect(await book()).toEqual({ status: 'conflict', available_times: ['10:00', '16:00'] })
    })

    it('a same-day visit that does not overlap, or a cancelled one, is not a clash', async () => {
      db({ rows: [other('10:00:00'), visit({ cliente_id: 'c2', data: PARAMS.date, horario_inicio: '14:00:00', status: 'cancelado' })] })
      expect((await book()).status).toBe('created')
    })

    it('clash and the undo fails: error (never created), logged with ids only', async () => {
      db({ rows: [other('14:00:00')], undoError: { code: '42501', message: 'denied' } })
      expect(await book()).toEqual({ status: 'error' })
      expect(logger.error).toHaveBeenCalledWith(
        'createAppointment: clash after insert and the undo failed',
        { appointmentId: 'appt-1', date: '2099-06-15', time: '14:00', code: '42501', recheckCode: undefined },
      )
    })

    it('the check itself failing: ours is undone and the answer is error, never created', async () => {
      const { deletes } = db({ errors: { recheck: { code: '57014', message: 'timeout' } } })
      expect(await book()).toEqual({ status: 'error' })
      expect(deletes()).toHaveLength(1)
      expect(deletes()[0].eq).toEqual({ id: 'appt-1' })
    })

    it('the check fails and the undo fails too: the log carries both codes and nothing personal', async () => {
      db({ errors: { recheck: { code: '57014', message: 'timeout' } }, undoError: { code: '42501', message: 'denied for John Smith' } })
      expect(await book()).toEqual({ status: 'error' })
      expect(logger.error).toHaveBeenCalledWith(
        'createAppointment: clash after insert and the undo failed',
        { appointmentId: 'appt-1', date: '2099-06-15', time: '14:00', code: '42501', recheckCode: '57014' },
      )
    })
  })
})

describe('createAppointment for a move: the new visit keeps what the old one had', () => {
  const addons = [{ codigo: 'oven', nome: 'Inside the oven', descricao: null, minutos_adicionais: 30, preco: 30 }]
  const old = (o: Row = {}) => visit({ id: 'old', tipo: 'deep', duracao_minutos: 300, addons, valor: 420, equipe_id: 'team-2', notas: 'Gate code 1234', ...o })
  const move = (o: Parameters<typeof book>[0] = {}) => book({ reschedule_from_id: 'old', service_type: 'deep', duration: 300, addons, ...o })

  it('the length and add-ons the caller sends, and the price, team and notes of the old visit', async () => {
    const { rpc, inserts } = db({ rows: [old()] })
    expect((await move()).status).toBe('created')
    expect(rpc).toHaveBeenCalledWith('get_available_slots', { p_data: PARAMS.date, p_duracao_minutos: 300, p_equipe_id: null })
    expect(inserts()[0].payload).toMatchObject({
      tipo: 'deep', duracao_minutos: 300, horario_fim_estimado: '19:00', addons, valor: 420, equipe_id: 'team-2', notas: 'Gate code 1234',
    })
  })

  // The add-on list goes with the move, so its price and the discount must too: the final price is computed from them
  it('the add-on value, the discount and the contact channel of the old visit', async () => {
    const { inserts } = db({ rows: [old({ valor_addons: 30, desconto_percentual: 10, canal_preferencia: 'whatsapp' })] })
    expect((await move()).status).toBe('created')
    expect(inserts()[0].payload).toMatchObject({ valor: 420, valor_addons: 30, desconto_percentual: 10, canal_preferencia: 'whatsapp' })
  })

  it('an old visit with none of them set leaves the columns to their defaults', async () => {
    const { inserts } = db({ rows: [old({ valor: null, valor_addons: null, desconto_percentual: null, canal_preferencia: null })] })
    await move()
    for (const column of ['valor', 'valor_addons', 'desconto_percentual', 'canal_preferencia']) expect(inserts()[0].payload).not.toHaveProperty(column)
  })

  it('notes given with the move replace the old ones', async () => {
    const { inserts } = db({ rows: [old()] })
    await move({ notes: 'Side door' })
    expect(inserts()[0].payload.notas).toBe('Side door')
  })

  it('an id of another customer\'s visit copies nothing', async () => {
    const { inserts } = db({ rows: [old({ cliente_id: 'c2' })] })
    expect((await move()).status).toBe('created')
    expect(inserts()[0].payload).toMatchObject({ equipe_id: null, notas: null })
    expect(inserts()[0].payload).not.toHaveProperty('valor')
  })

  it('the old visit cannot be read: error, nothing written', async () => {
    const { inserts } = db({ rows: [old()], errors: { kept: { code: '57014', message: 'timeout' } } })
    expect(await move()).toEqual({ status: 'error' })
    expect(inserts()).toHaveLength(0)
  })

  it('a booking that moves nothing reads no old visit and sets no price', async () => {
    const { queries, inserts } = db({ rows: [old()] })
    expect((await book()).status).toBe('created')
    expect(queries.some(q => q.table === 'agendamentos' && q.op === 'select' && q.eq.id !== undefined)).toBe(false)
    expect(inserts()[0].payload).not.toHaveProperty('valor')
  })
})

describe('getClientHistory: the visits a customer can still cancel or move', () => {
  const week = (n: number) => `2099-${String(7 + Math.floor((n * 7) / 28)).padStart(2, '0')}-${String(1 + ((n * 7) % 28)).padStart(2, '0')}`

  it('a weekly customer (13 visits ahead): the next ten, the soonest first', async () => {
    const plan = Array.from({ length: 13 }, (_, n) => visit({ id: `w${n}`, data: week(n), recorrencia_id: 'plan-1' }))
    db({ rows: [...plan].reverse() })
    const { appointments } = await new CarolServices().getClientHistory('c1')
    expect(appointments.map(a => a.id)).toEqual(['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9'])
    expect(appointments[0]).toMatchObject({ date: '2099-07-01', time: '09:00', status: 'agendado' })
  })

  it('two visits on one day are in the order of their time', async () => {
    db({ rows: [visit({ id: 'pm', horario_inicio: '14:00:00' }), visit({ id: 'am', horario_inicio: '09:00:00' })] })
    expect((await new CarolServices().getClientHistory('c1')).appointments.map(a => a.id)).toEqual(['am', 'pm'])
  })

  it('past, cancelled, moved, done and other customers\' visits take no place on the list', async () => {
    const old = Array.from({ length: 12 }, (_, n) => visit({ id: `old${n}`, data: `2000-01-${String(n + 1).padStart(2, '0')}`, status: 'concluido' }))
    db({ rows: [
      ...old, visit({ status: 'cancelado' }), visit({ status: 'reagendado' }), visit({ status: 'concluido' }), visit({ cliente_id: 'c2' }),
      visit({ id: 'next' }), visit({ id: 'later', data: '2099-08-01', status: 'confirmado' }),
    ] })
    expect((await new CarolServices().getClientHistory('c1')).appointments.map(a => a.id)).toEqual(['next', 'later'])
  })

  it('the length and the add-ons of each visit come with it (a move keeps them)', async () => {
    const addons = [{ codigo: 'oven', nome: 'Inside the oven', preco: 30 }]
    db({ rows: [visit({ id: 'deep', tipo: 'deep', duracao_minutos: 300, addons }), visit({ id: 'plain', data: '2099-08-01', addons: null })] })
    const { appointments } = await new CarolServices().getClientHistory('c1')
    expect(appointments[0]).toMatchObject({ id: 'deep', service_type: 'deep', duration_minutes: 300, addons })
    expect(appointments[1]).toMatchObject({ id: 'plain', duration_minutes: 120, addons: [] })
  })

  // 3 PM in New York on the day of the visits below: a visit of that morning may be done, whatever its status says
  describe('a visit of today', () => {
    beforeEach(() => { jest.useFakeTimers().setSystemTime(Date.parse('2099-07-01T19:00:00Z')) })
    afterEach(() => { jest.useRealTimers() })

    it('whose start time has passed is no longer on the list; one later today still is', async () => {
      db({ rows: [
        visit({ id: 'this-morning', horario_inicio: '08:00:00', status: 'confirmado' }), visit({ id: 'started-now', horario_inicio: '15:00:00' }),
        visit({ id: 'later-today', horario_inicio: '16:30:00' }), visit({ id: 'tomorrow', data: '2099-07-02', horario_inicio: '08:00:00' }),
      ] })
      expect((await new CarolServices().getClientHistory('c1')).appointments.map(a => a.id)).toEqual(['later-today', 'tomorrow'])
    })

    it('whose start time has passed cannot be cancelled (so it cannot be moved either); one later today can', async () => {
      const { cancels } = db({ rows: [visit({ id: 'this-morning', horario_inicio: '08:00:00', status: 'confirmado' }), visit({ id: 'later-today', horario_inicio: '16:30:00' })] })
      expect(await new CarolServices().cancelAppointment('this-morning', 'c1', 'Cancelled via chat')).toEqual({ status: 'not_found' })
      expect(await new CarolServices().cancelAppointment('later-today', 'c1', 'Cancelled via chat')).toEqual({ status: 'cancelled' })
      expect(cancels()).toHaveLength(2) // both asked; the database keeps the first one out
    })
  })

  it('a read that fails throws (never "no upcoming visits"), and the log carries the code only', async () => {
    db({ rows: [visit()], errors: { own: { code: '57014', message: 'canceling statement: John Smith' } } })
    await expect(new CarolServices().getClientHistory('c1')).rejects.toThrow(/^getClientHistory failed$/)
    const logged = JSON.stringify((logger.error as jest.Mock).mock.calls)
    expect(logged).toContain('57014')
    expect(logged).not.toMatch(/John|canceling/)
  })
})

describe('cancelAppointment', () => {
  const cancel = (id: string, clientId = 'c1') => new CarolServices().cancelAppointment(id, clientId, 'Cancelled via chat')

  it("cancels the customer's own upcoming visit, and only that row", async () => {
    const { cancels } = db({ rows: [visit({ id: 'mine' }), visit({ id: 'mine-too' })] })
    expect(await cancel('mine')).toEqual({ status: 'cancelled' })
    expect(cancels()).toHaveLength(1)
    expect(cancels()[0].payload).toEqual({ status: 'cancelado', motivo_cancelamento: 'Cancelled via chat' })
    expect(cancels()[0].eq).toMatchObject({ id: 'mine', cliente_id: 'c1' })
  })

  it('a visit the team already confirmed can be cancelled too', async () => {
    db({ rows: [visit({ id: 'mine', status: 'confirmado' })] })
    expect(await cancel('mine')).toEqual({ status: 'cancelled' })
  })

  it.each([
    ['of another customer', visit({ id: 'x', cliente_id: 'c2' })],
    ['that does not exist', visit({ id: 'something-else' })],
    ['already cancelled', visit({ id: 'x', status: 'cancelado' })],
    ['already done', visit({ id: 'x', status: 'concluido' })],
    ['in the past', visit({ id: 'x', data: '2000-01-03' })],
  ])('a visit %s: not_found, never cancelled', async (_what, row) => {
    db({ rows: [row] })
    expect(await cancel('x')).toEqual({ status: 'not_found' })
  })

  it('the update fails: it throws (never "cancelled", never "not_found"), and the log carries ids and the code only', async () => {
    db({ rows: [visit({ id: 'mine' })], updateError: { code: '57014', message: 'timeout', details: 'Failing row contains (John Smith, 7045551234)' } })
    await expect(cancel('mine')).rejects.toThrow()
    const logged = JSON.stringify((logger.error as jest.Mock).mock.calls)
    expect(logged).toContain('57014')
    expect(logged).not.toMatch(/John|7045551234|timeout/)
  })
})

describe('updateLead', () => {
  const ADDRESS = { endereco_completo: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' }

  it('the client row was written: updated, with the fields written', async () => {
    const { updates } = db()
    expect(await new CarolServices().updateLead('c1', ADDRESS)).toEqual({
      status: 'updated', client_id: 'c1', updated_fields: ['endereco_completo', 'zip_code'],
    })
    expect(updates()[0].payload).toEqual(ADDRESS)
  })

  it('no client has that id: not_found, never updated', async () => {
    db()
    expect(await new CarolServices().updateLead('ghost', ADDRESS)).toMatchObject({ status: 'not_found', updated_fields: [] })
  })

  it.each([{ zip_code: ' ' }, { nome: '', email: null }, { not_a_column: 'x' }, {}])('nothing to write (%j): no_changes, never updated, and no write', async empty => {
    const { updates } = db()
    expect(await new CarolServices().updateLead('c1', empty)).toMatchObject({ status: 'no_changes', client_id: 'c1', updated_fields: [] })
    expect(updates()).toHaveLength(0)
  })

  it('nothing to write and no client has that id: not_found', async () => {
    db()
    expect(await new CarolServices().updateLead('ghost', { zip_code: ' ' })).toMatchObject({ status: 'not_found', updated_fields: [] })
  })

  it('an empty value is not written and not reported as written', async () => {
    db()
    expect((await new CarolServices().updateLead('c1', { ...ADDRESS, zip_code: ' ' })).updated_fields).toEqual(['endereco_completo'])
  })

  it('the update fails: error, and the log carries the code only', async () => {
    db({ updateError: { code: '23514', message: 'violates check', details: 'Failing row contains (John Smith, 9 Oak Ave)' } })
    expect((await new CarolServices().updateLead('c1', ADDRESS)).status).toBe('error')
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toMatch(/John|Oak Ave/)
  })
})

describe('createLead', () => {
  const LEAD = { name: 'John Smith', phone: '7045551234', address: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' }
  const logged = () => JSON.stringify((['debug', 'info', 'warn', 'error'] as const).flatMap(m => (logger[m] as jest.Mock).mock.calls))

  it('creates the row and fires no tracking event of its own: the one Lead conversion is the caller\'s', async () => {
    const { queries } = db({ client: null })
    expect(await new CarolServices().createLead(LEAD)).toMatchObject({ status: 'created', client_id: 'lead-1', client_name: 'John Smith' })
    expect(queries.filter(q => q.table === 'clientes' && q.op === 'insert')).toHaveLength(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(logged()).not.toMatch(/John|Smith|7045551234|Oak Ave/)
  })

  it('a phone that already has a client: existing, nothing written, no event', async () => {
    const { queries } = db()
    expect(await new CarolServices().createLead(LEAD)).toMatchObject({ status: 'existing', client_id: 'c1' })
    expect(queries.some(q => q.op === 'insert')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('the insert fails: error, and the log carries the code only', async () => {
    db({ client: null, insertError: { code: '23505', message: 'duplicate key value', details: 'Key (telefone)=(7045551234) already exists. John Smith' } })
    const result = await new CarolServices().createLead(LEAD)
    expect(result.status).toBe('error')
    expect(result.message).not.toMatch(/duplicate|7045551234/) // the answer of /api/carol/actions carries no database text
    expect(logged()).toContain('23505')
    expect(logged()).not.toMatch(/John|Smith|7045551234|Oak Ave|duplicate/)
  })
})

describe('a phone that is on more than one client row', () => {
  const LEAD = { name: 'John Smith', phone: '7045551234', address: '9 Oak Ave, Charlotte, NC 28202', zip_code: '28202' }
  const older = { ...CLIENT, id: 'c-old', created_at: '2024-03-01T10:00:00Z' }
  const newer = { ...CLIENT, id: 'c-new', created_at: '2026-03-01T10:00:00Z' }
  const PG = { code: '57014', message: 'canceling statement: John Smith 7045551234' }
  const errors = () => JSON.stringify((logger.error as jest.Mock).mock.calls)

  it.each([[[older, newer]], [[newer, older]]])('findCustomerByPhone finds the newest row, never "not found"', async clients => {
    db({ clients })
    expect(await new CarolServices().findCustomerByPhone('7045551234')).toMatchObject({ found: true, client_id: 'c-new' })
  })

  it('a deleted row is not the customer; with only deleted rows the phone is free', async () => {
    db({ clients: [{ ...newer, deleted_at: '2026-04-01T00:00:00Z' }, older] })
    expect(await new CarolServices().findCustomerByPhone('7045551234')).toMatchObject({ found: true, client_id: 'c-old' })
    db({ clients: [{ ...newer, deleted_at: '2026-04-01T00:00:00Z' }] })
    expect(await new CarolServices().findCustomerByPhone('7045551234')).toEqual({ found: false })
  })

  it('a phone stored as it was typed is still found', async () => {
    db({ clients: [{ ...older, telefone: '(704) 555-1234' }] })
    expect(await new CarolServices().findCustomerByPhone('(704) 555-1234')).toMatchObject({ found: true, client_id: 'c-old' })
  })

  it('another phone is not found', async () => {
    db({ clients: [older, newer] })
    expect(await new CarolServices().findCustomerByPhone('7045550000')).toEqual({ found: false })
  })

  it('a lookup that fails throws: the number is never taken for a new customer', async () => {
    db({ readError: PG })
    await expect(new CarolServices().findCustomerByPhone('7045551234')).rejects.toThrow(/^findCustomerByPhone failed$/)
    expect(errors()).toContain('57014')
    expect(errors()).not.toMatch(/John|7045551234|canceling/)
  })

  it('the visits of a found customer cannot be read: it throws, never "no visits ahead"', async () => {
    db({ clients: [older], errors: { own: PG } })
    await expect(new CarolServices().findCustomerByPhone('7045551234')).rejects.toThrow(/^findCustomerByPhone failed$/)
    expect(errors()).not.toMatch(/John|7045551234|canceling/)
  })

  it('createLead: the newest row is the existing client, and no third row is written', async () => {
    const { queries } = db({ clients: [older, newer] })
    expect(await new CarolServices().createLead(LEAD)).toMatchObject({ status: 'existing', client_id: 'c-new' })
    expect(queries.some(q => q.op === 'insert')).toBe(false)
  })

  it('createLead: the phone check fails: error, and no row is written on a guess', async () => {
    const { queries } = db({ readError: PG })
    expect((await new CarolServices().createLead(LEAD)).status).toBe('error')
    expect(queries.some(q => q.op === 'insert')).toBe(false)
    expect(errors()).toContain('57014')
    expect(errors()).not.toMatch(/John|7045551234|canceling/)
  })
})

describe('logs carry ids and error codes only', () => {
  const PG = { code: '57014', message: 'canceling statement: John Smith', details: 'Failing row contains (John Smith, 7045551234, 9 Oak Ave, 28202)' }
  const logged = () => JSON.stringify((['debug', 'info', 'warn', 'error'] as const).flatMap(m => (logger[m] as jest.Mock).mock.calls))
  const clean = () => {
    expect(logged()).not.toMatch(/John|Smith|7045551234|\(704\)|Oak Ave|28202|canceling|Failing row/)
  }

  it('findCustomerByPhone does not log the phone', async () => {
    db()
    expect((await new CarolServices().findCustomerByPhone('(704) 555-1234')).found).toBe(true)
    clean()
  })

  it('scheduleCallback: no phone on the way in, the code only when the insert fails', async () => {
    db({ tableErrors: { callbacks: PG } })
    expect((await new CarolServices().scheduleCallback({ client_id: 'c1', phone: '7045551234', preferred_time: '15:00' })).status).toBe('error')
    expect(logged()).toContain('57014')
    clean()
  })

  it('checkZipCoverage: a read that fails throws (never "not covered"); the code only in the log, and not the ZIP', async () => {
    db({ tableErrors: { areas_atendidas: PG } })
    await expect(new CarolServices().checkZipCoverage('28202')).rejects.toThrow(/^checkZipCoverage failed$/)
    expect(logged()).toContain('57014')
    clean()
  })

  it('getAvailableSlots: the code only when the RPC fails, in the log and in what it throws', async () => {
    db().rpc.mockResolvedValueOnce({ data: null, error: PG })
    await expect(new CarolServices().getAvailableSlots('2099-06-15', 120)).rejects.toThrow(/^getAvailableSlots failed$/)
    expect(logged()).toContain('57014')
    clean()
  })

  it('updateSession: a write that fails is thrown to the caller, with the code only (in the log and in the error)', async () => {
    db({ tableErrors: { chat_sessions: PG } })
    const write = new CarolServices().updateSession('s1', { ...new CarolServices().getDefaultContext(), cliente_nome: 'John Smith', cliente_telefone: '7045551234' })
    await expect(write).rejects.toMatchObject({ code: '57014', message: 'updateSession failed' })
    expect(logged()).toContain('57014')
    clean()
  })

  it('updateSession: a write that works resolves', async () => {
    db()
    await expect(new CarolServices().updateSession('s1', new CarolServices().getDefaultContext())).resolves.toBeUndefined()
  })
})

describe('appendLeadNote', () => {
  const notes = (notas: string | null) => db({ client: { ...CLIENT, notas } })

  it('keeps the notes on file and adds the line after them', async () => {
    const { updates } = notes('Gate code 1234. Dog in the yard.')
    expect(await new CarolServices().appendLeadNote('c1', 'Allergy: bleach')).toEqual({
      status: 'updated', client_id: 'c1', updated_fields: ['notas'],
    })
    expect(updates()).toHaveLength(1)
    expect(updates()[0].payload).toEqual({ notas: 'Gate code 1234. Dog in the yard.\nAllergy: bleach' })
  })

  it.each([null, '', '  '])('notes on file %p: the line alone, no leading newline', async current => {
    const { updates } = notes(current)
    await new CarolServices().appendLeadNote('c1', 'Allergy: bleach')
    expect(updates()[0].payload).toEqual({ notas: 'Allergy: bleach' })
  })

  it('no client has that id: not_found, nothing written', async () => {
    const { updates } = notes('Gate code 1234')
    expect((await new CarolServices().appendLeadNote('ghost', 'Allergy: bleach')).status).toBe('not_found')
    expect(updates()).toHaveLength(0)
  })

  it('the read fails: error, nothing written (the notes on file are never replaced blind), the log carries the code only', async () => {
    const { updates } = db({ readError: { code: '57014', message: 'timeout', details: 'John Smith' } })
    expect((await new CarolServices().appendLeadNote('c1', 'Allergy: bleach')).status).toBe('error')
    expect(updates()).toHaveLength(0)
    const logged = JSON.stringify((logger.error as jest.Mock).mock.calls)
    expect(logged).toContain('57014')
    expect(logged).not.toMatch(/John|timeout|bleach/)
  })
})

describe('appendPetDetails', () => {
  // What is on file may be an instruction the team reads before a visit: a new line never replaces it
  it('keeps the pet details on file and adds what the customer wrote after them', async () => {
    const { updates } = db({ client: { ...CLIENT, pets_detalhes: '2 large dogs, keep the back gate closed' } })
    expect(await new CarolServices().appendPetDetails('c1', 'I also got a cat')).toEqual({
      status: 'updated', client_id: 'c1', updated_fields: ['tem_pets', 'pets_detalhes'],
    })
    expect(updates()).toHaveLength(1)
    expect(updates()[0].payload).toEqual({ tem_pets: true, pets_detalhes: '2 large dogs, keep the back gate closed\nI also got a cat' })
  })

  it('nothing on file: what the customer wrote alone', async () => {
    const { updates } = db({ client: { ...CLIENT, pets_detalhes: null } })
    await new CarolServices().appendPetDetails('c1', 'one cat')
    expect(updates()[0].payload).toEqual({ tem_pets: true, pets_detalhes: 'one cat' })
  })

  it('no client has that id: not_found, nothing written', async () => {
    const { updates } = db()
    expect((await new CarolServices().appendPetDetails('ghost', 'one cat')).status).toBe('not_found')
    expect(updates()).toHaveLength(0)
  })
})

describe('getAvailableSlots', () => {
  const RPC_ERROR = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }

  it('calls the one slots function with exactly its three named arguments and keeps the free starts', async () => {
    const { rpc } = db()
    rpc.mockResolvedValueOnce({
      data: [
        { slot_inicio: '08:00:00', slot_fim: '10:00:00', disponivel: false }, // inside a visit or its travel buffer
        { slot_inicio: '13:00:00', slot_fim: '15:00:00', disponivel: true },
      ],
      error: null,
    })
    const services = new CarolServices()

    expect(await services.getAvailableSlots('2099-06-15', 120)).toEqual({
      date: '2099-06-15', slots: [{ time: '13:00', end_time: '15:00' }], total: 1,
    })
    await services.getAvailableSlots('2099-06-16', 180, 'team-1')
    expect(rpc.mock.calls).toEqual([
      ['get_available_slots', { p_data: '2099-06-15', p_duracao_minutos: 120, p_equipe_id: null }],
      ['get_available_slots', { p_data: '2099-06-16', p_duracao_minutos: 180, p_equipe_id: 'team-1' }],
    ])
  })

  it('RPC error: it rejects, so "could not check" never reads as "no free time"', async () => {
    db().rpc.mockResolvedValueOnce(RPC_ERROR)
    await expect(new CarolServices().getAvailableSlots('2099-06-15', 120)).rejects.toThrow('getAvailableSlots failed')
  })

  it('RPC error while booking: error, nothing written, no throw', async () => {
    const { rpc, inserts } = db()
    rpc.mockResolvedValueOnce(RPC_ERROR)
    expect(await new CarolServices().createAppointment(PARAMS)).toEqual({ status: 'error' })
    expect(inserts()).toHaveLength(0)
  })

  it('listing several days, every day fails: it rejects (Carol says she had trouble checking, not "no open times")', async () => {
    db().rpc.mockResolvedValue(RPC_ERROR)
    await expect(new CarolServices().getAvailableSlotsMultiDay('2099-06-15', 3, 120)).rejects.toThrow('getAvailableSlotsMultiDay failed')
  })

  it('listing several days, one day fails: the days that worked are kept', async () => {
    db({ slots: ['10:00'] }).rpc.mockResolvedValueOnce(RPC_ERROR) // 2099-06-15 fails, the 16th and 17th answer
    const result = await new CarolServices().getAvailableSlotsMultiDay('2099-06-15', 3, 120)
    expect(result.days.map(day => day.date)).toEqual(['2099-06-16', '2099-06-17'])
    expect(result.total_available).toBe(2)
  })

  it('listing several days leaves out the weekdays the settings close, not only Sunday', async () => {
    db({ slots: ['10:00'], config: [{ chave: 'operating_days', valor: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] }] })
    // 2099-06-19 is a Friday: Saturday and Sunday are not asked
    const result = await new CarolServices().getAvailableSlotsMultiDay('2099-06-19', 4, 120)
    expect(result.days.map(day => day.date)).toEqual(['2099-06-19', '2099-06-22'])
  })
})

describe('getServiceDuration: the length the owner set on the Servicos screen, the one the admin form uses', () => {
  const stored = [{ codigo: 'regular', duracao_base_minutos: 180 }, { codigo: 'deep', duracao_base_minutos: 300 }, { codigo: 'office', duracao_base_minutos: 0 }]

  it('reads the stored minutes of that service', async () => {
    db({ serviceTypes: stored })
    expect(await new CarolServices().getServiceDuration('deep')).toBe(300)
    expect(await new CarolServices().getServiceDuration('regular')).toBe(180)
  })

  it('no row for the service, no usable number, or a failed read: the fixed table', async () => {
    db({ serviceTypes: stored })
    expect(await new CarolServices().getServiceDuration('visit')).toBe(60)
    expect(await new CarolServices().getServiceDuration('office')).toBe(120)
    db({ tableErrors: { servicos_tipos: { code: '57014', message: 'timeout' } } })
    expect(await new CarolServices().getServiceDuration('deep')).toBe(180)
  })

  // 1800 typed for 180: no time of the day would fit it, and Carol would say every day is full
  it('a stored length longer than the working day (08:00 to 18:00) is a typo: the fixed table, and a warning', async () => {
    db({ serviceTypes: [{ codigo: 'regular', duracao_base_minutos: 1800 }, { codigo: 'deep', duracao_base_minutos: 601 }, { codigo: 'move_in_out', duracao_base_minutos: 600 }] })
    ;(logger.warn as jest.Mock).mockClear()
    expect(await new CarolServices().getServiceDuration('regular')).toBe(120)
    expect(await new CarolServices().getServiceDuration('deep')).toBe(180)
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(await new CarolServices().getServiceDuration('move_in_out')).toBe(600) // the whole day still fits
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })
})

describe('sendVerificationCode', () => {
  const sms = sendSMS as jest.Mock
  const logged = () => JSON.stringify((['debug', 'info', 'warn', 'error'] as const).map(l => (logger[l] as jest.Mock).mock.calls))
  // The limit is counted per phone in memory: each test uses its own number
  let n = 0
  const nextPhone = () => `70455500${String(++n).padStart(2, '0')}`

  beforeEach(() => {
    jest.clearAllMocks()
    sms.mockResolvedValue({ success: true, messageSid: 'SM1' })
  })

  it('texts a 6-digit code and returns only its hash and a 10-minute expiry', async () => {
    const phone = nextPhone()
    const before = Date.now()
    const result = await new CarolServices().sendVerificationCode(phone, 'session-1')

    expect(sms).toHaveBeenCalledTimes(1)
    const [to, body] = sms.mock.calls[0] as [string, string]
    expect(to).toBe(phone)
    const code = /^Chesque Premium Cleaning: your verification code is (\d{6})\. It expires in 10 minutes\.$/.exec(body)?.[1]
    expect(code).toBeDefined()
    expect(Number(code)).toBeGreaterThanOrEqual(100000)
    expect(result).toEqual({ sent: true, codeHash: hashVerificationCode(code as string, 'session-1'), expiresAt: expect.any(String) })
    expect(result.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(result.codeHash).not.toBe(hashVerificationCode(code as string, 'session-2')) // salted with the session
    const ttl = Date.parse(result.expiresAt as string) - before
    expect(ttl).toBeGreaterThanOrEqual(10 * 60_000)
    expect(ttl).toBeLessThan(10 * 60_000 + 5_000)
    expect(JSON.stringify(result)).not.toContain(code as string)
    expect(logged()).not.toContain(code as string)
    expect(logged()).not.toContain(phone)
  })

  it('the same phone written another way shares the limit: the 4th code in an hour is not sent', async () => {
    const phone = nextPhone()
    const services = new CarolServices()
    const written = [phone, `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}`, `+1${phone}`]
    for (const p of written) expect((await services.sendVerificationCode(p, 's')).sent).toBe(true)

    expect(await services.sendVerificationCode(phone, 'another-session')).toEqual({ sent: false })
    expect(sms).toHaveBeenCalledTimes(3)
    expect(logger.warn).toHaveBeenCalledWith('sendVerificationCode: refused', { sessionId: 'another-session', reason: 'rate_limit' })
    expect(logged()).not.toContain(phone)
    // Another phone is not affected
    expect((await services.sendVerificationCode(nextPhone(), 's')).sent).toBe(true)
  })

  it.each([
    ['Twilio is not configured', () => Promise.resolve({ success: false, error: 'Twilio not configured' })],
    ['the SMS fails', () => Promise.resolve({ success: false, error: 'The number +17045550000 is unverified' })],
    ['sendSMS throws', () => Promise.reject(new Error('network'))],
  ])('%s: sent false, no hash, and the log has neither the phone nor the code', async (_why, outcome) => {
    const phone = nextPhone()
    sms.mockImplementation(outcome)
    expect(await new CarolServices().sendVerificationCode(phone, 'session-1')).toEqual({ sent: false })
    expect(logger.warn).toHaveBeenCalledWith('sendVerificationCode: refused', { sessionId: 'session-1', reason: 'sms_failed' })
    const code = /is (\d{6})\./.exec(sms.mock.calls[0][1])?.[1] as string
    expect(logged()).not.toContain(code)
    expect(logged()).not.toContain(phone)
    expect(logged()).not.toContain('7045550000')
  })

  it('a number that is not a US phone gets no SMS', async () => {
    expect(await new CarolServices().sendVerificationCode('12345', 'session-1')).toEqual({ sent: false })
    expect(sms).not.toHaveBeenCalled()
  })

  it('a phone over its own limit does not use up the limit of everyone', async () => {
    const phone = nextPhone()
    const services = new CarolServices()
    for (let i = 0; i < 3; i++) await services.sendVerificationCode(phone, 's')
    sms.mockClear()
    for (let i = 0; i < 40; i++) expect((await services.sendVerificationCode(phone, 's')).sent).toBe(false)
    expect(sms).not.toHaveBeenCalled()
    // 40 refused requests later another phone still gets its code
    expect((await services.sendVerificationCode(nextPhone(), 's')).sent).toBe(true)
  })

  it('30 codes an hour for everyone together: the 31st is refused whatever the phone, like the per-phone limit', async () => {
    // A later hour for the limiter: its count starts at zero here, and nothing full is left behind for other tests
    const start = Date.now() + 2 * 60 * 60_000
    const now = jest.spyOn(Date, 'now').mockReturnValue(start)
    try {
      const services = new CarolServices()
      expect((await services.sendVerificationCode(nextPhone(), 's')).sent).toBe(true)
      // The other 29 of the hour, with the limiter's own helper
      for (let i = 0; i < 29; i++) expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(true)

      sms.mockClear()
      const phone = nextPhone() // a number that never got a code
      expect(await services.sendVerificationCode(phone, 'session-31')).toEqual({ sent: false })
      expect(sms).not.toHaveBeenCalled()
      expect(logger.warn).toHaveBeenCalledWith('sendVerificationCode: refused', { sessionId: 'session-31', reason: 'global_limit' })
      expect(logged()).not.toContain(phone)

      // The hour is over: codes are texted again
      now.mockReturnValue(start + 61 * 60_000)
      expect((await services.sendVerificationCode(nextPhone(), 's')).sent).toBe(true)
    } finally {
      now.mockRestore()
    }
  })
  it('a phone refused by the limit of everyone keeps its own 3 codes for the hour', async () => {
    // Another later hour than the test above (it left one code counted in its own)
    const start = Date.now() + 6 * 60 * 60_000
    const now = jest.spyOn(Date, 'now').mockReturnValue(start)
    try {
      for (let i = 0; i < 30; i++) expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(true)

      const phone = nextPhone()
      const services = new CarolServices()
      for (let i = 0; i < 5; i++) expect(await services.sendVerificationCode(phone, 'session-g')).toEqual({ sent: false })
      expect(sms).not.toHaveBeenCalled()
      expect(logger.warn).toHaveBeenLastCalledWith('sendVerificationCode: refused', { sessionId: 'session-g', reason: 'global_limit' })

      // None of the five was counted against the phone: all 3 of its hour are still there
      for (let i = 0; i < 3; i++) expect(checkRateLimit(phone, RATE_LIMITS.smsCode)).toBe(true)
      expect(checkRateLimit(phone, RATE_LIMITS.smsCode)).toBe(false)

      // Leave an open hour behind, not a full one
      now.mockReturnValue(start + 61 * 60_000)
      expect(checkRateLimit(SMS_CODE_GLOBAL_KEY, RATE_LIMITS.smsCodeGlobal)).toBe(true)
    } finally {
      now.mockRestore()
    }
  })
})
