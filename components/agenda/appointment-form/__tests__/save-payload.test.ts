import { deriveOpenState } from '../duration'
import { endTime, formValues, initialStartTime, openAddons, overlapping, recurrenceRow, visitPayload } from '../save-payload'
import type { AppointmentFormData } from '../../types'
import { recurrenceChange } from '@/lib/recurrence-form'

const form = (over: Partial<AppointmentFormData> = {}): AppointmentFormData => ({
    data: '2026-12-09', // a Wednesday
    horario_inicio: '14:00',
    duracao_minutos: '180',
    tipo: 'regular',
    status: 'agendado',
    valor: '200',
    desconto_percentual: '0',
    notas: '',
    frequencia: 'one_time',
    ...over,
})
const oven = { codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 1, minutos_adicionais: 30 }

describe('visitPayload', () => {
    it('one-time visit: base price, end time from the duration, empty fields as null', () => {
        expect(visitPayload('cli-1', form({ notas: '  ' }), [])).toEqual({
            cliente_id: 'cli-1',
            data: '2026-12-09',
            horario_inicio: '14:00',
            horario_fim_estimado: '17:00',
            duracao_minutos: 180,
            tipo: 'regular',
            status: 'agendado',
            valor: 200,
            valor_addons: null,
            desconto_percentual: null,
            addons: null,
            notas: null,
        })
    })

    it('with an add-on: its price and minutes are added, and its minutes are not stored in the list', () => {
        const payload = visitPayload('cli-1', form(), [{ ...oven, quantidade: 2 }])
        expect(payload).toMatchObject({ valor: 200, valor_addons: 60, duracao_minutos: 240, horario_fim_estimado: '18:00' })
        expect(payload.addons).toEqual([{ codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 2 }])
    })

    it('with a discount: the percentage is stored, the base stays the base', () => {
        const f = form({ desconto_percentual: '10' })
        expect(visitPayload('cli-1', f, [oven])).toMatchObject({ valor: 200, valor_addons: 30, desconto_percentual: 10 })
        expect(formValues(f, [oven]).valorFinal).toBeCloseTo(207)
    })

    it('editing without touching anything writes back what was stored', () => {
        // stored: 210 min in total (180 + one add-on of 30), base 200, add-ons 30, 10% off
        const saved = [{ codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 1 }]
        const { base, addons } = deriveOpenState(210, saved, { oven: 30 })
        const opened = form({ duracao_minutos: String(base), desconto_percentual: '10', status: 'confirmado', notas: 'gate code' })
        expect(visitPayload('cli-1', opened, addons)).toEqual({
            cliente_id: 'cli-1',
            data: '2026-12-09',
            horario_inicio: '14:00',
            horario_fim_estimado: '17:30',
            duracao_minutos: 210,
            tipo: 'regular',
            status: 'confirmado',
            valor: 200,
            valor_addons: 30,
            desconto_percentual: 10,
            addons: saved,
            notas: 'gate code',
        })
    })
})

describe('visitPayload: status of an existing visit', () => {
    // The customer can cancel in the chat while the admin has the form open (to write a note, say).
    it('is not written when the admin did not change it, so a cancellation made meanwhile stays', () => {
        const update = visitPayload('cli-1', form({ status: 'confirmado', notas: 'gate code' }), [], 'confirmado')
        expect(update).not.toHaveProperty('status')
        expect(update).toMatchObject({ notas: 'gate code', horario_inicio: '14:00' })
    })

    it('is written when the admin changed it', () => {
        expect(visitPayload('cli-1', form({ status: 'concluido' }), [], 'confirmado')).toMatchObject({ status: 'concluido' })
    })
})

describe('recurrenceRow', () => {
    it('recurring: the weekday of the first visit, its time and total duration; the series starts after that visit', () => {
        expect(recurrenceRow(form({ frequencia: 'weekly' }), [oven])).toMatchObject({
            frequencia: 'weekly',
            dia_preferido: 'wednesday',
            horario: '14:00',
            tipo_servico: 'regular',
            duracao_minutos: 210,
            data_inicio: '2026-12-09',
            ultimo_agendamento: '2026-12-09',
            ativo: true,
        })
    })

    it('recurring: the series keeps the final price the admin saw and the add-ons that were sold', () => {
        // 200 + 2 x 30 + 30 = 290, 10% off = 261: every generated visit costs this
        const row = recurrenceRow(form({ frequencia: 'weekly', desconto_percentual: '10' }), [{ ...oven, quantidade: 2 }, { ...oven, codigo: 'fridge' }])
        expect(row.valor).toBe(261)
        expect(row.addons_selecionados).toEqual(['oven', 'oven', 'fridge']) // one code per unit
        expect(row.duracao_minutos).toBe(270)
    })

    it('recurring with no add-on and no discount: the base price, an empty list', () => {
        expect(recurrenceRow(form({ frequencia: 'biweekly', valor: '199.99' }), [])).toMatchObject({ valor: 199.99, addons_selecionados: [] })
    })

    // One meaning for a plan on every screen: base 200, 10% off, an add-on of 30 (30 minutes), Deep Cleaning of 300 minutes.
    const deep = form({ frequencia: 'weekly', tipo: 'deep', duracao_minutos: '300', desconto_percentual: '10' })
    it('quantity 1: 207 per visit, the code once, 300 + 30 = 330 minutes', () => {
        expect(recurrenceRow(deep, [oven])).toMatchObject({ valor: 207, addons_selecionados: ['oven'], duracao_minutos: 330 })
    })
    it('quantity 2: 234 per visit, the code twice, 300 + 60 = 360 minutes', () => {
        expect(recurrenceRow(deep, [{ ...oven, quantidade: 2 }])).toMatchObject({ valor: 234, addons_selecionados: ['oven', 'oven'], duracao_minutos: 360 })
    })
    it('the client form writes the same value, add-ons and duration for the same plan', () => {
        for (const [units, price] of [[1, '207'], [2, '234']] as const) {
            const agenda = recurrenceRow(deep, [{ ...oven, quantidade: units }])
            const clientForm = recurrenceChange(
                null,
                { frequencia: 'weekly', horario: '14:00', valor: price, diasServicos: [{ dia: 'wednesday', servico: 'deep' }], addonsSelecionados: Array<string>(units).fill('oven') },
                '2026-12-09', { deep: 300 }, { oven: 30 },
            )
            expect(clientForm).toMatchObject({ valor: agenda.valor, addons_selecionados: agenda.addons_selecionados, duracao_minutos: agenda.duracao_minutos, tipo_servico: agenda.tipo_servico, dia_preferido: agenda.dia_preferido })
        }
    })
    it('the plan value is rounded in whole cents like the first visit (valor_final in the database): 50.30 with 25% is 37.73', () => {
        expect(recurrenceRow(form({ frequencia: 'weekly', valor: '50.30', desconto_percentual: '25' }), []).valor).toBe(37.73)
    })
})

describe('endTime', () => {
    it('wraps past midnight', () => {
        expect(endTime('22:30', 120)).toBe('00:30')
    })
})

describe('initialStartTime', () => {
    it('a clicked hour of the week or day view opens the form at that hour', () => {
        expect(initialStartTime(new Date(2026, 11, 9, 14, 0))).toBe('14:00')
        expect(initialStartTime(new Date(2026, 11, 9, 7, 0))).toBe('07:00')
    })

    it('a day with no hour (month view, "new" button) opens at 09:00', () => {
        expect(initialStartTime(new Date(2026, 11, 9))).toBe('09:00')
        expect(initialStartTime(undefined)).toBe('09:00')
    })
})

describe('overlapping', () => {
    const day = [
        { id: 'a', horario_inicio: '09:00:00', duracao_minutos: 180 }, // 09:00 to 12:00
        { id: 'b', horario_inicio: '13:00:00', duracao_minutos: null }, // no duration stored: 3 hours, as the rest of the app
    ]
    const ids = (start: string, minutes: number) => overlapping(day, start, minutes).map(v => v.id)

    it('finds the visits whose time crosses the new one', () => {
        expect(ids('09:00', 120)).toEqual(['a'])
        expect(ids('11:30', 120)).toEqual(['a', 'b'])
        expect(ids('15:59', 60)).toEqual(['b'])
    })

    it('a visit that starts when another ends is not a clash', () => {
        expect(ids('12:00', 60)).toEqual([])
        expect(ids('07:00', 120)).toEqual([])
        expect(ids('16:00', 120)).toEqual([])
    })
})

// A visit generated from a plan: base 200, 10% off, one add-on of 30 = 207. The plan value (207) is the visit's
// `valor` and the add-on is listed at price 0, because that value already pays for it.
describe('a plan add-on (stored at price 0) in the form', () => {
    const generated = form({ valor: '207' })
    const stored = [{ codigo: 'oven', nome: 'Inside oven', preco: 0, quantidade: 1 }]
    const catalogue = { oven: 30 }

    it('opens as included in the visit value: untouched, the visit costs and stores what it did', () => {
        const opened = openAddons(stored, catalogue)
        expect(opened).toEqual([{ codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 1, inclusas: 1 }])
        expect(formValues(generated, opened)).toMatchObject({ valorAddons: 0, valorFinal: 207 })
        expect(visitPayload('cli-1', generated, opened)).toMatchObject({ valor: 207, valor_addons: null, addons: stored })
    })

    it('one more unit charges its real price: 207 + 30 = 237', () => {
        const two = openAddons(stored, catalogue).map(a => ({ ...a, quantidade: 2 })) // the "+" button
        expect(formValues(generated, two)).toMatchObject({ valorAddons: 30, valorFinal: 237 })
        const payload = visitPayload('cli-1', generated, two)
        expect(payload).toMatchObject({ valor: 207, valor_addons: 30 })
        expect(payload.addons).toEqual([
            { codigo: 'oven', nome: 'Inside oven', preco: 0, quantidade: 1 }, // the unit of the plan
            { codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 1 }, // the extra one
        ])

        // saved, opened again and saved untouched: still 237, and back to one unit it is 207 again
        const reopened = openAddons(payload.addons ?? [], catalogue)
        expect(reopened).toEqual([{ codigo: 'oven', nome: 'Inside oven', preco: 30, quantidade: 2, inclusas: 1 }])
        expect(formValues(generated, reopened).valorFinal).toBe(237)
        expect(visitPayload('cli-1', generated, reopened).addons).toEqual(payload.addons)
        expect(formValues(generated, reopened.map(a => ({ ...a, quantidade: 1 }))).valorFinal).toBe(207)
    })

    it('fewer units than the plan never go below the visit value', () => {
        const plan = openAddons([{ ...stored[0], quantidade: 2 }], catalogue).map(a => ({ ...a, quantidade: 1 }))
        expect(formValues(generated, plan).valorAddons).toBe(0)
        expect(visitPayload('cli-1', generated, plan).addons).toEqual([{ codigo: 'oven', nome: 'Inside oven', preco: 0, quantidade: 1 }])
    })

    it('an add-on sold on the visit itself keeps its stored price, whatever the catalogue says now', () => {
        const sold = [{ codigo: 'oven', nome: 'Inside oven', preco: 25, quantidade: 2 }]
        expect(openAddons(sold, catalogue)).toEqual(sold)
        expect(formValues(form(), openAddons(sold, catalogue)).valorAddons).toBe(50)
    })
})
