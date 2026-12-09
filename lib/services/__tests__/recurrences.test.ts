jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}))

import { logger } from '@/lib/logger'
import { generateRecurringAppointments, occurrences, startContractPlan } from '../recurrences'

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

  it('monthly from a 5th Friday means the last Friday of each month', () => {
    const rec = { ...base, frequencia: 'monthly', dia_preferido: 'friday', data_inicio: '2027-01-29' }
    expect(dates(rec, '2027-01-29', '2027-05-31')).toEqual(['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30', '2027-05-28'])
  })

  it('monthly from a 4th Friday stays the 4th, also in a month with five', () => {
    const rec = { ...base, frequencia: 'monthly', dia_preferido: 'friday', data_inicio: '2027-02-26' }
    expect(dates(rec, '2027-02-26', '2027-04-30')).toEqual(['2027-02-26', '2027-03-26', '2027-04-23'])
  })

  it('biweekly keeps its phase when the range starts later', () => {
    const rec = { ...base, frequencia: 'biweekly', data_inicio: '2026-12-07' }
    expect(dates(rec, '2026-12-15', '2027-01-20')).toEqual(['2026-12-21', '2027-01-04', '2027-01-18'])
    expect(dates(rec, '2026-12-22', '2027-01-20')).toEqual(['2027-01-04', '2027-01-18'])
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

  it('a list that leaves dia_preferido out is still the list, unless it is exactly the default', () => {
    expect(dates({ ...base, dias_semana: ['wednesday', 'friday'] }, '2026-12-07', '2026-12-20'))
      .toEqual(['2026-12-09', '2026-12-11', '2026-12-16', '2026-12-18'])
    expect(dates({ ...base, dias_semana: ['monday', 'friday'], dia_preferido: 'thursday' }, '2026-12-07', '2026-12-13'))
      .toEqual(['2026-12-07', '2026-12-11'])
    expect(dates({ ...base, dias_semana: ['monday'], dia_preferido: 'thursday' }, '2026-12-07', '2026-12-13')).toEqual(['2026-12-10'])
    expect(dates({ ...base, dias_semana: ['monday'], dia_preferido: null }, '2026-12-07', '2026-12-13')).toEqual(['2026-12-07'])
  })

  it('a list with no known weekday falls back to dia_preferido', () => {
    expect(dates({ ...base, dias_semana: ['segunda'], dia_preferido: 'thursday' }, '2026-12-07', '2026-12-20')).toEqual(['2026-12-10', '2026-12-17'])
    expect(dates({ ...base, dias_semana: ['segunda', 'friday'], dia_preferido: 'thursday' }, '2026-12-07', '2026-12-13')).toEqual(['2026-12-11'])
    expect(occurrences({ ...base, dias_semana: ['segunda'], dia_preferido: 'quinta' }, '2026-12-07', '2026-12-20')).toEqual([])
  })

  it('unknown frequency or no usable weekday gives nothing', () => {
    expect(occurrences({ ...base, frequencia: 'one_time' }, '2026-12-07', '2026-12-21')).toEqual([])
    expect(occurrences({ ...base, dia_preferido: 'segunda' }, '2026-12-07', '2026-12-21')).toEqual([])
    expect(occurrences({ ...base, dia_preferido: null }, '2026-12-07', '2026-12-21')).toEqual([])
  })
})

// ── generateRecurringAppointments: Supabase mocked at the boundary ─────────────────────────────────────────

type Row = Record<string, unknown>

// pageSize: the most rows the server gives per request (PostgREST max-rows; 1000 unless the project lowered it)
function fakeSupabase(recs: Row[], visits: Row[] = [], pageSize = 1000) {
  const PAGE = pageSize
  const calls = { scans: 0, addonReads: 0, inserts: [] as Row[][], updates: [] as Row[] } // scans: passes over the existing visits
  const insertErrors: (Row | null)[] = [] // answers to the next inserts, in order
  const state = {
    updateError: null as Row | null,
    beforeInsert: undefined as undefined | (() => void),
    reject: undefined as undefined | ((rows: Row[]) => Row | null), // a constraint: refuses any insert holding a bad row
    lostAnswer: null as Row | null, // the next insert is stored, but the caller gets this error (the answer never arrived)
    addons: [] as Row[], // the add-on catalogue
    addonsError: null as Row | null,
  }

  const run = (table: string, q: Row) => {
    if (table === 'recorrencias' && q.op === 'select') {
      // .is('clientes.deleted_at', null) on the inner join: rows of an archived customer do not come back
      const live = (r: Row) => !(q.is?.[0] === 'clientes.deleted_at' && q.is[1] === null && r.clientes?.deleted_at)
      return { data: recs.filter((r) => r.ativo === true && live(r)), error: null }
    }
    if (table === 'addons' && q.op === 'select') {
      calls.addonReads++
      return state.addonsError ? { data: null, error: state.addonsError } : { data: state.addons, error: null }
    }
    if (table === 'agendamentos' && q.op === 'select') {
      if (q.range[0] === 0) calls.scans++
      const rows = visits
        .filter((v) => v.recorrencia_id && v.data >= q.lo && v.data <= q.hi)
        .slice(q.range[0], Math.min(q.range[1] + 1, q.range[0] + PAGE))
      return { data: rows, error: null }
    }
    if (table === 'agendamentos' && q.op === 'insert') {
      state.beforeInsert?.()
      calls.inserts.push(q.rows)
      if (state.lostAnswer) {
        const error = state.lostAnswer
        state.lostAnswer = null
        visits.push(...q.rows)
        return { error }
      }
      const error = insertErrors.shift() ?? state.reject?.(q.rows) ?? null
      if (!error) visits.push(...q.rows)
      return { error }
    }
    if (table === 'recorrencias' && q.op === 'update') {
      calls.updates.push({ id: q.eq[1], ...q.patch })
      if (!state.updateError) Object.assign(recs.find((r) => r.id === q.eq[1]) as Row, q.patch) // stored, like the database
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
      is: (col: string, val: unknown) => { q.is = [col, val]; return chain },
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

  return { client: { from } as never, calls, visits, insertErrors, state }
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
      addons: [],
      status: 'agendado',
    })
    expect(db.calls.addonReads).toBe(0) // no plan with add-ons: the catalogue is not read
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

  it.each([1000, 400])('no existing visit looks missing when 1200 of them come %i per page', async (pageSize) => {
    const everyDay = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
    const recs = () => Array.from({ length: 20 }, (_, i) => rec({ id: `rec-${i}`, cliente_id: `cli-${i}`, dias_semana: everyDay }))
    const first = fakeSupabase(recs())
    expect(await generateRecurringAppointments(first.client, TODAY)).toEqual({ created: 1200 })

    // same visits, recurrences that have no watermark: only the (recurrence, date) check can stop a second copy
    const db = fakeSupabase(recs(), first.visits, pageSize)
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(0)
    // every wanted day is there: each recurrence gets its watermark even though nothing was inserted
    expect(db.calls.updates).toHaveLength(20)
    expect(db.calls.updates.every((u) => u.ultimo_agendamento === '2027-02-05')).toBe(true)
  })

  it('never creates a date on or before ultimo_agendamento, even when that day holds no visit', async () => {
    const db = fakeSupabase([rec({ ultimo_agendamento: '2026-12-21' })])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 6 })
    expect(db.calls.inserts[0].map((r) => r.data)).toEqual(MONDAYS.slice(2)) // 12-14 and 12-21 stay empty
    expect(db.calls.updates).toEqual([{ id: 'rec-1', ultimo_agendamento: '2027-02-01' }])
  })

  it('ultimo_agendamento NULL fills the whole window', async () => {
    const db = fakeSupabase([rec({ ultimo_agendamento: null })])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    expect(db.calls.inserts[0].map((r) => r.data)).toEqual(MONDAYS)
  })

  it('a visit deleted inside the generated range is not created again', async () => {
    const db = fakeSupabase([rec()])
    await generateRecurringAppointments(db.client, TODAY)
    db.visits.splice(db.visits.findIndex((v) => v.data === '2027-01-04'), 1)

    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
  })

  it('a visit moved to another day does not bring its original day back', async () => {
    const db = fakeSupabase([rec()])
    await generateRecurringAppointments(db.client, TODAY)
    ;(db.visits.find((v) => v.data === '2027-01-11') as Row).data = '2027-01-13'

    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    // a week later the window has one new Monday: only that one
    expect(await generateRecurringAppointments(db.client, '2026-12-14')).toEqual({ created: 1 })
    expect(db.calls.inserts[1].map((r) => r.data)).toEqual(['2027-02-08'])
  })

  it('biweekly after ultimo_agendamento keeps the phase of data_inicio', async () => {
    const biweekly = { frequencia: 'biweekly', data_inicio: '2026-12-07' }
    const plain = fakeSupabase([rec(biweekly)])
    await generateRecurringAppointments(plain.client, TODAY)
    expect(plain.calls.inserts[0].map((r) => r.data)).toEqual(['2026-12-21', '2027-01-04', '2027-01-18', '2027-02-01'])

    for (const ultimo of ['2026-12-21', '2026-12-28']) { // the second one is not even a visit day
      const db = fakeSupabase([rec({ ...biweekly, ultimo_agendamento: ultimo })])
      await generateRecurringAppointments(db.client, TODAY)
      expect(db.calls.inserts[0].map((r) => r.data)).toEqual(['2027-01-04', '2027-01-18', '2027-02-01'])
    }
  })

  describe('monthly: a calendar month that already holds a visit of the recurrence is covered', () => {
    // Started Tue 2026-10-13 (2nd Tuesday). The old job counted 28 days: 01-05 and 02-02 (1st Tuesdays).
    // The pattern now says 01-12, 02-09, 03-09.
    const monthly = { frequencia: 'monthly', dia_preferido: 'tuesday', data_inicio: '2026-10-13' }
    const oldVisits = () => [
      { recorrencia_id: 'rec-1', data: '2027-01-05', status: 'agendado' },
      { recorrencia_id: 'rec-1', data: '2027-02-02', status: 'cancelado' },
    ]

    it.each([null, '2027-02-02'])('nothing in January or February (ultimo_agendamento %s)', async (ultimo) => {
      const db = fakeSupabase([rec({ ...monthly, ultimo_agendamento: ultimo })], oldVisits())
      expect(await generateRecurringAppointments(db.client, '2026-12-20')).toEqual({ created: 0 }) // window to 02-18
      expect(db.calls.inserts).toHaveLength(0)
    })

    it('the first date created is in the first month without a visit, after the last generated one', async () => {
      const db = fakeSupabase([rec({ ...monthly, ultimo_agendamento: '2027-02-02' })], oldVisits())
      expect(await generateRecurringAppointments(db.client, '2027-01-20')).toEqual({ created: 1 }) // window 01-21 .. 03-21
      expect(db.calls.inserts[0].map((r) => r.data)).toEqual(['2027-03-09'])
    })

    it.each([
      ['its visit was deleted', []],
      ['its visit was moved to the month before', [{ recorrencia_id: 'rec-1', data: '2027-02-27', status: 'agendado' }]],
    ])('the month of ultimo_agendamento is covered even when %s', async (_case, visits) => {
      // the old job's last date was 03-02; the pattern says 03-09 and 04-13
      const db = fakeSupabase([rec({ ...monthly, ultimo_agendamento: '2027-03-02' })], visits)
      expect(await generateRecurringAppointments(db.client, '2027-02-20')).toEqual({ created: 1 }) // window 02-21 .. 04-21
      expect(db.calls.inserts[0].map((r) => r.data)).toEqual(['2027-04-13'])
    })

    it('counts a visit of that month outside the window, before it or after it', async () => {
      // 4th Tuesday: 12-22 and 01-26 in the window. December already has a visit on 12-01, before the window.
      const early = fakeSupabase(
        [rec({ ...monthly, data_inicio: '2026-10-27' })],
        [{ recorrencia_id: 'rec-1', data: '2026-12-01', status: 'concluido' }]
      )
      await generateRecurringAppointments(early.client, TODAY)
      expect(early.calls.inserts[0].map((r) => r.data)).toEqual(['2027-01-26'])

      // 1st Tuesday: 01-05 and 02-02 in the window (it ends 02-05). February has a visit on 02-20, after the window.
      const late = fakeSupabase(
        [rec({ ...monthly, data_inicio: '2026-10-06' })],
        [{ recorrencia_id: 'rec-1', data: '2027-02-20', status: 'agendado' }]
      )
      await generateRecurringAppointments(late.client, TODAY)
      expect(late.calls.inserts[0].map((r) => r.data)).toEqual(['2027-01-05'])
    })

    it('does not apply to weekly: another visit in the month covers only its own day', async () => {
      const db = fakeSupabase([rec()], [{ recorrencia_id: 'rec-1', data: '2026-12-16', status: 'agendado' }])
      expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    })
  })

  it('does not re-create a day that already has a visit, whatever its status or time', async () => {
    const db = fakeSupabase([rec()], [
      { recorrencia_id: 'rec-1', data: '2026-12-14', status: 'cancelado', horario_inicio: '13:00:00' },
      { recorrencia_id: 'rec-1', data: '2026-12-21', status: 'agendado', horario_inicio: '09:00:00' },
    ])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 6 })
    expect(db.calls.scans).toBe(1)
    expect(db.calls.inserts[0].map((r) => r.data)).toEqual(MONDAYS.slice(2))
  })

  it('creates nothing for an archived customer, even with an active recurrence', async () => {
    const db = fakeSupabase([
      rec({ clientes: { deleted_at: null } }),
      rec({ id: 'rec-archived', cliente_id: 'cli-2', clientes: { deleted_at: '2026-12-01T15:00:00Z' } }),
    ])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    expect(db.calls.inserts[0].every((r) => r.recorrencia_id === 'rec-1')).toBe(true)
  })

  it('creates nothing for a customer marked paused or cancelled; any other status keeps its visits', async () => {
    const db = fakeSupabase([
      rec({ id: 'rec-paused', cliente_id: 'cli-1', clientes: { deleted_at: null, status: 'pausado' } }),
      rec({ id: 'rec-cancelled', cliente_id: 'cli-2', clientes: { deleted_at: null, status: 'cancelado' } }),
      rec({ id: 'rec-active', cliente_id: 'cli-3', clientes: { deleted_at: null, status: 'ativo' } }),
      rec({ id: 'rec-inactive', cliente_id: 'cli-4', clientes: { deleted_at: null, status: 'inativo' } }), // set by the status trigger, not by the admin
      rec({ id: 'rec-no-status', cliente_id: 'cli-5', clientes: { deleted_at: null, status: null } }),
    ])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 24 })
    expect([...new Set(db.calls.inserts[0].map((r) => r.recorrencia_id))]).toEqual(['rec-active', 'rec-inactive', 'rec-no-status'])
    expect(db.calls.updates.map((u) => u.id)).toEqual(['rec-active', 'rec-inactive', 'rec-no-status']) // the paused ones are left as they are
    expect(logger.warn).not.toHaveBeenCalled() // a paused customer is not a broken recurrence
  })

  it('every visit carries the add-ons of the plan, by name and quantity, and costs the plan value', async () => {
    // recorrencias.valor is the final price of a visit (add-ons and discount inside): the add-ons are listed at 0
    // so that the total stays the plan value. A code listed twice is quantity 2.
    const db = fakeSupabase([rec({ valor: 207, addons_selecionados: ['oven', 'oven', 'gone'] }), rec({ id: 'rec-2', cliente_id: 'cli-2' })])
    db.state.addons = [{ codigo: 'oven', nome: 'Inside oven' }, { codigo: 'fridge', nome: 'Inside fridge' }]
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 16 })
    const rows = db.calls.inserts[0]
    for (const row of rows.filter((r) => r.recorrencia_id === 'rec-1')) {
      expect(row).toMatchObject({
        valor: 207,
        addons: [
          { codigo: 'oven', nome: 'Inside oven', preco: 0, quantidade: 2 },
          { codigo: 'gone', nome: 'gone', preco: 0, quantidade: 1 }, // no longer in the catalogue: the code is shown
        ],
      })
      expect(row).not.toHaveProperty('valor_addons')
    }
    expect(rows.filter((r) => r.recorrencia_id === 'rec-2').every((r) => JSON.stringify(r.addons) === '[]')).toBe(true)
    expect(db.calls.addonReads).toBe(1)
  })

  it('creates nothing when the add-on catalogue cannot be read (a visit is never created without its add-ons)', async () => {
    const db = fakeSupabase([rec({ addons_selecionados: ['oven'] })])
    db.state.addonsError = { code: '57014' }
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'read_failed' })
    expect(db.calls.inserts).toHaveLength(0)
    expect(db.calls.updates).toHaveLength(0)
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
    db.state.reject = () => ({ code: '23514', message: 'check violation' })
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'insert_failed' })
    expect(db.calls.inserts).toHaveLength(2) // all together, then the recurrence alone
    expect(db.calls.updates).toHaveLength(0)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it.each(['', 'PGRST301', '57014', '40001', undefined])(
    'an insert that failed without a database refusal (code %p) is not sent again',
    async (code) => {
      const recs = [rec(), rec({ id: 'rec-2', cliente_id: 'cli-2' })]
      const db = fakeSupabase(recs)
      db.state.lostAnswer = { code, message: 'TypeError: fetch failed' } // stored by the database, answer lost

      expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'insert_failed' })
      expect(db.calls.inserts).toHaveLength(1)
      expect(db.calls.updates).toHaveLength(0)
      expect(db.visits).toHaveLength(16)
      expect(new Set(db.visits.map((v) => `${v.recorrencia_id}|${v.data}`)).size).toBe(16)

      // the next night reads what is there: nothing twice
      expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
      expect(db.visits).toHaveLength(16)
    }
  )

  it('after a lost answer the next run inserts nothing and brings ultimo_agendamento up to date', async () => {
    const db = fakeSupabase([rec(), rec({ id: 'rec-2', cliente_id: 'cli-2', dias_semana: ['monday', 'thursday'] })])
    db.state.lostAnswer = { code: '', message: 'TypeError: fetch failed' }
    await generateRecurringAppointments(db.client, TODAY)
    expect(db.calls.updates).toHaveLength(0)

    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.updates).toEqual([
      { id: 'rec-1', ultimo_agendamento: '2027-02-01' },
      { id: 'rec-2', ultimo_agendamento: '2027-02-04' },
    ])

    // the admin deletes one of those visits: it stays deleted
    db.visits.splice(db.visits.findIndex((v) => v.recorrencia_id === 'rec-1' && v.data === '2027-01-04'), 1)
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.updates).toHaveLength(2)
  })

  it('a watermark that could not be written is written by the next run', async () => {
    const db = fakeSupabase([rec()])
    db.state.updateError = { code: '57014' }
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    db.state.updateError = null

    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.updates).toEqual([
      { id: 'rec-1', ultimo_agendamento: '2027-02-01' }, // failed
      { id: 'rec-1', ultimo_agendamento: '2027-02-01' }, // stored
    ])

    db.visits.splice(db.visits.findIndex((v) => v.data === '2027-01-04'), 1)
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls.updates).toHaveLength(2)
  })

  it('the watermark never steps over a wanted day that could not be stored', async () => {
    // no watermark; three Mondays exist already, the third one after a gap
    const db = fakeSupabase([rec()], [MONDAYS[0], MONDAYS[1], MONDAYS[4]].map((data) => ({ recorrencia_id: 'rec-1', data, status: 'agendado' })))
    db.state.reject = () => ({ code: '23514' }) // nothing can be inserted this time
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0, error: 'insert_failed' })
    expect(db.calls.updates).toEqual([{ id: 'rec-1', ultimo_agendamento: MONDAYS[1] }]) // not MONDAYS[4]

    // once the database accepts the rows, the days in the gap are created
    db.state.reject = undefined
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 5 })
    expect(db.calls.inserts[2].map((r) => r.data)).toEqual([MONDAYS[2], MONDAYS[3], MONDAYS[5], MONDAYS[6], MONDAYS[7]])
    expect(db.calls.updates[1]).toEqual({ id: 'rec-1', ultimo_agendamento: MONDAYS[7] })
  })

  it('nothing wanted in the window: no read of visits and no update at all', async () => {
    const db = fakeSupabase([rec({ ultimo_agendamento: '2027-03-01' })])
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 0 })
    expect(db.calls).toEqual({ scans: 0, addonReads: 0, inserts: [], updates: [] })
  })

  it.each(['23514', '22P02'])('one recurrence with a bad row (code %s) does not block the others, and the run still reports an error', async (code) => {
    const db = fakeSupabase([rec(), rec({ id: 'rec-2', cliente_id: 'cli-2', tipo_servico: 'not-a-type' }), rec({ id: 'rec-3', cliente_id: 'cli-3' })])
    db.state.reject = (rows) => (rows.some((r) => r.tipo === 'not-a-type') ? { code, message: 'check violation' } : null)

    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 16, error: 'insert_failed' })
    expect(db.calls.inserts.map((rows) => rows.length)).toEqual([24, 8, 8, 8]) // one insert, then one per recurrence
    expect(db.visits.map((v) => v.recorrencia_id).sort()).toEqual([...Array(8).fill('rec-1'), ...Array(8).fill('rec-3')])
    expect(db.calls.updates).toEqual([
      { id: 'rec-1', ultimo_agendamento: '2027-02-01' },
      { id: 'rec-3', ultimo_agendamento: '2027-02-01' },
    ])
    expect((logger.error as jest.Mock).mock.calls).toEqual([[expect.any(String), { recurrenceId: 'rec-2', code, rows: 8 }]])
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
    expect(db.calls.scans).toBe(2)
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
    expect(await generateRecurringAppointments(db.client, TODAY)).toEqual({ created: 8 })
    // rec-1 already points past the window: nothing is created for it and its date is never moved backwards
    expect(db.calls.updates).toEqual([{ id: 'rec-2', ultimo_agendamento: '2027-02-01' }])
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('logs ids and counts only', async () => {
    const db = fakeSupabase([rec({ id: 'rec-bad', frequencia: 'yearly' }), rec()])
    db.state.reject = () => ({ code: '23514', message: 'row for Jane Doe, 123 Main St', details: '7045551234' })
    await generateRecurringAppointments(db.client, TODAY)
    const logged = JSON.stringify([...(logger.warn as jest.Mock).mock.calls, ...(logger.error as jest.Mock).mock.calls])
    expect(logged).not.toMatch(/Jane|Main St|7045551234/)
  })
})

describe('startContractPlan (a signed contract is in force)', () => {
  type Result = { data?: unknown; error?: { code: string } | null }
  // Each awaited chain on a table takes that table's next result (an empty success when none is left); every call is recorded.
  const fake = (results: Record<string, Result[]>) => {
    const calls: { table: string; op: string; args: unknown[] }[] = []
    const client = {
      from: (table: string) => {
        const chain: object = new Proxy({}, {
          get: (_t, op: string) =>
            op === 'then'
              ? (resolve: (r: Result) => unknown) => resolve({ data: [], error: null, ...(results[table] ?? []).shift() })
              : (...args: unknown[]) => { calls.push({ table, op, args }); return chain },
        })
        return chain
      },
    } as never
    const writes = () => calls.filter((c) => ['update', 'insert', 'delete'].includes(c.op)).map((c) => [c.table, c.op, ...c.args])
    return { client, calls, writes }
  }
  const CONTRACT = 'ct-1'
  const MARK = `aguardando assinatura do contrato ${CONTRACT}`
  const plan = { id: 'plan', frequencia: 'biweekly', dia_preferido: 'thursday', horario: '09:00:00', tipo_servico: 'deep', duracao_minutos: 300, valor: 207, data_inicio: '2026-12-10' }
  const contract = { data: { cliente_id: 'c1' } }

  it('makes the customer active first, then turns on the plan the contract stored, found by its mark', async () => {
    const db = fake({
      contratos: [contract],
      // plan read, active read (none), inactive read (only the plan itself), the update, then the generator's own read
      recorrencias: [{ data: [plan] }, { data: [] }, { data: [{ id: 'plan', ultimo_agendamento: null }] }, { data: [{ id: 'plan' }] }, { data: [] }],
    })
    expect(await startContractPlan(db.client, CONTRACT)).toBe('started')
    expect(db.writes()).toEqual([
      ['clientes', 'update', { status: 'ativo' }],
      ['recorrencias', 'update', { ativo: true, motivo_pausa: null }],
    ])
    expect(db.calls).toContainEqual({ table: 'recorrencias', op: 'eq', args: ['motivo_pausa', MARK] })
    expect(db.calls).toContainEqual({ table: 'recorrencias', op: 'eq', args: ['id', 'plan'] })
    expect(db.calls).toContainEqual({ table: 'clientes', op: 'eq', args: ['id', 'c1'] })
  })

  it('a one-time contract, or one saved before plans waited for the signature: the customer is active, no plan is touched', async () => {
    const db = fake({ contratos: [contract], recorrencias: [{ data: [] }] })
    expect(await startContractPlan(db.client, CONTRACT)).toBe('no_plan')
    expect(db.writes()).toEqual([['clientes', 'update', { status: 'ativo' }]])
  })

  it('a customer who already has an active plan keeps it: a second one would double every visit', async () => {
    const db = fake({ contratos: [contract], recorrencias: [{ data: [plan] }, { data: [{ id: 'other' }] }] })
    expect(await startContractPlan(db.client, CONTRACT)).toBe('kept_active_plan')
    expect(db.writes()).toEqual([['clientes', 'update', { status: 'ativo' }]])
  })

  it('an old plan that still has live visits ahead takes the contract plan instead, and the spare row is removed', async () => {
    const db = fake({
      contratos: [contract],
      recorrencias: [
        { data: [plan] }, { data: [] },
        { data: [{ id: 'plan', ultimo_agendamento: null }, { id: 'old', ultimo_agendamento: '2026-12-21' }] },
        { data: [{ id: 'old' }] },
      ],
      agendamentos: [{ data: [{ recorrencia_id: 'old' }] }],
    })
    expect(await startContractPlan(db.client, CONTRACT)).toBe('started')
    const [, turnedOn, removed] = db.writes()
    // the old row keeps its own data_inicio (its live visits are counted from it) and gets every other column of the plan
    expect(turnedOn).toEqual(['recorrencias', 'update', {
      frequencia: 'biweekly', dia_preferido: 'thursday', horario: '09:00:00', tipo_servico: 'deep', duracao_minutos: 300, valor: 207,
      dias_semana: ['thursday'], servicos_por_dia: [], addons_selecionados: [], ativo: true, motivo_pausa: null,
    }])
    expect(db.calls).toContainEqual({ table: 'recorrencias', op: 'eq', args: ['id', 'old'] })
    expect(removed).toEqual(['recorrencias', 'delete'])
  })

  it('never throws and never claims a start: a failed read or a turn-on that matched no row is "failed"', async () => {
    const boom = { code: 'XX000' }
    expect(await startContractPlan(fake({ contratos: [{ data: null, error: boom }] }).client, CONTRACT)).toBe('failed')
    expect(await startContractPlan(fake({ contratos: [{ data: null }] }).client, CONTRACT)).toBe('failed')
    expect(await startContractPlan(fake({ contratos: [contract], clientes: [{ error: boom }] }).client, CONTRACT)).toBe('failed')
    const noRow = fake({ contratos: [contract], recorrencias: [{ data: [plan] }, { data: [] }, { data: [] }, { data: [] }] })
    expect(await startContractPlan(noRow.client, CONTRACT)).toBe('failed')
    expect(await startContractPlan({ from: () => { throw new Error('down') } } as never, CONTRACT)).toBe('failed')
  })
})
