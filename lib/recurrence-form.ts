import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import { parseCurrency } from '@/lib/formatters'
import { todayNY } from '@/lib/utils'

/**
 * A price after a percentage discount, in whole cents, rounded like the database rounds `agendamentos.valor_final`
 * (half a cent goes up). Done in integer cents: 50.30 with 25% is 37.73, where 50.3 * 0.75 in floating point gives 37.72.
 * The one place this is computed: the plan value of the Agenda form and what a contract charges per visit.
 */
export function priceAfterDiscount(price: number | string | null | undefined, percent: number | string | null | undefined): number {
  const cents = Math.round((Number(price) || 0) * 100)
  const keptPerTenThousand = Math.round((100 - (Number(percent) || 0)) * 100)
  return Math.round((cents * keptPerTenThousand) / 10000) / 100
}

export interface DayService {
  dia: string
  servico: string
}

/** The recurrence part of a customer form (the same field names the client modals use). */
export interface RecurrenceForm {
  /** 'one_time' means no recurrence. */
  frequencia: string
  /** 'HH:MM' */
  horario: string
  /** Text of the currency input. */
  valor: string
  diasServicos: DayService[]
  addonsSelecionados: string[]
}

/** The `recorrencias` columns the form is loaded from. */
export interface RecurrenceRow {
  frequencia: string
  dia_preferido: string | null
  dias_semana: string[] | null
  servicos_por_dia: unknown
  tipo_servico: string | null
  horario: string | null
  valor: number | string | null
  addons_selecionados: string[] | null
}

/**
 * Loads a stored recurrence into the form from the row itself, never from defaults. `servicos_por_dia` is
 * used when it lists days; otherwise (rows from the contract page or the Agenda form) the days are
 * `dias_semana` when it contains `dia_preferido` (else `[dia_preferido]`), each with `tipo_servico`.
 */
export function recurrenceFormFromRow(row: RecurrenceRow): RecurrenceForm {
  const perDay = row.servicos_por_dia
  const listed: DayService[] = Array.isArray(perDay)
    ? perDay.filter((d): d is DayService => !!d && typeof d.dia === 'string')
    : Object.entries((perDay ?? {}) as Record<string, string>).map(([dia, servico]) => ({ dia, servico }))
  const preferred = row.dia_preferido ?? ''
  const list = row.dias_semana ?? []
  const days = list.includes(preferred) ? list : preferred ? [preferred] : []
  return {
    frequencia: row.frequencia,
    horario: String(row.horario ?? '').slice(0, 5),
    valor: String(Number(row.valor ?? 0)),
    diasServicos: listed.length > 0 ? listed : days.map((dia) => ({ dia, servico: row.tipo_servico || 'regular' })),
    addonsSelecionados: row.addons_selecionados ?? [],
  }
}

const validTime = (horario: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(horario)

/**
 * Which input blocks the save: no weekday chosen, or the time/price. With a stored recurrence only what the admin changed is checked (a stored
 * price of 0 from the old forms must not block a phone change); without one both are required.
 */
export function recurrenceInputError(stored: RecurrenceForm | null, form: RecurrenceForm): 'days' | 'time' | 'value' | null {
  if (form.frequencia === 'one_time') return null
  if (form.diasServicos.length === 0) return 'days' // no silent Monday
  if ((!stored || stored.horario !== form.horario) && !validTime(form.horario)) return 'time'
  if ((!stored || stored.valor.trim() !== form.valor.trim()) && !(parseCurrency(form.valor) > 0)) return 'value'
  return null
}

const daysKey = (days: DayService[]) => JSON.stringify(days.map((d) => [d.dia, d.servico]))

/**
 * The `recorrencias` columns to write, or null for no write at all.
 * - no stored row and a recurrence wanted: every column (a new row), with `data_inicio` = the company's day
 *   (the column default is CURRENT_DATE, which is UTC);
 * - stored row and one-time: `{ ativo: false }` (visits already generated stay);
 * - stored row and a recurrence: only the columns whose form value differs from what was loaded; null when none.
 *
 * `duracao_minutos`, which the visit generator reads, is the duration of the plan's service plus the minutes of
 * each add-on unit, as the Agenda form writes it: `serviceMinutes` (service code -> `servicos_tipos.duracao_base_minutos`)
 * and `addonMinutes` (add-on code -> `addons.minutos_adicionais`). Written for a new row, and for a stored row only
 * when its services or add-ons change (a duration chosen by hand in the Agenda form is not overwritten by a weekday
 * or price change).
 */
export function recurrenceChange(
  stored: RecurrenceForm | null,
  form: RecurrenceForm,
  today: string = todayNY(),
  serviceMinutes: Record<string, number> = {},
  addonMinutes: Record<string, number> = {},
): Record<string, unknown> | null {
  if (form.frequencia === 'one_time') return stored ? { ativo: false } : null

  // The row has one duration for every weekday: the longest of its services, so no visit ends early, plus its
  // add-ons (a code listed twice counts twice). 0 = the service is not known, and then nothing is written.
  const minutes = (plan: RecurrenceForm) => {
    const service = Math.max(0, ...plan.diasServicos.map((d) => serviceMinutes[d.servico] || 0))
    return service && service + plan.addonsSelecionados.reduce((sum, code) => sum + (addonMinutes[code] || 0), 0)
  }
  const duration = minutes(form)

  const dayColumns = {
    dia_preferido: form.diasServicos[0]?.dia || 'monday',
    tipo_servico: form.diasServicos[0]?.servico || 'regular',
    dias_semana: form.diasServicos.map((d) => d.dia),
    servicos_por_dia: form.diasServicos,
  }
  const horario = `${form.horario}:00`
  const valor = parseCurrency(form.valor)
  if (!stored) {
    return { frequencia: form.frequencia, horario, valor, ...dayColumns, ...(duration ? { duracao_minutos: duration } : {}), addons_selecionados: form.addonsSelecionados, ativo: true, data_inicio: today }
  }

  const out: Record<string, unknown> = {}
  if (stored.frequencia !== form.frequencia) out.frequencia = form.frequencia
  if (stored.horario !== form.horario) out.horario = horario
  if (parseCurrency(stored.valor) !== valor) out.valor = valor
  if (daysKey(stored.diasServicos) !== daysKey(form.diasServicos)) Object.assign(out, dayColumns)
  if (duration && duration !== minutes(stored)) out.duracao_minutos = duration
  if (JSON.stringify(stored.addonsSelecionados) !== JSON.stringify(form.addonsSelecionados)) out.addons_selecionados = form.addonsSelecionados
  return Object.keys(out).length > 0 ? out : null
}

/** What the new-contract form holds about the plan. */
export interface ContractPlanForm {
  frequencia: string
  tipo_servico: string
  valor_acordado: number | string
  desconto_percentual: number | string | null
  data_inicio: string
  dia_preferido: string
  /** 'HH:MM' */
  horario_preferido: string
}

/**
 * The plan a contract asks for, as `recorrencias` columns (the `newRow` of `recurrenceActivation`): one visit on
 * `dia_preferido`, priced at the agreed value after the discount, lasting what its service lasts in `servicos_tipos`
 * (`serviceMinutes`; when not known no duration is written and the column default applies). A contract sells no add-on.
 */
export function contractPlanRow(contract: ContractPlanForm, serviceMinutes: number | null | undefined): Record<string, unknown> {
  return {
    frequencia: contract.frequencia,
    dia_preferido: contract.dia_preferido,
    horario: contract.horario_preferido,
    tipo_servico: contract.tipo_servico,
    ...(serviceMinutes ? { duracao_minutos: serviceMinutes } : {}),
    valor: priceAfterDiscount(contract.valor_acordado, contract.desconto_percentual),
    data_inicio: contract.data_inicio,
  }
}

/**
 * `recorrencias.motivo_pausa` of the plan a contract stored, OFF, until that contract is signed: the new-contract
 * page writes it and `startContractPlan` (lib/services/recurrences.ts) finds the row by it.
 * shortcut: this text is the only link between a plan and its contract, because `recorrencias` has no `contrato_id`;
 * add that column (a migration) if anything else ever needs to join the two.
 */
export const awaitingContract = (contractId: string) => `aguardando assinatura do contrato ${contractId}`

/** An inactive `recorrencias` row of the customer. */
export interface InactiveRecurrence {
  id: string
  ultimo_agendamento: string | null
}

/** The write that turns a recurrence ON for a customer who has no ACTIVE one. `columns` never holds `cliente_id`. */
export type RecurrenceWrite =
  | { kind: 'insert'; columns: Record<string, unknown> }
  | { kind: 'reuse'; row: InactiveRecurrence; columns: Record<string, unknown> }

/**
 * One rule for every screen that turns a recurrence on (contract page, Agenda form, edit-client modal).
 *
 * `inactive`: the customer's inactive rows, newest first. `liveAhead`: the ids of those that still have a live
 * visit ahead (after today in New York, not cancelled or rescheduled). `newRow`: every column the screen gives
 * a new row, `data_inicio` included, and `ultimo_agendamento` when the screen has just booked a visit itself
 * (the Agenda form: the series starts after that visit).
 *
 * - No inactive row with a live visit ahead: 'insert' `newRow` as it is. Visits that were cancelled stay with
 *   their old row, and the generator skips a date only for the row that already holds a visit on it, so a new
 *   row gets its visits from tomorrow, with no gap.
 * - Otherwise 'reuse' the newest such row (an UPDATE): a second row beside its live visits would double the
 *   series and the reminders. The update carries `newRow` with these differences:
 *   - `data_inicio` is never sent: the row keeps its own, which the weeks of its live visits are counted from;
 *   - `ultimo_agendamento` is sent only when later than the row's own: what was generated is never generated again;
 *   - `dias_semana`, `servicos_por_dia` and `addons_selecionados` are reset to the single weekday of `newRow`
 *     when the screen sends none, or the generator would keep the weekdays the row had before.
 */
export function recurrenceActivation(
  inactive: InactiveRecurrence[],
  liveAhead: string[],
  newRow: Record<string, unknown>,
): RecurrenceWrite {
  const row = inactive.find((r) => liveAhead.includes(r.id))
  if (!row) return { kind: 'insert', columns: newRow }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- data_inicio is dropped from values on purpose (rest-omit)
  const { data_inicio: _keptFromTheRow, ultimo_agendamento: booked, ...values } = newRow
  const movesForward = typeof booked === 'string' && booked > (row.ultimo_agendamento ?? '')
  return {
    kind: 'reuse',
    row,
    columns: {
      dias_semana: [values.dia_preferido],
      servicos_por_dia: [],
      addons_selecionados: [],
      ...values,
      ativo: true,
      ...(movesForward ? { ultimo_agendamento: booked } : {}),
    },
  }
}

/**
 * The two reads behind `recurrenceActivation`: the customer's inactive recurrences (newest first) and which of
 * them have a live visit ahead. A failed read comes back as `error`, never as "nothing found".
 */
export async function readInactiveRecurrences(
  supabase: SupabaseClient,
  clienteId: string,
  today: string = todayNY(),
): Promise<{ error: PostgrestError } | { error: null; inactive: InactiveRecurrence[]; liveAhead: string[] }> {
  const { data: rows, error } = await supabase
    .from('recorrencias')
    .select('id, ultimo_agendamento')
    .eq('cliente_id', clienteId)
    .eq('ativo', false)
    .order('created_at', { ascending: false })
  if (error) return { error }
  const inactive = (rows ?? []) as InactiveRecurrence[]
  if (inactive.length === 0) return { error: null, inactive, liveAhead: [] }

  const { data: ahead, error: aheadError } = await supabase
    .from('agendamentos')
    .select('recorrencia_id')
    .in('recorrencia_id', inactive.map((r) => r.id))
    .gt('data', today)
    .not('status', 'in', '(cancelado,reagendado)')
  if (aheadError) return { error: aheadError }
  return { error: null, inactive, liveAhead: [...new Set((ahead ?? []).map((v) => v.recorrencia_id as string))] }
}

/**
 * True when the database refused a write because of the CHECK on a service-type column (`clientes.tipo_servico_padrao`,
 * `recorrencias.tipo_servico`, `agendamentos.tipo`, `contratos.tipo_servico`): those columns accept a fixed list,
 * and the Services screen can create a code outside it.
 */
export function isServiceTypeRefused(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === '23514' && /tipo/.test(error.message ?? '')
}

/**
 * Ticks or unticks an add-on of the plan. The same code can be in the list more than once (its quantity, set in the
 * Agenda) and the client form has no quantity field: unticking takes every unit out, and ticking again brings back
 * the units the plan had when it was opened (`stored`), so a tick by mistake does not turn 2 into 1.
 */
export function toggleAddonCode(selected: string[], codigo: string, stored: string[] = []): string[] {
  if (selected.includes(codigo)) return selected.filter((c) => c !== codigo)
  const units = stored.filter((c) => c === codigo)
  return [...selected, ...(units.length > 0 ? units : [codigo])]
}
