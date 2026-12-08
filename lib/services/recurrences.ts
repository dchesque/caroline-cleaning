import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, differenceInCalendarDays, format, getDate, getDay, isValid, parseISO, startOfWeek } from 'date-fns'
import { logger } from '@/lib/logger'
import { todayNY } from '@/lib/utils'

// Every date here is a calendar day ('YYYY-MM-DD'): parsed with parseISO (local midnight), moved with
// date-fns calendar functions and printed with format, so neither the machine's zone nor a DST change
// can shift a day.

/** The columns of `recorrencias` that decide the dates. */
export interface RecurrenceRule {
  frequencia: string
  dia_preferido: string | null
  dias_semana: string[] | null
  /** Stored as a list of `{ dia, servico }`; a `{ day: service }` map is read too. */
  servicos_por_dia: unknown
  tipo_servico: string
  data_inicio: string
  data_fim: string | null
}

interface RecurrenceRow extends RecurrenceRule {
  id: string
  cliente_id: string
  horario: string | null
  duracao_minutos: number | null
  valor: number | null
  ultimo_agendamento: string | null
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const HORIZON_DAYS = 60
const PAGE = 1000 // PostgREST returns at most this many rows per request

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
const weekdayName = (value: unknown) => String(value ?? '').trim().toLowerCase()

function chosenWeekdays(rec: RecurrenceRule): string[] {
  const preferred = weekdayName(rec.dia_preferido)
  const list = (rec.dias_semana ?? []).map(weekdayName)
  // dias_semana has a column DEFAULT of ['monday'], so a row saved without it (Agenda form, contract page)
  // carries a Monday nobody chose. The client modals always put dia_preferido inside the list they save:
  // a list that leaves it out is that default, and dia_preferido is the real day.
  const days = list.length > 0 && (!WEEKDAYS.includes(preferred) || list.includes(preferred)) ? list : [preferred]
  return days.filter((day) => WEEKDAYS.includes(day))
}

function serviceFor(rec: RecurrenceRule, day: string): string {
  const perDay = rec.servicos_por_dia as Record<string, unknown> | { dia?: unknown; servico?: unknown }[] | null
  const service = Array.isArray(perDay) ? perDay.find((entry) => weekdayName(entry?.dia) === day)?.servico : perDay?.[day]
  return typeof service === 'string' && service ? service : rec.tipo_servico
}

/** Why a recurrence can produce no date at all, or null when it can. */
function unusable(rec: RecurrenceRule): string | null {
  if (!['weekly', 'biweekly', 'monthly'].includes(rec.frequencia)) return 'unknown_frequency'
  if (chosenWeekdays(rec).length === 0) return 'no_weekday'
  if (!isValid(parseISO(rec.data_inicio ?? ''))) return 'invalid_start_date'
  return null
}

/**
 * The days a recurrence asks for, from `from` through `to` (both included), never before `data_inicio`
 * and never after `data_fim`.
 *
 * The first chosen weekday on or after `data_inicio` is the first visit and the reference for the rest:
 * - weekly: every chosen weekday of every week;
 * - biweekly: every chosen weekday of that visit's week (Sunday to Saturday) and of every second week after it;
 * - monthly: the same position in the month as that visit (2nd Tuesday). A month without it gets none.
 */
export function occurrences(rec: RecurrenceRule, from: string, to: string): { date: string; service: string }[] {
  if (unusable(rec) || !isValid(parseISO(from)) || !isValid(parseISO(to))) return []
  const days = chosenWeekdays(rec)

  let first = parseISO(rec.data_inicio)
  while (!days.includes(WEEKDAYS[getDay(first)])) first = addDays(first, 1)
  const firstWeek = startOfWeek(first)
  const position = Math.ceil(getDate(first) / 7)

  const start = from > iso(first) ? from : iso(first)
  const end = rec.data_fim && rec.data_fim < to ? rec.data_fim : to
  const result: { date: string; service: string }[] = []
  for (let d = parseISO(start); isValid(d) && iso(d) <= end; d = addDays(d, 1)) {
    const day = WEEKDAYS[getDay(d)]
    if (!days.includes(day)) continue
    if (rec.frequencia === 'biweekly' && Math.floor(differenceInCalendarDays(d, firstWeek) / 7) % 2 !== 0) continue
    if (rec.frequencia === 'monthly' && Math.ceil(getDate(d) / 7) !== position) continue
    result.push({ date: iso(d), service: serviceFor(rec, day) })
  }
  return result
}

function endTime(start: string, minutes: number): string {
  const [h, m] = start.split(':').map(Number)
  const total = (h * 60 + m + minutes) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Creates the visits that active recurrences ask for from tomorrow through today + 60 days (New York)
 * and that do not exist yet. Safe to run any number of times.
 *
 * A day is taken when a visit with the same recurrence and date exists, whatever its status or time: a
 * visit cancelled for that day is not created again.
 * shortcut: a visit moved to another day leaves its original day looking empty (no column records the
 * original date), so that day is generated again; add such a column before relying on moved visits.
 */
export async function generateRecurringAppointments(
  supabase: SupabaseClient,
  today: string = todayNY()
): Promise<{ created: number; error?: string }> {
  const from = iso(addDays(parseISO(today), 1))
  const to = iso(addDays(parseISO(today), HORIZON_DAYS))

  // shortcut: one request, so more than 1000 active recurrences would be cut short; page it like the read below if that day comes.
  const { data: recurrences, error: recError } = await supabase.from('recorrencias').select('*').eq('ativo', true)
  if (recError) {
    logger.error('[recurrences] could not read recurrences', { code: recError.code })
    return { created: 0, error: 'read_failed' }
  }

  const wanted: Record<string, unknown>[] = []
  for (const rec of (recurrences ?? []) as RecurrenceRow[]) {
    const reason = unusable(rec) ?? (/^\d{1,2}:\d{2}/.test(rec.horario ?? '') ? null : 'invalid_time')
    if (reason) {
      logger.warn('[recurrences] recurrence skipped', { recurrenceId: rec.id, reason })
      continue
    }
    const duration = rec.duracao_minutos || 180
    for (const { date, service } of occurrences(rec, from, to)) {
      wanted.push({
        cliente_id: rec.cliente_id,
        recorrencia_id: rec.id,
        e_recorrente: true,
        tipo: service,
        data: date,
        horario_inicio: rec.horario,
        horario_fim_estimado: endTime(rec.horario as string, duration),
        duracao_minutos: duration,
        valor: rec.valor,
        status: 'agendado',
      })
    }
  }
  if (wanted.length === 0) return { created: 0 }

  // Two runs at once: with the unique index of migration 40 the slower insert fails as a whole (23505).
  // It then reads again and inserts only what is still missing; a second failure is an error.
  for (let attempt = 1; ; attempt++) {
    const taken = new Set<string>()
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase
        .from('agendamentos')
        .select('recorrencia_id, data')
        .not('recorrencia_id', 'is', null)
        .gte('data', from)
        .lte('data', to)
        .order('id')
        .range(offset, offset + PAGE - 1)
      if (error) {
        logger.error('[recurrences] could not read existing visits', { code: error.code })
        return { created: 0, error: 'read_failed' }
      }
      for (const visit of data ?? []) taken.add(`${visit.recorrencia_id}|${visit.data}`)
      if (!data || data.length < PAGE) break
    }

    const missing = wanted.filter((row) => !taken.has(`${row.recorrencia_id}|${row.data}`))
    if (missing.length === 0) return { created: 0 }

    const { error } = await supabase.from('agendamentos').insert(missing)
    if (error) {
      if (error.code === '23505' && attempt === 1) continue
      logger.error('[recurrences] insert failed, nothing was created', { code: error.code, rows: missing.length, attempt })
      return { created: 0, error: 'insert_failed' }
    }

    // Only now that the visits exist: the date of the last visit generated for each recurrence.
    const last = new Map<string, string>()
    for (const row of missing) last.set(row.recorrencia_id as string, row.data as string) // rows are in date order per recurrence
    for (const rec of recurrences as RecurrenceRow[]) {
      const date = last.get(rec.id)
      if (!date || (rec.ultimo_agendamento && rec.ultimo_agendamento >= date)) continue
      const { error: updateError } = await supabase.from('recorrencias').update({ ultimo_agendamento: date }).eq('id', rec.id)
      if (updateError) logger.error('[recurrences] could not update ultimo_agendamento', { recurrenceId: rec.id, code: updateError.code })
    }

    logger.info('[recurrences] visits created', { created: missing.length, recurrences: last.size })
    return { created: missing.length }
  }
}
