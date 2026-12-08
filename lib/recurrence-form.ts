import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import { parseCurrency } from '@/lib/formatters'
import { todayNY } from '@/lib/utils'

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
 */
export function recurrenceChange(stored: RecurrenceForm | null, form: RecurrenceForm, today: string = todayNY()): Record<string, unknown> | null {
  if (form.frequencia === 'one_time') return stored ? { ativo: false } : null

  const dayColumns = {
    dia_preferido: form.diasServicos[0]?.dia || 'monday',
    tipo_servico: form.diasServicos[0]?.servico || 'regular',
    dias_semana: form.diasServicos.map((d) => d.dia),
    servicos_por_dia: form.diasServicos,
  }
  const horario = `${form.horario}:00`
  const valor = parseCurrency(form.valor)
  if (!stored) {
    return { frequencia: form.frequencia, horario, valor, ...dayColumns, addons_selecionados: form.addonsSelecionados, ativo: true, data_inicio: today }
  }

  const out: Record<string, unknown> = {}
  if (stored.frequencia !== form.frequencia) out.frequencia = form.frequencia
  if (stored.horario !== form.horario) out.horario = horario
  if (parseCurrency(stored.valor) !== valor) out.valor = valor
  if (daysKey(stored.diasServicos) !== daysKey(form.diasServicos)) Object.assign(out, dayColumns)
  if (JSON.stringify(stored.addonsSelecionados) !== JSON.stringify(form.addonsSelecionados)) out.addons_selecionados = form.addonsSelecionados
  return Object.keys(out).length > 0 ? out : null
}

/** How a recurrence is turned ON for a customer who has no ACTIVE one. */
export type RecurrenceActivation = 'insert' | 'reuse' | 'reuse_reset'

/**
 * One rule for every screen that turns a recurrence on (contract page, Agenda form, edit-client modal):
 * - the customer has no inactive row: 'insert' a new one;
 * - the newest inactive row still has a visit ahead: 'reuse' it (update, `ativo: true`) and keep its `data_inicio` and
 *   `ultimo_agendamento`, so nothing is generated a second time beside the visits it already has;
 * - it has no visit ahead: 'reuse_reset', the same update with `ultimo_agendamento` cleared, or the generator would
 *   create nothing until the old value is reached (up to 60 days).
 * A second row is never inserted beside an old one: its future visits would double the series and the reminders.
 */
export function recurrenceActivation(inactiveId: string | null | undefined, hasFutureVisit: boolean): RecurrenceActivation {
  if (!inactiveId) return 'insert'
  return hasFutureVisit ? 'reuse' : 'reuse_reset'
}

export interface InactiveRecurrence {
  id: string
  data_inicio: string
  ultimo_agendamento: string | null
}

/**
 * The two reads behind `recurrenceActivation`: the customer's newest inactive recurrence and whether it has a visit
 * after today (New York) that is not cancelled. A failed read comes back as `error`, never as "no row".
 */
export async function readRecurrenceActivation(
  supabase: SupabaseClient,
  clienteId: string,
  today: string = todayNY(),
): Promise<{ error: PostgrestError } | { error: null; plan: RecurrenceActivation; row: InactiveRecurrence | null }> {
  const { data: rows, error } = await supabase
    .from('recorrencias')
    .select('id, data_inicio, ultimo_agendamento')
    .eq('cliente_id', clienteId)
    .eq('ativo', false)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return { error }
  const row = (rows?.[0] ?? null) as InactiveRecurrence | null
  if (!row) return { error: null, plan: 'insert', row: null }

  const { data: ahead, error: aheadError } = await supabase
    .from('agendamentos')
    .select('id')
    .eq('recorrencia_id', row.id)
    .gt('data', today)
    .neq('status', 'cancelado')
    .limit(1)
  if (aheadError) return { error: aheadError }
  return { error: null, plan: recurrenceActivation(row.id, !!ahead?.length), row }
}
