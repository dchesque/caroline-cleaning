import type { SupabaseClient } from '@supabase/supabase-js'
import {
  addDays, differenceInCalendarDays, endOfMonth, format, getDate, getDay, getDaysInMonth, isValid, parseISO,
  startOfMonth, startOfWeek,
} from 'date-fns'
import { logger } from '@/lib/logger'
import { awaitingContract, readInactiveRecurrences, recurrenceActivation } from '@/lib/recurrence-form'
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
  /** The final price of one visit: add-ons and discount are already inside it. */
  valor: number | null
  /** Add-on codes; a code listed twice is quantity 2. */
  addons_selecionados: string[] | null
  ultimo_agendamento: string | null
  /** The joined customer: only what stops the generation. */
  clientes?: { status: string | null } | null
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/** A customer with one of these `clientes.status` gets no new visit from a recurrence. The Agenda form warns with the same list. */
export const NO_NEW_VISITS_STATUS = ['pausado', 'cancelado']
const HORIZON_DAYS = 60
const PAGE = 1000 // rows asked per request; the server may give fewer (PostgREST max-rows)

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
const weekdayName = (value: unknown) => String(value ?? '').trim().toLowerCase()

function chosenWeekdays(rec: RecurrenceRule): string[] {
  const preferred = weekdayName(rec.dia_preferido)
  const named = (rec.dias_semana ?? []).map(weekdayName)
  const list = named.filter((day) => WEEKDAYS.includes(day))
  // dias_semana has a column DEFAULT of ['monday'], so a row saved without it (Agenda form, contract page)
  // carries a Monday nobody chose: exactly that list next to another dia_preferido is the default, not a choice.
  const isColumnDefault = named.join() === 'monday' && WEEKDAYS.includes(preferred) && preferred !== 'monday'
  if (list.length > 0 && !isColumnDefault) return list
  return WEEKDAYS.includes(preferred) ? [preferred] : []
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
 * - monthly: the same position in the month as that visit (2nd Tuesday). A first visit on a 5th one
 *   (day 29 to 31) means the last one of every month, since most months have only four.
 *
 * `from` only cuts the list: it never changes which weeks or which position are "on".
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
    if (rec.frequencia === 'monthly') {
      const inPosition = position === 5 ? getDate(d) + 7 > getDaysInMonth(d) : Math.ceil(getDate(d) / 7) === position
      if (!inPosition) continue
    }
    result.push({ date: iso(d), service: serviceFor(rec, day) })
  }
  return result
}

function endTime(start: string, minutes: number): string {
  const [h, m] = start.split(':').map(Number)
  const total = (h * 60 + m + minutes) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** The add-ons of a plan as a visit lists them. They cost 0 here: the plan's `valor` already holds their price. */
function visitAddons(codes: string[] | null, names: Map<string, string>) {
  const quantity = new Map<string, number>()
  for (const code of codes ?? []) quantity.set(code, (quantity.get(code) ?? 0) + 1)
  return [...quantity].map(([codigo, quantidade]) => ({ codigo, nome: names.get(codigo) ?? codigo, preco: 0, quantidade }))
}

interface VisitRow {
  cliente_id: string
  recorrencia_id: string
  e_recorrente: true
  tipo: string
  data: string
  horario_inicio: string
  horario_fim_estimado: string
  duracao_minutos: number
  valor: number | null
  addons: ReturnType<typeof visitAddons>
  status: 'agendado'
}

/**
 * Creates the visits that active recurrences ask for from tomorrow through today + 60 days (New York)
 * and that do not exist yet. Safe to run any number of times.
 *
 * A customer who is archived, or whose `clientes.status` is `pausado` or `cancelado`, gets no new visit.
 *
 * Three rules decide that a date is NOT created:
 * 1. It is on or before the recurrence's `ultimo_agendamento` (the last date ever generated for it). What
 *    was generated once is the admin's from then on: a visit deleted or moved to another day is not put
 *    back, and a change of weekdays takes effect after the last generated visit. NULL = whole window.
 * 2. A visit with the same recurrence and date exists, whatever its status or time (covers a run that
 *    died before writing `ultimo_agendamento`, and two runs at once).
 * 3. Monthly only: the calendar month already holds any visit of the recurrence, whatever its status or day,
 *    or is the month of `ultimo_agendamento` (its visit may have been deleted or moved out of the month).
 *
 * `ultimo_agendamento` is brought up to date on every run, also when nothing was inserted (see `finish`).
 *
 * `error` is set when something was not created; `created` still says how many visits were. A failed
 * `ultimo_agendamento` update is only logged: the visits exist and the next run writes it.
 */
export async function generateRecurringAppointments(
  supabase: SupabaseClient,
  today: string = todayNY()
): Promise<{ created: number; error?: string }> {
  const from = iso(addDays(parseISO(today), 1))
  const to = iso(addDays(parseISO(today), HORIZON_DAYS))

  // shortcut: one request, so more than 1000 active recurrences would be cut short; page it like the read below if that day comes.
  // An archived customer (clientes.deleted_at) gets no new visits, even with a recurrence left on or turned on again.
  const { data: recurrences, error: recError } = await supabase
    .from('recorrencias')
    .select('*, clientes!inner(deleted_at, status)')
    .eq('ativo', true)
    .is('clientes.deleted_at', null)
  if (recError) {
    logger.error('[recurrences] could not read recurrences', { code: recError.code })
    return { created: 0, error: 'read_failed' }
  }

  // Neither does a customer the admin marked paused or cancelled: the status menu leaves recorrencias.ativo on.
  // Filtered here and not in the query, where NOT IN would also drop a customer with no status. Visits that
  // already exist stay; back to another status, the visits start again from the next day.
  const active = ((recurrences ?? []) as RecurrenceRow[])
    .filter((rec) => !NO_NEW_VISITS_STATUS.includes(rec.clientes?.status ?? ''))

  // Add-on names, read only when a plan has add-ons. No `ativo` filter: an add-on retired from the catalogue was
  // still sold. A failed read creates nothing: visits are never rewritten, so one created without its add-ons would stay so.
  const addonNames = new Map<string, string>()
  if (active.some((rec) => rec.addons_selecionados?.length)) {
    const { data: catalogue, error: addonError } = await supabase.from('addons').select('codigo, nome')
    if (addonError) {
      logger.error('[recurrences] could not read add-ons', { code: addonError.code })
      return { created: 0, error: 'read_failed' }
    }
    for (const addon of catalogue ?? []) addonNames.set(addon.codigo, addon.nome)
  }

  const wanted: VisitRow[] = []
  const monthly = new Set<string>()
  for (const rec of active) {
    const horario = rec.horario ?? ''
    const reason = unusable(rec) ?? (/^\d{1,2}:\d{2}/.test(horario) ? null : 'invalid_time')
    if (reason) {
      logger.warn('[recurrences] recurrence skipped', { recurrenceId: rec.id, reason })
      continue
    }
    const isMonthly = rec.frequencia === 'monthly'
    if (isMonthly) monthly.add(rec.id)
    const last = parseISO(rec.ultimo_agendamento ?? '')
    const after = isValid(last) ? iso(addDays(isMonthly ? endOfMonth(last) : last, 1)) : from
    const duration = rec.duracao_minutos || 180
    const addons = visitAddons(rec.addons_selecionados, addonNames)
    for (const { date, service } of occurrences(rec, after > from ? after : from, to)) {
      wanted.push({
        cliente_id: rec.cliente_id,
        recorrencia_id: rec.id,
        e_recorrente: true,
        tipo: service,
        data: date,
        horario_inicio: horario,
        horario_fim_estimado: endTime(horario, duration),
        duracao_minutos: duration,
        valor: rec.valor,
        addons,
        status: 'agendado',
      })
    }
  }
  if (wanted.length === 0) return { created: 0 }

  // Every way out after the read goes through here. For each recurrence, ultimo_agendamento becomes the
  // latest wanted date that is stored (found by the read or inserted now), so a run that stored visits
  // without writing it (answer lost, update failed) is caught up by the next one. It never steps over a
  // wanted date that is not stored, or that date would never be created. Wanted dates are all after the
  // stored value, so it only moves forward.
  const finish = async (stored: Set<string>, result: { created: number; error?: string }) => {
    const latest = new Map<string, string>()
    const stopped = new Set<string>()
    for (const row of wanted) { // in date order within each recurrence
      const id = row.recorrencia_id
      if (stopped.has(id)) continue
      if (stored.has(`${id}|${row.data}`)) latest.set(id, row.data)
      else if (!(monthly.has(id) && stored.has(`${id}|${row.data.slice(0, 7)}`))) stopped.add(id) // not rule 3: it is owed
    }
    for (const [recurrenceId, date] of latest) {
      const { error } = await supabase.from('recorrencias').update({ ultimo_agendamento: date }).eq('id', recurrenceId)
      if (error) logger.error('[recurrences] could not update ultimo_agendamento', { recurrenceId, code: error.code })
    }
    return result
  }

  // Whole calendar months at both ends, for rule 3.
  const readFrom = iso(startOfMonth(parseISO(from)))
  const readTo = iso(endOfMonth(parseISO(to)))

  // Two runs at once: with the unique index of migration 40 the slower insert fails as a whole (23505).
  // It then reads again and inserts only what is still missing; a second failure is an error.
  for (let attempt = 1; ; attempt++) {
    const taken = new Set<string>() // 'recurrence|YYYY-MM-DD' and 'recurrence|YYYY-MM'
    for (let offset = 0; ; ) {
      const { data, error } = await supabase
        .from('agendamentos')
        .select('recorrencia_id, data')
        .not('recorrencia_id', 'is', null)
        .gte('data', readFrom)
        .lte('data', readTo)
        .order('id')
        .range(offset, offset + PAGE - 1)
      if (error) {
        logger.error('[recurrences] could not read existing visits', { code: error.code })
        return { created: 0, error: 'read_failed' }
      }
      if (!data || data.length === 0) break // only an empty page ends it: a short page may be the server's own cap
      // shortcut: a visit deleted by someone between two pages shifts the rest and one row can be skipped;
      // page by id (gt last id) if the future recurring visits ever stop fitting in one page.
      for (const visit of data) {
        taken.add(`${visit.recorrencia_id}|${visit.data}`)
        taken.add(`${visit.recorrencia_id}|${String(visit.data).slice(0, 7)}`)
      }
      offset += data.length
    }

    const byRecurrence = new Map<string, VisitRow[]>()
    for (const row of wanted) {
      if (taken.has(`${row.recorrencia_id}|${row.data}`)) continue
      if (monthly.has(row.recorrencia_id) && taken.has(`${row.recorrencia_id}|${row.data.slice(0, 7)}`)) continue
      byRecurrence.set(row.recorrencia_id, [...(byRecurrence.get(row.recorrencia_id) ?? []), row])
    }
    const missing = [...byRecurrence.values()].flat()
    if (missing.length === 0) return finish(taken, { created: 0 })

    const { error } = await supabase.from('agendamentos').insert(missing)
    if (error?.code === '23505') {
      if (attempt === 1) continue
      logger.error('[recurrences] insert hit a unique violation twice, nothing was created', { code: error.code, rows: missing.length })
      return finish(taken, { created: 0, error: 'insert_failed' })
    }

    // Anything that is not the database refusing the data (SQLSTATE class 22 or 23) may be an insert that
    // went in and whose answer was lost: nothing is sent again, the next run reads what is there.
    if (error && !/^2[23][0-9A-Z]{3}$/.test(error.code ?? '')) {
      logger.error('[recurrences] insert failed, nothing was sent again', { code: error.code, rows: missing.length })
      return finish(taken, { created: 0, error: 'insert_failed' })
    }

    let refused = 0
    if (error) {
      // One row the database refuses takes the whole insert down with it (and stores nothing). Each
      // recurrence alone, so that a bad one (a service code agendamentos.tipo does not accept) stops only itself.
      logger.warn('[recurrences] insert failed, trying one recurrence at a time', { code: error.code, rows: missing.length })
      for (const [recurrenceId, rows] of byRecurrence) {
        const { error: ownError } = await supabase.from('agendamentos').insert(rows)
        if (!ownError) continue
        logger.error('[recurrences] visits of a recurrence were refused', { recurrenceId, code: ownError.code, rows: rows.length })
        byRecurrence.delete(recurrenceId)
        refused++
      }
    }

    const inserted = [...byRecurrence.values()].flat()
    for (const row of inserted) taken.add(`${row.recorrencia_id}|${row.data}`)
    const created = inserted.length

    logger.info('[recurrences] visits created', { created, recurrences: byRecurrence.size, refused })
    return finish(taken, refused > 0 ? { created, error: 'insert_failed' } : { created })
  }
}

/**
 * A signed contract is in force. Called once, by the signing action, after the signature is stored:
 * 1. the customer becomes 'ativo' (first: the generator skips a paused or cancelled customer);
 * 2. the plan the new-contract page stored OFF for this contract (`awaitingContract`) is turned on, by the rule
 *    every screen follows (`recurrenceActivation`: an old row that still has live visits ahead takes the plan's
 *    columns instead, and the spare row is removed);
 * 3. the visits are generated now (a failure there only leaves them to the nightly job).
 *
 * 'no_plan': a one-time contract, or one saved before plans waited for the signature (its plan is already on).
 * 'kept_active_plan': the customer already has an active plan, and a second one would double every visit.
 * Never throws: the signature stands whatever happens here. What was not done is logged, and the contract page
 * shows a signed contract whose customer has no active plan.
 */
export async function startContractPlan(
  supabase: SupabaseClient,
  contractId: string,
): Promise<'started' | 'no_plan' | 'kept_active_plan' | 'failed'> {
  const failed = (step: string, code?: string) => {
    logger.error('[contracts] plan not started after the signature', { contractId, step, code })
    return 'failed' as const
  }
  try {
    const { data: contract, error: contractError } = await supabase
      .from('contratos').select('cliente_id').eq('id', contractId).maybeSingle()
    if (contractError || !contract) return failed('read_contract', contractError?.code)
    const clientId = contract.cliente_id as string

    const { error: statusError } = await supabase.from('clientes').update({ status: 'ativo' }).eq('id', clientId)
    if (statusError) return failed('client_status', statusError.code)

    const { data: plans, error: planError } = await supabase
      .from('recorrencias')
      .select('id, frequencia, dia_preferido, horario, tipo_servico, duracao_minutos, valor, data_inicio')
      .eq('motivo_pausa', awaitingContract(contractId))
      .eq('ativo', false)
      .limit(1)
    if (planError) return failed('read_plan', planError.code)
    if (!plans?.length) return 'no_plan'
    const { id: planId, ...columns } = plans[0] as { id: string } & Record<string, unknown>

    const { data: active, error: activeError } = await supabase
      .from('recorrencias').select('id').eq('cliente_id', clientId).eq('ativo', true).limit(1)
    if (activeError) return failed('read_active', activeError.code)
    if (active?.length) {
      logger.warn('[contracts] customer already has an active plan, the contract plan stays off', { contractId })
      return 'kept_active_plan'
    }

    const read = await readInactiveRecurrences(supabase, clientId)
    if (read.error) return failed('read_inactive', read.error.code)
    const write = recurrenceActivation(read.inactive.filter((row) => row.id !== planId), read.liveAhead, columns)
    // .select('id'): an UPDATE that matches no row returns no error
    const { data: on, error: onError } = await supabase
      .from('recorrencias')
      .update(write.kind === 'reuse' ? { ...write.columns, motivo_pausa: null } : { ativo: true, motivo_pausa: null })
      .eq('id', write.kind === 'reuse' ? write.row.id : planId)
      .select('id')
    if (onError || !on?.length) return failed('turn_on', onError?.code)
    if (write.kind === 'reuse') {
      const { error: spareError } = await supabase.from('recorrencias').delete().eq('id', planId)
      if (spareError) logger.warn('[contracts] spare plan row not removed (it is off)', { contractId, code: spareError.code })
    }

    await generateRecurringAppointments(supabase) // logs its own failures; the nightly job creates what is missing
    return 'started'
  } catch (error) {
    return failed('threw', error instanceof Error ? error.name : undefined)
  }
}
