jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}))

import { logger } from '@/lib/logger'
import { generateRecurringAppointments, occurrences } from '../recurrences'

// Stored format (schema CHECK on dia_preferido, the client modals and the Agenda form): English lower-case names.
// servicos_por_dia is stored as a list of { dia, servico } (the client modals); the map form is accepted too.
const base = {
  frequencia: 'weekly',
  dia_preferido: 'monday',
  dias_semana: null as string[] | null,
  servicos_por_dia: null as unknown,
  tipo_servico: 'regular',
  data_inicio: '2026-12-01',
  data_fim: null as string | null,
}
const dates = (rec: Parameters<typeof occurrences>[0], from: string, to: string) =>
  occurrences(rec, from, to).map((o) => o.date)

describe('occurrences', () => {
  it('weekly: every week on the chosen day', () => {
    expect(dates(base, '2026-12-07', '2026-12-21')).toEqual(['2026-12-07', '2026-12-14', '2026-12-21'])
  })

  it('several weekdays, each with its own service', () => {
    const rec = { ...base, dias_semana: ['monday', 'thursday'] }
    const expected = [
      { date: '2026-12-07', service: 'regular' },
      { date: '2026-12-10', service: 'deep' },
    ]
    expect(occurrences({ ...rec, servicos_por_dia: [{ dia: 'thursday', servico: 'deep' }] }, '2026-12-07', '2026-12-13')).toEqual(expected)
    expect(occurrences({ ...rec, servicos_por_dia: { thursday: 'deep' } }, '2026-12-07', '2026-12-13')).toEqual(expected)
  })

  it('biweekly: alternate weeks from data_inicio', () => {
    expect(dates({ ...base, frequencia: 'biweekly', data_inicio: '2026-12-07' }, '2026-12-07', '2027-01-04'))
      .toEqual(['2026-12-07', '2026-12-21', '2027-01-04'])
  })

  it('monthly: same position in the month (2nd Tuesday)', () => {
    // The brief's case has dia_preferido 'monday' with a Tuesday data_inicio; the day is set to match its comment.
    expect(dates({ ...base, frequencia: 'monthly', dia_preferido: 'tuesday', data_inicio: '2026-12-08' }, '2026-12-08', '2027-02-28'))
      .toEqual(['2026-12-08', '2027-01-12', '2027-02-09'])
  })

  it('stops at data_fim; an expired data_fim gives nothing', () => {
    expect(dates({ ...base, data_fim: '2026-12-10' }, '2026-12-07', '2026-12-21')).toEqual(['2026-12-07'])
    expect(occurrences({ ...base, data_fim: '2026-11-30' }, '2026-12-07', '2026-12-21')).toEqual([])
  })

  it('returns every week once across the DST changes of March 8 and November 1, 2026', () => {
    // Jest cannot switch the zone from inside a test: to exercise the DST path run the file with
    // TZ=America/New_York set in the shell (done when this was written; also UTC, Sao_Paulo, Auckland,
    // Kiritimati, and Havana and Beirut, whose DST change skips midnight itself).
    const rec = { ...base, data_inicio: '2026-01-01', dias_semana: ['sunday', 'monday'], dia_preferido: 'sunday' }
    expect(dates(rec, '2026-03-01', '2026-03-16'))
      .toEqual(['2026-03-01', '2026-03-02', '2026-03-08', '2026-03-09', '2026-03-15', '2026-03-16'])
    expect(dates(rec, '2026-10-25', '2026-11-09'))
      .toEqual(['2026-10-25', '2026-10-26', '2026-11-01', '2026-11-02', '2026-11-08', '2026-11-09'])
    expect(dates({ ...rec, frequencia: 'biweekly', dias_semana: ['sunday'], data_inicio: '2026-02-22' }, '2026-02-22', '2026-04-05'))
      .toEqual(['2026-02-22', '2026-03-08', '2026-03-22', '2026-04-05'])
  })

  it('biweekly with two weekdays: all chosen days of an "on" week', () => {
    // data_inicio is a Wednesday: Monday of that week is before the start, Thursday is the first visit.
    const rec = { ...base, frequencia: 'biweekly', dias_semana: ['monday', 'thursday'], data_inicio: '2026-12-09' }
    expect(dates(rec, '2026-12-07', '2027-01-10'))
      .toEqual(['2026-12-10', '2026-12-21', '2026-12-24', '2027-01-04', '2027-01-07'])
  })

  it('biweekly: the first chosen weekday on or after data_inicio starts the count (same phase as the old job)', () => {
    // data_inicio on a Friday, visits on Monday: first visit the next Monday, then every 14 days.
    expect(dates({ ...base, frequencia: 'biweekly', data_inicio: '2026-12-11' }, '2026-12-07', '2027-01-15'))
      .toEqual(['2026-12-14', '2026-12-28', '2027-01-11'])
  })

  it('monthly "5th Friday" skips a month without one', () => {
    const rec = { ...base, frequencia: 'monthly', dia_preferido: 'friday', data_inicio: '2027-01-29' }
    expect(dates(rec, '2027-01-29', '2027-05-31')).toEqual(['2027-01-29', '2027-04-30'])
  })

  it('never before data_inicio', () => {
    expect(dates({ ...base, data_inicio: '2026-12-16' }, '2026-12-07', '2026-12-28')).toEqual(['2026-12-21', '2026-12-28'])
  })

  it('from after to gives nothing', () => {
    expect(occurrences(base, '2026-12-21', '2026-12-07')).toEqual([])
  })

  it('old-style recurrence: only dia_preferido', () => {
    const old = { ...base, dia_preferido: 'thursday', servicos_por_dia: [] }
    expect(dates(old, '2026-12-07', '2026-12-20')).toEqual(['2026-12-10', '2026-12-17'])
    // dias_semana has a column default of ['monday']: a row saved without it must still follow dia_preferido.
    expect(dates({ ...old, dias_semana: ['monday'] }, '2026-12-07', '2026-12-20')).toEqual(['2026-12-10', '2026-12-17'])
    expect(dates({ ...old, dias_semana: [] }, '2026-12-07', '2026-12-20')).toEqual(['2026-12-10', '2026-12-17'])
  })

  it('unknown frequency or no usable weekday gives nothing', () => {
    expect(occurrences({ ...base, frequencia: 'one_time' }, '2026-12-07', '2026-12-21')).toEqual([])
    expect(occurrences({ ...base, dia_preferido: 'segunda' }, '2026-12-07', '2026-12-21')).toEqual([])
    expect(occurrences({ ...base, dia_preferido: null }, '2026-12-07', '2026-12-21')).toEqual([])
  })
})

// ── generateRecurringAppointments: Supabase mocked at the boundary ─────────────────────────────────────────

type Row = Record<string, any>
const PAGE = 1000 // PostgREST never returns more rows than this per request

function fakeSupabase(recs: Row[], visits: Row[] = []) {
  const calls = { reads: 0, inserts: [] as Row[][], updates: [] as Row[] }
  const insertErrors: (Row | null)[] = []
  const state = { updateError: null as Row | null, beforeInsert: undefined as undefined | (() => void) }

  const run = (table: string, q: Row) => {
    if (table === 'recorrencias' && q.op === 'select') {
      return { data: recs.filter((r) => r.ativo === true), error: null }
    }
    if (table === 'agendamentos' && q.op === 'select') {
      calls.reads++
      const rows = visits
        .filter((v) => v.recorrencia_id && v.data >= q.lo && v.data <= q.hi)
        .slice(q.range[0], Math.min(q.range[1] + 1, q.range[0] + PAGE))
      return { data: rows, error: null }
    }
    if (table === 'agendamentos' && q.op === 'insert') {
      state.beforeInsert?.()
      calls.inserts.push(q.rows)
      const error = insertErrors.shift() ?? null
      if (!error) visits.push(...q.rows)
      return { error }
    }
    if (table === 'recorrencias' && q.op === 'update') {
      calls.updates.push({ id: q.eq[1], ...q.patch })
      return { error: state.updateError }
    }
    throw new Error(`unexpected call: ${table} ${q.op}`)
  }

  const from = (table: string) => {
    const q: Row = { op: 'select', lo: '', hi: '9999', range: [0, PAGE - 1] }
    const chain: Row = {
      select: () => chain,
      not: () => chain,
      order: () => chain,
      eq: (col: string, val: unknown) => { q.eq = [col, val]; return chain },
      gte: (_c: string, v: string) => { q.lo = v; return chain },
      lte: (_c: string, v: string) => { q.hi = v; return chain },
      range: (a: number, b: number) => { q.range = [a, b]; return chain },
      insert: (rows: Row[]) => { q.op = 'insert'; q.rows = rows; return chain },
      update: (patch: Row) => { q.op = 'update'; q.patch = patch; return chain },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        new Promise((resolve) => resolve(run(table, q))).then(ok, ko),
    }
    return chain
  }

  return { client: { from } as any, calls, visits, insertErrors, state }
}

const TODAY = '2026-12-07' // a Monday; the window is 2026-12-08 .. 2027-02-05
const rec = (over: Row = {}): Row => ({
  id: 'rec-1',
  cliente_id: 'cli-1',
  ativo: true,
  ...base,
  horario: '13:00:00',
  duracao_minutos: 120,
  valor: 150,
  ultimo_agendamento: null,
  ...over,
})
const MONDAYS = ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01']

describe('generateRecurringAppointments', () => {
  beforeEach(() => jest.clearAllMocks())

  it('inserts every missing visit in one call, with the columns the old job wrote', async () => {
    const db = fakeSupabase([
      rec(),
      rec({ id: 'rec-2', cliente_id: 'cli-2', dias_semana: ['monday', 'thursday'], servicos_por_dia: [{ dia: 'thursday', servico: 'deep' }], duracao_minutos: null }),
      rec({ id: 'rec-off', ativo: false }),
    ])
    const result = await generateRecurringAppointments(db.client, TODAY)

    expect(db.calls.inserts).toHaveLength(1)
    const rows = db.calls.inserts[0]
    expect(result).toEqual({ created: rows.length })
    expect(rows.filter((r) => r.recorrencia_id === 'rec-1').map((r) => r.data)).toEqual(MONDAYS) // never today (12-07)
    expect(rows.filter((r) => r.recorrencia_id === 'rec-2')).toHaveLength(8 + 9)
    expect(rows.some((r) => r.recorrencia_id === 'rec-off')).toBe(false)
    expect(rows[0]).toEqual({
      cliente_id: 'cli-1',
      recorrencia_id: 'rec-1',
      e_recorrente: true,
      tipo: 'regular',
      data: '2026-12-14',
      horario_inicio: '13:00:00',
      horario_fim_estimado: '15:00',
      duracao_minutos: 120,
      valor: 150,
      status: 'agendado',
    })
    const thursday = rows.find((r) => r.recorrencia_id === 'rec-2' && r.data === '2026-12-10')
    expect(thursday).toMatchObject({ tipo: 'deep', duracao_minutos: 180, horario_fim_estimado: '16:00' })
    expect(rows.every((r) => r.data > TODAY && r.data <= '2027-02-05')).toBe(true)

    expect(db.calls.updates).toEqual(expect.arrayContaining([
      { id: 'rec-1', ultimo_agendamento: '2027-02-01' },
      { id: 'rec-2', ultimo_agendamento: '2027-02-04' },
    ]))
    expect(db.calls.updates).toHaveLength(2)
  })

  it('creates nothing on a second run', async () => {
    const db = fakeSupabase([rec()])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.updates).toHaveLength(1)
  })

  it('second run creates nothing even when the existing visits do not fit in one page', async () => {
    const everyDay = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
    const recs = Array.from({ length: 20 }, (_, i) => rec({ id: `rec-${i}`, cliente_id: `cli-${i}`, dias_semana: everyDay }))
    const db = fakeSupabase(recs)
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 1200 })
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
  })

  it('does not re-create a day that already has a visit, whatever its status or time', async () => {
    const db = fakeSupabase([rec()], [
      { recorrencia_id: 'rec-1', data: '2026-12-14', status: 'cancelado', horario_inicio: '13:00:00' },
      { recorrencia_id: 'rec-1', data: '2026-12-21', status: 'agendado', horario_inicio: '09:00:00' },
    ])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 6 })
    expect(db.calls.reads).toBe(1)
    expect(db.calls.inserts[0].map((r) => r.data)).toEqual(MONDAYS.slice(2))
  })

  it('stops at data_fim and ignores an expired recurrence', async () => {
    const db = fakeSupabase([rec({ data_fim: '2026-12-22' }), rec({ id: 'rec-old', data_fim: '2026-11-30' })])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 2 })
    expect(db.calls.inserts[0].map((r) => `${r.recorrencia_id} ${r.data}`)).toEqual(['rec-1 2026-12-14', 'rec-1 2026-12-21'])
  })

  it('old-style recurrence (only dia_preferido, default dias_semana) keeps generating on its day', async () => {
    const db = fakeSupabase([rec({ dia_preferido: 'thursday', dias_semana: ['monday'], servicos_por_dia: [] })])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 9 })
    expect(db.calls.inserts[0][0]).toMatchObject({ data: '2026-12-10', tipo: 'regular' })
  })

  it('skips an unusable recurrence with one log line and still processes the others', async () => {
    const db = fakeSupabase([
      rec({ id: 'rec-bad-freq', frequencia: 'yearly' }),
      rec({ id: 'rec-bad-day', dia_preferido: 'segunda' }),
      rec({ id: 'rec-bad-time', horario: null }),
      rec(),
    ])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    expect(db.calls.inserts[0].every((r) => r.recorrencia_id === 'rec-1')).toBe(true)
    const warned = (logger.warn as jest.Mock).mock.calls.map(([, ctx]) => ctx.recurrenceId)
    expect(warned.sort()).toEqual(['rec-bad-day', 'rec-bad-freq', 'rec-bad-time'])
  })

  it('insert error: nothing reported as created, ultimo_agendamento untouched', async () => {
    const db = fakeSupabase([rec()])
    db.insertErrors.push({ code: '23514', message: 'check violation' })
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'insert_failed' })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.updates).toHaveLength(0)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('unique violation (another run got there first): one re-read, then only what is still missing', async () => {
    const db = fakeSupabase([rec()])
    db.insertErrors.push({ code: '23505', message: 'duplicate key' })
    // the other run commits three of the days between our read and our insert
    db.state.beforeInsert = () => {
      db.state.beforeInsert = undefined
      db.visits.push(...MONDAYS.slice(0, 3).map((data) => ({ recorrencia_id: 'rec-1', data, status: 'agendado' })))
    }
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 5 })
    expect(db.calls.reads).toBe(2)
    expect(db.calls.inserts).toHaveLength(2)
    expect(db.calls.inserts[0]).toHaveLength(8)
    expect(db.calls.inserts[1].map((r) => r.data)).toEqual(MONDAYS.slice(3))
    expect(db.calls.updates).toEqual([{ id: 'rec-1', ultimo_agendamento: '2027-02-01' }])
  })

  it('a second unique violation is returned as an error', async () => {
    const db = fakeSupabase([rec()])
    db.insertErrors.push({ code: '23505' }, { code: '23505' })
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'insert_failed' })
    expect(db.calls.inserts).toHaveLength(2)
    expect(db.calls.updates).toHaveLength(0)
  })

  it('a failed ultimo_agendamento update is logged; the visits still count', async () => {
    const db = fakeSupabase([rec({ ultimo_agendamento: '2027-03-01' }), rec({ id: 'rec-2', cliente_id: 'cli-2' })])
    db.state.updateError = { code: '42501' }
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 16 })
    // rec-1 already points past the window: it is never moved backwards
    expect(db.calls.updates).toEqual([{ id: 'rec-2', ultimo_agendamento: '2027-02-01' }])
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('logs ids and counts only', async () => {
    const db = fakeSupabase([rec({ id: 'rec-bad', frequencia: 'yearly' }), rec()])
    db.insertErrors.push({ code: '23514', message: 'row for Jane Doe, 123 Main St', details: '7045551234' })
    await generateRecurringAppointments(db.client, TODAY)
    const logged = JSON.stringify([...(logger.warn as jest.Mock).mock.calls, ...(logger.error as jest.Mock).mock.calls])
    expect(logged).not.toMatch(/Jane|Main St|7045551234/)
  })
})
