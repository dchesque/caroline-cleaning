import { contractPlanRow, isServiceTypeRefused, priceAfterDiscount, readInactiveRecurrences, recurrenceActivation, recurrenceChange, recurrenceFormFromRow, recurrenceInputError, toggleAddonCode, type RecurrenceForm } from '../recurrence-form'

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
  const older = { id: 'rec-old', ultimo_agendamento: '2027-01-04' }
  const newest = { id: 'rec-new', ultimo_agendamento: '2027-01-11' }
  // what each screen gives a new row
  const modalRow = recurrenceChange(null, base, '2026-12-07')!
  const contractRow = { frequencia: 'biweekly', dia_preferido: 'thursday', horario: '09:00', tipo_servico: 'deep', valor: 180, data_inicio: '2027-02-01', ativo: true }
  const agendaRow = { ...contractRow, duracao_minutos: 240, data_inicio: '2026-12-17', ultimo_agendamento: '2026-12-17' }

  describe('insert: no inactive row has a live visit ahead, so the new row is written as the screen gives it', () => {
    it.each([
      ['no inactive row at all', [], []],
      ['an inactive row whose visits ahead were all cancelled or deleted', [newest], []],
      ['two inactive rows, neither with a live visit ahead', [newest, older], []],
      ['a live visit of a row that is not one of the inactive ones', [newest], ['rec-other']],
    ] as const)('%s', (_name, inactive, liveAhead) => {
      for (const row of [modalRow, contractRow, agendaRow]) {
        expect(recurrenceActivation([...inactive], [...liveAhead], row)).toEqual({ kind: 'insert', columns: row })
      }
    })
  })

  describe('reuse: which row', () => {
    it.each([
      ['the newest inactive row when it has a live visit ahead', [newest, older], ['rec-new'], newest],
      ['the newest one when both have', [newest, older], ['rec-old', 'rec-new'], newest],
      ['an older row when only it has: a new row would double its visits', [newest, older], ['rec-old'], older],
    ] as const)('%s', (_name, inactive, liveAhead, row) => {
      expect(recurrenceActivation([...inactive], [...liveAhead], contractRow)).toMatchObject({ kind: 'reuse', row })
    })
  })

  describe('reuse: the columns of the update', () => {
    const reuse = (row: Record<string, unknown>, stored = newest) => {
      const write = recurrenceActivation([stored], [stored.id], row)
      if (write.kind !== 'reuse') throw new Error('expected a reuse')
      return write.columns
    }

    it('contract page: its values, the single weekday, no data_inicio, no ultimo_agendamento', () => {
      expect(reuse(contractRow)).toEqual({
        frequencia: 'biweekly', dia_preferido: 'thursday', horario: '09:00', tipo_servico: 'deep', valor: 180, ativo: true,
        dias_semana: ['thursday'], servicos_por_dia: [], addons_selecionados: [],
      })
    })
    it('edit-client modal: its own weekdays, per-day services and add-ons are kept; no data_inicio', () => {
      const days = [{ dia: 'tuesday', servico: 'deep' }, { dia: 'friday', servico: 'regular' }]
      const row = recurrenceChange(null, { ...base, diasServicos: days, addonsSelecionados: ['oven'] }, '2026-12-07')!
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- data_inicio is dropped from the expected payload on purpose (rest-omit)
      const { data_inicio: _notSent, ...sent } = row
      expect(reuse(row)).toEqual(sent)
      expect(reuse(row)).toMatchObject({ dias_semana: ['tuesday', 'friday'], servicos_por_dia: days, addons_selecionados: ['oven'], ativo: true })
    })
    it.each([
      // booked visit, the row's ultimo_agendamento, what the update sends
      ['2026-12-17', '2027-01-11', undefined], // earlier than what was generated: kept
      ['2027-01-11', '2027-01-11', undefined], // the same day: kept
      ['2027-01-18', '2027-01-11', '2027-01-18'], // later: moves forward to the booked visit
      ['2026-12-17', null, '2026-12-17'], // never written (a run that died): the booked visit
    ] as const)('Agenda form: visit booked on %s, row generated up to %s: ultimo_agendamento sent = %s', (booked, stored, sent) => {
      const columns = reuse({ ...agendaRow, ultimo_agendamento: booked }, { id: 'rec-new', ultimo_agendamento: stored })
      expect(columns.ultimo_agendamento).toBe(sent)
      expect('ultimo_agendamento' in columns).toBe(sent !== undefined)
      expect(columns).not.toHaveProperty('data_inicio')
      expect(columns).toMatchObject({ duracao_minutos: 240, dias_semana: ['thursday'], ativo: true })
    })
  })
})

describe('readInactiveRecurrences', () => {
  type Result = { data: unknown; error: unknown }
  // Every chain method is recorded and returns the chain; awaiting it gives the table's result.
  const fake = (tables: Record<string, Result>) => {
    const calls: Record<string, unknown[][]> = {}
    const client = {
      from: (table: string) => {
        const log: unknown[][] = (calls[table] = [])
        const chain: object = new Proxy({}, {
          get: (_t, prop: string) =>
            prop === 'then'
              ? (resolve: (r: Result) => unknown) => resolve(tables[table])
              : (...args: unknown[]) => { log.push([prop, ...args]); return chain },
        })
        return chain
      },
    } as never
    return { client, calls }
  }
  const rows = [{ id: 'rec-new', ultimo_agendamento: '2027-01-11' }, { id: 'rec-old', ultimo_agendamento: null }]

  it('no inactive row: the visits are not read', async () => {
    const { client, calls } = fake({ recorrencias: { data: [], error: null } })
    expect(await readInactiveRecurrences(client, 'c1', '2026-12-07')).toEqual({ error: null, inactive: [], liveAhead: [] })
    expect(calls.agendamentos).toBeUndefined()
  })
  it('reads the inactive rows newest first and the live visits ahead of them', async () => {
    const { client, calls } = fake({
      recorrencias: { data: rows, error: null },
      agendamentos: { data: [{ recorrencia_id: 'rec-old' }, { recorrencia_id: 'rec-old' }], error: null },
    })
    expect(await readInactiveRecurrences(client, 'c1', '2026-12-07')).toEqual({ error: null, inactive: rows, liveAhead: ['rec-old'] })
    expect(calls.recorrencias).toEqual(expect.arrayContaining([
      ['eq', 'cliente_id', 'c1'], ['eq', 'ativo', false], ['order', 'created_at', { ascending: false }],
    ]))
    // live ahead = after the company's today, not cancelled and not rescheduled
    expect(calls.agendamentos).toEqual(expect.arrayContaining([
      ['in', 'recorrencia_id', ['rec-new', 'rec-old']], ['gt', 'data', '2026-12-07'], ['not', 'status', 'in', '(cancelado,reagendado)'],
    ]))
  })
  it('a failed read is an error, never "nothing found"', async () => {
    const boom = { code: 'XX000', message: 'boom' }
    expect(await readInactiveRecurrences(fake({ recorrencias: { data: null, error: boom } }).client, 'c1')).toEqual({ error: boom })
    const visitsFail = fake({ recorrencias: { data: rows, error: null }, agendamentos: { data: null, error: boom } })
    expect(await readInactiveRecurrences(visitsFail.client, 'c1')).toEqual({ error: boom })
  })
})

describe('isServiceTypeRefused', () => {
  it('is true for the CHECK of a service-type column', () => {
    expect(isServiceTypeRefused({ code: '23514', message: 'new row for relation "recorrencias" violates check constraint "recorrencias_tipo_servico_check"' })).toBe(true)
    expect(isServiceTypeRefused({ code: '23514', message: 'new row for relation "clientes" violates check constraint "clientes_tipo_servico_padrao_check"' })).toBe(true)
    expect(isServiceTypeRefused({ code: '23514', message: 'new row for relation "agendamentos" violates check constraint "agendamentos_tipo_check"' })).toBe(true)
  })
  it('is false for another CHECK, another error and no error', () => {
    expect(isServiceTypeRefused({ code: '23514', message: 'violates check constraint "clientes_status_check"' })).toBe(false)
    expect(isServiceTypeRefused({ code: '23505', message: 'duplicate key value violates unique constraint "servicos_tipos_codigo_key"' })).toBe(false)
    expect(isServiceTypeRefused(null)).toBe(false)
  })
})

describe('recurrenceChange: duracao_minutos', () => {
  const minutes = { regular: 180, deep: 300 }
  const deep = { ...base, diasServicos: [{ dia: 'monday', servico: 'deep' }] }

  it('a new row carries the duration of its service (the generator reads rec.duracao_minutos || 180)', () => {
    expect(recurrenceChange(null, deep, '2026-12-07', minutes)).toMatchObject({ tipo_servico: 'deep', duracao_minutos: 300 })
  })
  it('with two services, the longer one: the single duration of the row never ends a visit early', () => {
    const days = [{ dia: 'monday', servico: 'regular' }, { dia: 'friday', servico: 'deep' }]
    expect(recurrenceChange(null, { ...base, diasServicos: days }, '2026-12-07', minutes)).toMatchObject({ duracao_minutos: 300 })
  })
  it('a stored row gets the new duration when the service changes', () => {
    expect(recurrenceChange(base, deep, '2026-12-07', minutes)).toMatchObject({ tipo_servico: 'deep', duracao_minutos: 300 })
  })
  it('a stored row keeps its duration when only the weekday, time or price changes', () => {
    const moved = { ...base, horario: '14:30', valor: '175', diasServicos: [{ dia: 'wednesday', servico: 'regular' }] }
    expect(recurrenceChange(base, moved, '2026-12-07', minutes)).not.toHaveProperty('duracao_minutos')
  })
  it('a service with no known duration writes none (the column default stays)', () => {
    expect(recurrenceChange(null, { ...base, diasServicos: [{ dia: 'monday', servico: 'new_code' }] }, '2026-12-07', minutes)).not.toHaveProperty('duracao_minutos')
    expect(recurrenceChange(null, deep, '2026-12-07')).not.toHaveProperty('duracao_minutos')
    // not even the add-on minutes alone: 30 would be read as the whole visit
    expect(recurrenceChange(null, { ...base, diasServicos: [{ dia: 'monday', servico: 'new_code' }], addonsSelecionados: ['oven'] }, '2026-12-07', minutes, { oven: 30 })).not.toHaveProperty('duracao_minutos')
  })

  // The same plan as the Agenda form writes it (save-payload.test.ts): final price 207 = (200 + 30) - 10%, Deep Cleaning of 300 minutes.
  const addonMinutes = { oven: 30 }
  it('a new plan lasts its service plus one add-on: 300 + 30 = 330, at the final price the admin typed', () => {
    expect(recurrenceChange(null, { ...deep, valor: '207', addonsSelecionados: ['oven'] }, '2026-12-07', minutes, addonMinutes))
      .toMatchObject({ valor: 207, addons_selecionados: ['oven'], duracao_minutos: 330 })
  })
  it('quantity 2 is the code twice and its minutes twice: 300 + 60 = 360', () => {
    expect(recurrenceChange(null, { ...deep, valor: '234', addonsSelecionados: ['oven', 'oven'] }, '2026-12-07', minutes, addonMinutes))
      .toMatchObject({ valor: 234, addons_selecionados: ['oven', 'oven'], duracao_minutos: 360 })
  })
  it('a stored plan gets the new duration when an add-on is ticked or unticked, and only then', () => {
    const withOven = { ...base, addonsSelecionados: ['oven'] }
    expect(recurrenceChange(base, withOven, '2026-12-07', minutes, addonMinutes)).toEqual({ addons_selecionados: ['oven'], duracao_minutos: 210 })
    expect(recurrenceChange(withOven, base, '2026-12-07', minutes, addonMinutes)).toEqual({ addons_selecionados: [], duracao_minutos: 180 })
    expect(recurrenceChange(withOven, { ...withOven, valor: '175' }, '2026-12-07', minutes, addonMinutes)).toEqual({ valor: 175 })
  })
})

describe('contractPlanRow', () => {
  const contract = {
    frequencia: 'biweekly', tipo_servico: 'deep', valor_acordado: '230', desconto_percentual: '10',
    data_inicio: '2026-12-10', dia_preferido: 'thursday', horario_preferido: '09:00',
  }
  it('230 with 10%: every visit costs 207 and lasts what Deep Cleaning lasts on the Services screen (300, not 180)', () => {
    expect(contractPlanRow(contract, 300)).toEqual({
      frequencia: 'biweekly', dia_preferido: 'thursday', horario: '09:00', tipo_servico: 'deep',
      duracao_minutos: 300, valor: 207, data_inicio: '2026-12-10',
    })
  })
  it('a service with no known duration writes none', () => {
    expect(contractPlanRow(contract, null)).not.toHaveProperty('duracao_minutos')
    expect(contractPlanRow(contract, 0)).not.toHaveProperty('duracao_minutos')
  })
})

// A plan made in the Agenda can hold the same add-on twice (quantity 2). The client form has no quantity field.
describe('toggleAddonCode', () => {
  const plan = ['janelas', 'janelas', 'forno']

  it('ticking or unticking another add-on keeps the quantity of the ones not touched', () => {
    expect(toggleAddonCode(plan, 'geladeira', plan)).toEqual(['janelas', 'janelas', 'forno', 'geladeira'])
    expect(toggleAddonCode(plan, 'forno', plan)).toEqual(['janelas', 'janelas'])
  })

  it('unticking an add-on takes every unit of it out', () => {
    expect(toggleAddonCode(plan, 'janelas', plan)).toEqual(['forno'])
  })

  it('ticking it again brings back the quantity the plan had, not 1', () => {
    const again = toggleAddonCode(toggleAddonCode(plan, 'janelas', plan), 'janelas', plan)
    expect(again.filter((c) => c === 'janelas')).toHaveLength(2)
    expect([...again].sort()).toEqual([...plan].sort())
  })

  it('an add-on the plan did not have is ticked once', () => {
    expect(toggleAddonCode([], 'forno')).toEqual(['forno'])
    expect(toggleAddonCode(['forno'], 'geladeira', plan)).toEqual(['forno', 'geladeira'])
  })
})

describe('priceAfterDiscount', () => {
  it('whole dollars: 200 with 10% is 180, 230 with 10% is 207, 260 with 10% is 234', () => {
    expect(priceAfterDiscount(200, 10)).toBe(180)
    expect(priceAfterDiscount(230, 10)).toBe(207)
    expect(priceAfterDiscount(260, 10)).toBe(234)
  })
  it('half a cent goes up, as the database rounds valor_final: 50.30 with 25% is 37.73 (floating point alone gives 37.72)', () => {
    expect(Math.round(50.3 * (1 - 25 / 100) * 100) / 100).toBe(37.72) // the old formula
    expect(priceAfterDiscount(50.3, 25)).toBe(37.73)
    expect(priceAfterDiscount(33.33, 33.33)).toBe(22.22)
  })
  it('no discount, an empty discount and text from the database keep every cent', () => {
    expect(priceAfterDiscount(199.99, 0)).toBe(199.99)
    expect(priceAfterDiscount('199.99', null)).toBe(199.99)
    expect(priceAfterDiscount('150.00', '12.50')).toBe(131.25)
    expect(priceAfterDiscount(null, 10)).toBe(0)
  })
})
