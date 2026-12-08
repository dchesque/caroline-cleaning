import { readRecurrenceActivation, recurrenceActivation, recurrenceChange, recurrenceFormFromRow, recurrenceInputError, type RecurrenceForm } from '../recurrence-form'

const base: RecurrenceForm = {
  frequencia: 'weekly',
  horario: '13:00',
  valor: '150',
  diasServicos: [{ dia: 'monday', servico: 'regular' }],
  addonsSelecionados: [],
}
const legacy: RecurrenceForm = { ...base, horario: '08:00', valor: '0' }

describe('recurrenceChange', () => {
  it('writes nothing when nothing changed', () => {
    expect(recurrenceChange(base, { ...base, valor: '150.00' })).toBeNull()
  })
  it('sends only the value when only the value changed', () => {
    expect(recurrenceChange(base, { ...base, valor: '175' })).toEqual({ valor: 175 })
  })
  it('sends only the time when only the time changed', () => {
    expect(recurrenceChange(base, { ...base, horario: '14:30' })).toEqual({ horario: '14:30:00' })
  })
  it('sends the weekday columns together, and only them, when the days changed', () => {
    const days = [{ dia: 'wednesday', servico: 'deep' }, { dia: 'friday', servico: 'regular' }]
    expect(recurrenceChange(base, { ...base, diasServicos: days })).toEqual({
      dia_preferido: 'wednesday',
      tipo_servico: 'deep',
      dias_semana: ['wednesday', 'friday'],
      servicos_por_dia: days,
    })
  })
  it('sends every column for a new row, with the company day as data_inicio', () => {
    expect(recurrenceChange(null, { ...base, horario: '09:00', valor: '80.5' }, '2026-12-07')).toMatchObject({
      horario: '09:00:00', valor: 80.5, dia_preferido: 'monday', dias_semana: ['monday'], ativo: true, data_inicio: '2026-12-07',
    })
  })
  it('never sends data_inicio for a stored row', () => {
    const all = { frequencia: 'monthly', horario: '10:00', valor: '1', diasServicos: [{ dia: 'friday', servico: 'deep' }], addonsSelecionados: ['x'] }
    expect(recurrenceChange(base, all, '2026-12-07')).not.toHaveProperty('data_inicio')
  })
  it('no stored row and the fields as the modal loaded them (empty time and value): nothing changed', () => {
    const opened: RecurrenceForm = { frequencia: 'biweekly', horario: '', valor: '', diasServicos: [], addonsSelecionados: [] }
    expect(recurrenceChange(opened, { ...opened })).toBeNull()
    expect(recurrenceChange(opened, { ...opened, horario: '09:00' })).not.toBeNull()
  })
  it('deactivates the stored row when switched to one-time, and writes nothing without one', () => {
    expect(recurrenceChange(base, { ...base, frequencia: 'one_time' })).toEqual({ ativo: false })
    expect(recurrenceChange(null, { ...base, frequencia: 'one_time' })).toBeNull()
  })
})

describe('recurrenceInputError', () => {
  it('stored 08:00/0 and nothing changed: no error, nothing sent', () => {
    expect(recurrenceInputError(legacy, { ...legacy })).toBeNull()
    expect(recurrenceChange(legacy, { ...legacy })).toBeNull()
  })
  it('stored 08:00/0 and the value changed to 0: error', () => {
    expect(recurrenceInputError(legacy, { ...legacy, valor: '0.00' })).toBe('value')
  })
  it('stored 08:00/0 and the value changed to 150: sends only valor', () => {
    const form = { ...legacy, valor: '150' }
    expect(recurrenceInputError(legacy, form)).toBeNull()
    expect(recurrenceChange(legacy, form)).toEqual({ valor: 150 })
  })
  it('a changed time must be a valid HH:MM', () => {
    expect(recurrenceInputError(base, { ...base, horario: '' })).toBe('time')
  })
  it('a new recurrence needs both a valid time and a value above zero', () => {
    expect(recurrenceInputError(null, { ...base, horario: '' })).toBe('time')
    expect(recurrenceInputError(null, { ...base, horario: '25:00' })).toBe('time')
    expect(recurrenceInputError(null, { ...base, valor: '' })).toBe('value')
    expect(recurrenceInputError(null, { ...base, valor: '0' })).toBe('value')
    expect(recurrenceInputError(null, base)).toBeNull()
  })
  it('a recurrence with no weekday chosen is refused, stored row or not', () => {
    expect(recurrenceInputError(null, { ...base, diasServicos: [] })).toBe('days')
    expect(recurrenceInputError(base, { ...base, diasServicos: [] })).toBe('days')
  })
  it('one-time is never checked', () => {
    expect(recurrenceInputError(null, { ...base, frequencia: 'one_time', horario: '', valor: '' })).toBeNull()
  })
})

describe('recurrenceFormFromRow', () => {
  it('contract-page row (Thursday, deep, default Monday list, empty servicos_por_dia) loads from the row', () => {
    const row = { frequencia: 'biweekly', dia_preferido: 'thursday', dias_semana: ['monday'], servicos_por_dia: [], tipo_servico: 'deep', horario: '09:00:00', valor: 200, addons_selecionados: null }
    const form = recurrenceFormFromRow(row)
    expect(form).toEqual({ frequencia: 'biweekly', horario: '09:00', valor: '200', diasServicos: [{ dia: 'thursday', servico: 'deep' }], addonsSelecionados: [] })
    expect(recurrenceChange(form, { ...form })).toBeNull()
  })
  it('keeps the list when it contains dia_preferido', () => {
    const row = { frequencia: 'weekly', dia_preferido: 'wednesday', dias_semana: ['wednesday', 'friday'], servicos_por_dia: null, tipo_servico: 'regular', horario: '10:00:00', valor: 90, addons_selecionados: [] }
    expect(recurrenceFormFromRow(row).diasServicos.map((d) => d.dia)).toEqual(['wednesday', 'friday'])
  })
  it('uses servicos_por_dia when it lists days', () => {
    const row = { frequencia: 'weekly', dia_preferido: 'tuesday', dias_semana: ['tuesday'], servicos_por_dia: [{ dia: 'tuesday', servico: 'office' }], tipo_servico: 'regular', horario: '10:00:00', valor: 90, addons_selecionados: [] }
    expect(recurrenceFormFromRow(row).diasServicos).toEqual([{ dia: 'tuesday', servico: 'office' }])
  })
})

describe('recurrenceActivation', () => {
  it.each([
    // inactive row, visit ahead, outcome
    [null, false, 'insert'],
    [null, true, 'insert'],
    [undefined, false, 'insert'],
    ['rec-1', true, 'reuse'],
    ['rec-1', false, 'reuse_reset'],
  ] as const)('inactive row %s, visit ahead %s: %s', (inactiveId, hasFutureVisit, outcome) => {
    expect(recurrenceActivation(inactiveId, hasFutureVisit)).toBe(outcome)
  })
})

describe('readRecurrenceActivation', () => {
  type Result = { data: unknown; error: unknown }
  // Every chain method is recorded and returns the chain; awaiting it gives the table's result.
  const fake = (tables: Record<string, Result>) => {
    const calls: Record<string, unknown[][]> = {}
    const client = {
      from: (table: string) => {
        const log: unknown[][] = (calls[table] = [])
        const chain: any = new Proxy({}, {
          get: (_t, prop: string) =>
            prop === 'then'
              ? (resolve: (r: Result) => unknown) => resolve(tables[table])
              : (...args: unknown[]) => { log.push([prop, ...args]); return chain },
        })
        return chain
      },
    } as any
    return { client, calls }
  }
  const row = { id: 'rec-1', data_inicio: '2026-03-02', ultimo_agendamento: '2027-01-11' }

  it('no inactive row: insert, and the visits are not read', async () => {
    const { client, calls } = fake({ recorrencias: { data: [], error: null } })
    expect(await readRecurrenceActivation(client, 'c1', '2026-12-07')).toEqual({ error: null, plan: 'insert', row: null })
    expect(calls.agendamentos).toBeUndefined()
  })
  it('newest inactive row with a visit ahead: reuse', async () => {
    const { client, calls } = fake({ recorrencias: { data: [row], error: null }, agendamentos: { data: [{ id: 'v1' }], error: null } })
    expect(await readRecurrenceActivation(client, 'c1', '2026-12-07')).toEqual({ error: null, plan: 'reuse', row })
    expect(calls.recorrencias).toEqual(expect.arrayContaining([
      ['eq', 'cliente_id', 'c1'], ['eq', 'ativo', false], ['order', 'created_at', { ascending: false }],
    ]))
    // ahead = after the company's today, same recurrence, not cancelled
    expect(calls.agendamentos).toEqual(expect.arrayContaining([
      ['eq', 'recorrencia_id', 'rec-1'], ['gt', 'data', '2026-12-07'], ['neq', 'status', 'cancelado'],
    ]))
  })
  it('inactive row with no visit ahead: reuse_reset', async () => {
    const { client } = fake({ recorrencias: { data: [row], error: null }, agendamentos: { data: [], error: null } })
    expect(await readRecurrenceActivation(client, 'c1', '2026-12-07')).toEqual({ error: null, plan: 'reuse_reset', row })
  })
  it('a failed read is an error, never "no row"', async () => {
    const boom = { code: 'XX000', message: 'boom' }
    expect(await readRecurrenceActivation(fake({ recorrencias: { data: null, error: boom } }).client, 'c1')).toEqual({ error: boom })
    const visitsFail = fake({ recorrencias: { data: [row], error: null }, agendamentos: { data: null, error: boom } })
    expect(await readRecurrenceActivation(visitsFail.client, 'c1')).toEqual({ error: boom })
  })
})
