import { format } from 'date-fns'
import { parseCurrency } from '@/lib/formatters'
import { totalDuration } from './duration'
import type { AddonSelecionado, AppointmentFormData } from '../types'

// What the appointment form shows in its summary and writes to the database, as pure functions:
// the hook only reads the form state and calls these.

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** The start time a new visit opens with: the hour of the clicked slot (week and day views), else 09:00. */
export function initialStartTime(selectedDate?: Date): string {
    const clicked = selectedDate ? format(selectedDate, 'HH:mm') : '00:00'
    return clicked === '00:00' ? '09:00' : clicked
}

export function endTime(startTime: string, durationMinutes: number): string {
    const [hours, minutes] = startTime.split(':').map(Number)
    const totalMinutes = hours * 60 + minutes + durationMinutes
    const endHours = Math.floor(totalMinutes / 60) % 24
    const endMinutes = totalMinutes % 60
    return `${endHours.toString().padStart(2, '0')}:${endMinutes.toString().padStart(2, '0')}`
}

/** The visits of one day whose time crosses a visit of `minutes` starting at `start`. Touching ends do not count. */
export function overlapping<T extends { horario_inicio: string; duracao_minutos: number | null }>(sameDay: T[], start: string, minutes: number): T[] {
    const minuteOf = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m }
    const from = minuteOf(start)
    return sameDay.filter(v => minuteOf(v.horario_inicio) < from + minutes && from < minuteOf(v.horario_inicio) + (v.duracao_minutos || 180))
}

/** The money of the summary card: base, add-ons, discount and the final price of the visit. */
export function formValues(formData: Pick<AppointmentFormData, 'valor' | 'desconto_percentual'>, addons: AddonSelecionado[]) {
    const valorBase = parseCurrency(formData.valor) || 0
    const valorAddons = addons.reduce((acc, a) => acc + (a.preco * a.quantidade), 0)
    const subtotal = valorBase + valorAddons
    const desconto = parseCurrency(formData.desconto_percentual) || 0
    const valorDesconto = subtotal * (desconto / 100)
    const valorFinal = subtotal - valorDesconto

    return { valorBase, valorAddons, subtotal, desconto, valorDesconto, valorFinal }
}

/** Base minutes plus the minutes of each selected add-on (frozen at open, or from the catalogue when added now). */
export function formDuration(formData: Pick<AppointmentFormData, 'duracao_minutos'>, addons: AddonSelecionado[]): number {
    return totalDuration(parseInt(formData.duracao_minutos) || 180, addons)
}

/**
 * The `agendamentos` columns the form writes, on insert and on update.
 *
 * `loadedStatus` is the status an existing visit had when the form opened. A status the admin did not change is
 * not written: the customer may have cancelled or moved the visit in the chat meanwhile, and writing the old
 * status back would undo that.
 */
export function visitPayload(clienteId: string, formData: AppointmentFormData, addons: AddonSelecionado[], loadedStatus?: string) {
    const values = formValues(formData, addons)
    const duration = formDuration(formData, addons)
    return {
        cliente_id: clienteId,
        data: formData.data,
        horario_inicio: formData.horario_inicio,
        horario_fim_estimado: endTime(formData.horario_inicio, duration),
        duracao_minutos: duration,
        tipo: formData.tipo,
        ...(formData.status === loadedStatus ? {} : { status: formData.status }),
        valor: values.valorBase || null,
        valor_addons: values.valorAddons || null,
        desconto_percentual: values.desconto || null,
        // minutes are session state, not part of the stored add-on shape
        addons: addons.length > 0
            ? addons.map(({ codigo, nome, preco, quantidade }) => ({ codigo, nome, preco, quantidade }))
            : null,
        notas: formData.notas.trim() || null
    }
}

/**
 * The `recorrencias` columns of a series started from the form (the `newRow` of `recurrenceActivation`).
 * The visit of `formData.data` is created by the form itself, so the series starts after it.
 *
 * `valor` is the FINAL price the admin saw (add-ons and discount inside), as the contract page stores it: the
 * table has no column for a discount or an add-on total, and the generator copies `valor` to every visit.
 * `addons_selecionados` is a list of codes, so a quantity is written as the code once per unit.
 */
export function recurrenceRow(formData: AppointmentFormData, addons: AddonSelecionado[]) {
    const weekday = new Date(`${formData.data}T12:00:00.000Z`).getUTCDay()
    return {
        frequencia: formData.frequencia,
        dia_preferido: WEEKDAYS[weekday],
        horario: formData.horario_inicio,
        tipo_servico: formData.tipo,
        duracao_minutos: formDuration(formData, addons),
        valor: Math.round(formValues(formData, addons).valorFinal * 100) / 100,
        addons_selecionados: addons.flatMap(a => Array<string>(a.quantidade).fill(a.codigo)),
        data_inicio: formData.data,
        ultimo_agendamento: formData.data,
        ativo: true
    }
}
