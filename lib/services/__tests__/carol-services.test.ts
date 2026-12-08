// lib/services/__tests__/carol-services.test.ts
// createAppointment with the Supabase client mocked: what is checked before the insert, and what is written.

import { CarolServices } from '../carol-services'
import { createAdminClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logger'

jest.mock('@/lib/supabase/server', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }))

type Query = { table: string; op: 'select' | 'insert' | 'update' | 'delete'; payload?: any; count?: boolean }

/** A Supabase client that records every query and answers it from `answer`. Filters are chainable and ignored. */
function fakeDb(answer: (q: Query) => unknown, slots: string[]) {
  const queries: Query[] = []
  const from = (table: string) => {
    const q: Query = { table, op: 'select' }
    queries.push(q)
    const builder: any = new Proxy({}, {
      get: (_target, prop) => {
        if (prop === 'then') return (ok: any, fail: any) => Promise.resolve(answer(q)).then(ok, fail)
        return (...args: any[]) => {
          if (prop === 'insert' || prop === 'update' || prop === 'delete') { q.op = prop; q.payload = args[0] }
          if (prop === 'select' && args[1]?.count) q.count = true
          return builder
        }
      },
    })
    return builder
  }
  const rpc = jest.fn(async (_name: string, _args: unknown) => ({
    data: slots.map(t => ({ slot_inicio: `${t}:00`, slot_fim: `${t}:00`, disponivel: true })), error: null,
  }))
  ;(createAdminClient as jest.Mock).mockReturnValue({ from, rpc })
  return { queries, rpc, inserts: () => queries.filter(q => q.table === 'agendamentos' && q.op === 'insert') }
}

const CLIENT = {
  id: 'c1', nome: 'John Smith', telefone: '7045551234', endereco_completo: '123 Main St, Fort Mill, SC', cidade: 'Fort Mill', zip_code: '29708',
}
const PARAMS = { client_id: 'c1', service_type: 'regular', date: '2099-06-15', time: '14:00', duration: 120 }

function db(o: { client?: unknown; future?: number; slots?: string[]; insertError?: unknown; sameDay?: unknown[]; undoError?: unknown } = {}) {
  return fakeDb(q => {
    if (q.table === 'clientes') return { data: o.client === undefined ? CLIENT : o.client, error: null }
    if (q.table !== 'agendamentos') return { data: null, error: null }
    if (q.op === 'insert') return o.insertError ? { data: null, error: o.insertError } : { data: { id: 'appt-1' }, error: null }
    if (q.op === 'delete') return { error: o.undoError ?? null }
    if (q.count) return { count: o.future ?? 0, error: null }
    return { data: o.sameDay ?? [], error: null } // the re-check after the insert
  }, o.slots ?? ['10:00', '14:00', '16:00'])
}

const fetchSpy = jest.fn()
beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchSpy as unknown as typeof fetch
})

describe('createAppointment', () => {
  it('books an open time: one row, no travel row, no tracking event of its own', async () => {
    const { rpc, inserts } = db()
    const result = await new CarolServices().createAppointment(PARAMS)

    expect(result).toEqual({
      status: 'created', appointment_id: 'appt-1',
      details: { client_name: 'John Smith', service: 'regular', date: '2099-06-15', time: '14:00', duration: 120, address: CLIENT.endereco_completo },
    })
    expect(rpc).toHaveBeenCalledWith('get_available_slots', { p_data: '2099-06-15', p_duracao: 120, p_equipe_id: null })
    expect(inserts()).toHaveLength(1)
    expect(inserts()[0].payload).toMatchObject({
      cliente_id: 'c1', tipo: 'regular', data: '2099-06-15', horario_inicio: '14:00', horario_fim_estimado: '16:00', status: 'agendado',
    })
    expect(inserts().some(q => q.payload.tipo === 'deslocamento')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled() // the Schedule conversion is the handler's, fired once
  })

  it('compares the time as HH:MM', async () => {
    const { inserts } = db()
    expect((await new CarolServices().createAppointment({ ...PARAMS, time: '14:00:00' })).status).toBe('created')
    expect(inserts()[0].payload.horario_inicio).toBe('14:00')
  })

  it.each(['15:00', '2pm', ''])('time %p is not in the slot list: conflict with the open times, nothing written', async time => {
    const { inserts } = db()
    expect(await new CarolServices().createAppointment({ ...PARAMS, time })).toEqual({
      status: 'conflict', available_times: ['10:00', '14:00', '16:00'],
    })
    expect(inserts()).toHaveLength(0)
  })

  it('3 future visits: limit, before any slot check or write', async () => {
    const { rpc, inserts } = db({ future: 3 })
    expect(await new CarolServices().createAppointment(PARAMS)).toEqual({ status: 'limit' })
    expect(rpc).not.toHaveBeenCalled()
    expect(inserts()).toHaveLength(0)
  })

  it('2 future visits still book', async () => {
    db({ future: 2 })
    expect((await new CarolServices().createAppointment(PARAMS)).status).toBe('created')
  })

  it('no address on file: missing_address, nothing written', async () => {
    const { inserts } = db({ client: { ...CLIENT, zip_code: null } })
    expect((await new CarolServices().createAppointment(PARAMS)).status).toBe('missing_address')
    expect(inserts()).toHaveLength(0)
  })

  it('unknown client: error', async () => {
    db({ client: null })
    expect(await new CarolServices().createAppointment(PARAMS)).toEqual({ status: 'error' })
  })

  it('insert error: error, and the log carries ids only', async () => {
    db({ insertError: { code: '23514', message: 'violates check', details: 'Failing row contains (John Smith, 7045551234)' } })
    expect(await new CarolServices().createAppointment(PARAMS)).toEqual({ status: 'error' })
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toMatch(/John|7045551234|Main St/)
  })

  it('per-IP limit: the 4th booking in the hour is refused, and refused attempts do not count', async () => {
    const services = new CarolServices()
    const ip = '203.0.113.50'
    // Five attempts that never reach the insert
    for (let i = 0; i < 5; i++) {
      db()
      expect((await services.createAppointment({ ...PARAMS, time: '15:00', client_ip: ip })).status).toBe('conflict')
    }
    for (let i = 0; i < 3; i++) {
      db()
      expect((await new CarolServices().createAppointment({ ...PARAMS, client_ip: ip })).status).toBe('created')
    }
    const { inserts } = db()
    expect(await new CarolServices().createAppointment({ ...PARAMS, client_ip: ip })).toEqual({ status: 'limit' })
    expect(inserts()).toHaveLength(0)
    // Another IP has its own count
    db()
    expect((await new CarolServices().createAppointment({ ...PARAMS, client_ip: '203.0.113.51' })).status).toBe('created')
    // No IP, or one the proxy could not tell: the IP limit is skipped, it does not block
    for (const none of [undefined, null, 'unknown']) {
      for (let i = 0; i < 4; i++) {
        db()
        expect((await new CarolServices().createAppointment({ ...PARAMS, client_ip: none })).status).toBe('created')
      }
    }
  })

  it('a visit booked at the same moment: ours is undone and the answer is conflict', async () => {
    const { queries } = db({ sameDay: [{ id: 'other', horario_inicio: '15:00:00', duracao_minutos: 120 }] })
    const result = await new CarolServices().createAppointment(PARAMS)
    expect(result.status).toBe('conflict')
    expect(result.appointment_id).toBeUndefined()
    expect(queries.filter(q => q.table === 'agendamentos' && q.op === 'delete')).toHaveLength(1)
  })

  it('a same-day visit that does not overlap is not a clash', async () => {
    db({ sameDay: [{ id: 'other', horario_inicio: '10:00:00', duracao_minutos: 120 }] })
    expect((await new CarolServices().createAppointment(PARAMS)).status).toBe('created')
  })

  it('clash and the undo fails: error (never created), logged with ids only', async () => {
    db({ sameDay: [{ id: 'other', horario_inicio: '14:00:00', duracao_minutos: 120 }], undoError: { code: '42501', message: 'denied' } })
    expect(await new CarolServices().createAppointment(PARAMS)).toEqual({ status: 'error' })
    expect(logger.error).toHaveBeenCalledWith(
      'createAppointment: clash after insert and the undo failed',
      { appointmentId: 'appt-1', date: '2099-06-15', time: '14:00', code: '42501' },
    )
  })
})

describe('getAvailableSlots', () => {
  const RPC_ERROR = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } as any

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
      ['get_available_slots', { p_data: '2099-06-15', p_duracao: 120, p_equipe_id: null }],
      ['get_available_slots', { p_data: '2099-06-16', p_duracao: 180, p_equipe_id: 'team-1' }],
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

  it('RPC error while listing several days: no days, no throw', async () => {
    db().rpc.mockResolvedValue(RPC_ERROR)
    expect(await new CarolServices().getAvailableSlotsMultiDay('2099-06-15', 3, 120)).toEqual({
      days: [], duration_requested: 120, total_available: 0,
    })
  })
})
