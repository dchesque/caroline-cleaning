// lib/ai/state-machine/handlers/booking.ts

import type { StateHandler, SessionContext, HandlerResult } from '../types'
import type { CarolLLM } from '../../llm'
import type { AddonInfo } from '@/lib/services/carol-services'
import { SERVICE_NAMES } from '../../replies'
import { getDurationForService } from '../validators'
import {
  MAX_DAYS_AHEAD, type DateProblem, dateProblem, mentionedWeekday, normalizeClock, parseClockTime, parseConfirmation, parseDate, parseDecline,
  parseServiceType, parseTime, timeIsUnclear, validDate, weekdayOf,
} from '../parsers'
import { askAgain, readDate, readYesNo } from './ask-again'
import { handleNewCustomerAddress } from './customer'
import { fireServerConversion } from '@/lib/tracking/server'
import { todayNY } from '@/lib/utils'
import { logger } from '@/lib/logger'
import { notifyAdmins } from '@/lib/services/evolutionService'

/** Service type from the customer's words: the parser first, then the model (checked against the closed list). */
async function readServiceType(message: string, llm: CarolLLM) {
  return parseServiceType(message) ?? (await llm.extract('service_type', message))?.service_type ?? null
}

// A booking starts here. A date and time still in the context belong to an earlier one: dropped before the
// address step, which goes straight to the summary when both are set (CREATE_LEAD).
const NEW_BOOKING = { selected_date: null, selected_time: null }

/**
 * CONFIRM_ADDRESS: Show the customer's current address and ask if it's still correct.
 */
export const handleConfirmAddress: StateHandler = async (message, context, services, llm) => {
  const address = context.cliente_endereco
  // No address on file: collect one instead of asking to confirm nothing
  if (!address) {
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('need_address', {}),
      contextUpdates: NEW_BOOKING,
    }
  }

  // First visit (silent entry): show address and ask for confirmation
  if (!message) {
    const response = await llm.generate('confirm_address', { address })

    return {
      nextState: 'CONFIRM_ADDRESS',
      response,
    }
  }

  // User responded: yes / no, or "that address is wrong"
  const answer = await readYesNo(message, llm)

  if (answer === null) {
    return askAgain(context, 'CONFIRM_ADDRESS', await llm.generate('confirm_address', { address }))
  }

  if (answer === 'yes') {
    return {
      nextState: 'ASK_SERVICE_TYPE',
      response: '',
      silent: true,
      contextUpdates: { retry_count: 0 },
    }
  }

  // "no, it's 55 Oak St, Fort Mill SC 29708": the new address is in the answer. It is read as the address step reads
  // one: with no ZIP the ZIP is asked, with one it goes through the area check before it is saved.
  // An address has a number in it; a plain "no" is not sent to the model.
  if (/\d/.test(message)) {
    const given = await handleNewCustomerAddress(message, { ...context, retry_count: 0, address_awaiting_zip: null }, services, llm)
    return { ...given, contextUpdates: { ...NEW_BOOKING, cliente_endereco: null, ...given.contextUpdates } }
  }

  // User said no (or that the address is wrong) — go back to collect a new address
  const response = await llm.generate('ask_address_again', {})

  return {
    nextState: 'NEW_CUSTOMER_ADDRESS',
    response,
    contextUpdates: { ...NEW_BOOKING, cliente_endereco: null, retry_count: 0 },
  }
}

/**
 * ASK_SERVICE_TYPE: Ask which service type (regular / deep / move_in_out).
 * If the user already stated one, extract and proceed.
 */
export const handleAskServiceType: StateHandler = async (message, context, services, llm) => {
  if (!message) {
    // Silent entry — ask for service type
    const response = await llm.generate('ask_service_type', {})
    return {
      nextState: 'ASK_SERVICE_TYPE',
      response,
    }
  }

  const serviceType = await readServiceType(message, llm)

  if (!serviceType) {
    return askAgain(context, 'ASK_SERVICE_TYPE', await llm.generate('ask_service_type', {}))
  }

  const duration = await services.getServiceDuration(serviceType)

  // Visit appointments skip add-ons (it's an evaluation, not a full service)
  const nextAfterService = serviceType === 'visit' ? 'ASK_DATE' : 'ASK_ADDONS'

  return {
    nextState: nextAfterService,
    response: '',
    silent: true,
    contextUpdates: {
      service_type: serviceType,
      duration_minutes: duration,
      selected_addons: [],
      retry_count: 0,
    },
  }
}

/**
 * ASK_ADDONS: Ask if the customer wants any additional services.
 * Lists active add-ons from DB. Calculates total duration including add-on minutes.
 */
export const handleAskAddons: StateHandler = async (message, context, services, llm) => {
  const addons = await services.getAddons()

  // No add-ons configured — skip straight to ASK_DATE
  if (!addons.length) {
    return {
      nextState: 'ASK_DATE',
      response: '',
      silent: true,
      contextUpdates: { selected_addons: [] },
    }
  }

  const addonsToShow = addons.map(a => ({ name: a.nome, description: a.descricao }))

  // Silent/empty entry — show add-ons menu
  if (!message || !message.trim()) {
    const response = await llm.generate('ask_addons', {
      addons: addonsToShow,
      service_type: context.service_type,
    })
    return { nextState: 'ASK_ADDONS', response }
  }

  // User responded — extract which add-ons they want
  const addonsListJson = JSON.stringify(addons.map(a => ({ codigo: a.codigo, nome: a.nome })))
  // "no", "no extras", "none, thanks" decline; "no fridge, just the oven" does not (a no followed by content is an answer).
  // Anything else is up to the model, and only codes from the list count
  const declined = parseDecline(message)
  const extracted = declined ? null : await llm.extract('addons_selection', message, { addons_list: addonsListJson })
  const selectedCodigos: string[] = declined ? [] : extracted?.selected_codigos ?? []
  const picked = addons.filter(a => selectedCodigos.includes(a.codigo))

  // Not understood, a bare "yes", or codes that are not on our list: ask again
  if (!declined && picked.length === 0) {
    return askAgain(
      context,
      'ASK_ADDONS',
      await llm.generate('ask_addons', { addons: addonsToShow, service_type: context.service_type }),
    )
  }

  const selectedAddons = picked
  const extraMinutes = selectedAddons.reduce((sum, a) => sum + a.minutos_adicionais, 0)
  const baseMinutes = await services.getServiceDuration(context.service_type ?? 'regular')

  return {
    nextState: 'ASK_DATE',
    response: '',
    silent: true,
    contextUpdates: {
      selected_addons: selectedAddons,
      duration_minutes: baseMinutes + extraMinutes,
      retry_count: 0,
    },
  }
}

/**
 * ASK_DATE: Prompt the user for a preferred date.
 * If a message is already present (e.g. user answered inline after reschedule confirmation),
 * process it immediately so the user never has to send the date twice.
 */
export const handleAskDate: StateHandler = async (message, context, services, llm) => {
  // If we don't have a service type yet, try to extract it from the current
  // message first — otherwise we'd throw away whatever the user just said
  // (e.g. "regular cleaning") and force them to repeat it.
  if (!context.service_type) {
    if (message && message.trim()) {
      const serviceType = await readServiceType(message, llm)
      if (serviceType) {
        // Delegate to the service-type handler by updating context and
        // continuing the booking chain. Use a silent transition so the next
        // handler (ASK_ADDONS or ASK_DATE for visits) runs immediately.
        const duration = await services.getServiceDuration(serviceType)
        const nextAfterService = serviceType === 'visit' ? 'ASK_DATE' : 'ASK_ADDONS'
        return {
          nextState: nextAfterService,
          response: '',
          silent: true,
          contextUpdates: {
            service_type: serviceType,
            duration_minutes: duration,
            selected_addons: [],
          },
        }
      }
    }

    // No service_type in the message — fall back to asking explicitly.
    const response = await llm.generate('ask_service_type', {})
    return {
      nextState: 'ASK_SERVICE_TYPE',
      response,
    }
  }

  // If the user already supplied a date in this message, try to extract and validate it
  if (message && message.trim()) {
    const dateStr = validDate(await readDate(message, llm), todayNY(), message, await services.getClosedWeekdays())

    if (dateStr) {
      // Valid date provided inline — skip the prompt and go straight to availability check
      return {
        nextState: 'CHECK_AVAILABILITY',
        response: '',
        silent: true,
        contextUpdates: { selected_date: dateStr, retry_count: 0 },
      }
    }
    // Date missing or invalid — fall through and ask for it
  }

  // No message (silent entry) or unparseable input — ask for date
  const response = await llm.generate('ask_date', {})

  return {
    nextState: 'COLLECT_DATE',
    response,
  }
}

/** Why the date cannot be booked, in the customer's terms: only what `dateProblem` itself enforces. */
const dateProblemReply = (problem: DateProblem, date: string | null, llm: CarolLLM) =>
  problem === 'today' ? llm.generate('date_same_day', {})
  : problem === 'past' ? llm.generate('date_in_past', {})
  : problem === 'closed' ? llm.generate('date_closed', { date: date as string })
  : problem === 'too_far' ? llm.generate('date_too_far', { days: MAX_DAYS_AHEAD })
  : problem === 'weekday' ? llm.generate('date_weekday_mismatch', { date: date as string })
  : llm.generate('invalid_date', {})

/**
 * COLLECT_DATE: Extract and validate the date from user input.
 * Must be in the future and on a day the company works.
 */
export const handleCollectDate: StateHandler = async (message, context, services, llm) => {
  const today = todayNY()
  const candidate = await readDate(message, llm)
  const problem = dateProblem(candidate, today, message, await services.getClosedWeekdays())

  if (problem) return askAgain(context, 'COLLECT_DATE', await dateProblemReply(problem, candidate, llm))
  const dateStr = candidate as string

  return {
    nextState: 'CHECK_AVAILABILITY',
    response: '',
    silent: true,
    contextUpdates: {
      selected_date: dateStr,
      retry_count: 0,
    },
  }
}

/**
 * CHECK_AVAILABILITY: Query available slots for the selected date. Silent handler.
 */
export const handleCheckAvailability: StateHandler = async (_message, context, services, llm) => {
  const date = context.selected_date
  const duration = context.duration_minutes ?? await services.getServiceDuration(context.service_type ?? 'regular')

  if (!date) {
    return {
      nextState: 'COLLECT_DATE',
      response: await llm.generate('ask_date', {}),
    }
  }

  let result
  try {
    result = await services.getAvailableSlots(date, duration)
  } catch {
    return {
      nextState: 'COLLECT_DATE',
      response: await llm.generate('availability_error', {}),
    }
  }

  if (result.slots.length > 0) {
    return {
      nextState: 'COLLECT_TIME',
      response: '',
      silent: true,
      contextUpdates: {
        available_slots: result.slots,
        duration_minutes: duration,
      },
    }
  }

  // No slots on this date
  return {
    nextState: 'NO_SLOTS',
    response: '',
    silent: true,
  }
}

/**
 * NO_SLOTS: No availability on the chosen date. Show alternatives from the next 7 days.
 */
export const handleNoSlots: StateHandler = async (_message, context, services, llm) => {
  const date = context.selected_date
  const duration = context.duration_minutes ?? await services.getServiceDuration(context.service_type ?? 'regular')

  if (!date) {
    return { nextState: 'COLLECT_DATE', response: await llm.generate('ask_date', {}) }
  }

  let result
  try {
    result = await services.getAvailableSlotsMultiDay(date, 7, duration)
  } catch {
    // No day could be checked: that is not "no open times"
    const response = await llm.generate('availability_error', {})
    return { nextState: 'COLLECT_DATE', response }
  }

  if (result.total_available === 0) {
    const response = await llm.generate('no_slots_at_all', {})
    return {
      nextState: 'COLLECT_DATE',
      response,
    }
  }

  const alternatives = result.days.slice(0, 3).map(day => ({
    date: day.date,
    slots: day.slots.map(s => s.time),
  }))

  const response = await llm.generate('no_slots_alternatives', { date, alternatives })

  return {
    nextState: 'COLLECT_DATE',
    response,
  }
}

/**
 * COLLECT_TIME: Extract a time from the user's message and validate it's among available slots.
 */
export const handleCollectTime: StateHandler = async (message, context, _services, llm) => {
  const slots = (context.available_slots ?? []).map(s => s.time)
  const date = context.selected_date

  // Nothing to choose from: go look for other days
  if (!date || slots.length === 0) {
    return { nextState: 'NO_SLOTS', response: '', silent: true }
  }

  if (!message) {
    // Show available times
    const response = await llm.generate('ask_time', { date, slots })
    return {
      nextState: 'COLLECT_TIME',
      response,
    }
  }

  let time = parseTime(message, slots)
  // A time the customer asked for that is not open (so the reply can say so)
  let asked: string | null = null
  // "not 2pm", "2pm or 10am": no time is read from it, by code or by the model
  if (!time && !timeIsUnclear(message)) {
    // The model sees the open times, so "early afternoon" can be read as one of them
    const hhmm = normalizeClock(parseClockTime(message) ?? (await llm.extract('time', message, { slots }))?.time ?? null)
    // A time from the model only counts when it is one of the open slots
    if (hhmm && slots.includes(hhmm)) time = hhmm
    else asked = hhmm
  }

  if (!time) {
    return askAgain(
      context,
      'COLLECT_TIME',
      asked ? await llm.generate('time_not_available', { time: asked, slots }) : await llm.generate('invalid_time', { slots }),
    )
  }

  // Nothing is written here: the summary comes next, and only a "yes" to it books.
  // A booking_id still in the context is of a visit finished earlier, not of this summary: forget it, or a
  // "no" here would cancel that visit and a "yes" would take it for the new one.
  return {
    nextState: 'CONFIRM_SUMMARY',
    response: '',
    silent: true,
    contextUpdates: {
      selected_time: time,
      booking_id: null,
      booking_confirmed: false,
      retry_count: 0,
    },
  }
}

type Missing = 'client' | 'address' | 'date' | 'time'
type PendingVisit = {
  client_id: string; phone: string; address: string; date: string; time: string; service: string; duration: number
}

/** What the summary shows and the booking needs, or the first piece that is still missing. */
function pendingVisit(context: SessionContext): PendingVisit | Missing {
  const { cliente_id: client_id, cliente_telefone: phone, cliente_endereco: address, selected_date: date, selected_time: time } = context
  if (!client_id || !phone) return 'client'
  if (!address) return 'address'
  if (!date) return 'date'
  if (!time) return 'time'
  const service = context.service_type ?? 'regular'
  return { client_id, phone, address, date, time, service, duration: context.duration_minutes ?? getDurationForService(service) }
}

/** Back to the step that collects the missing piece, with that step's own question. */
async function collectMissing(missing: Missing, llm: CarolLLM): Promise<HandlerResult> {
  if (missing === 'client') return { nextState: 'COLLECT_PHONE', response: await llm.generate('no_client_id', {}) }
  // The client row has no address (the service said so, or the session has none): whatever the session holds goes
  if (missing === 'address') {
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('need_address', {}),
      contextUpdates: { cliente_endereco: null, cliente_zip: null },
    }
  }
  return { nextState: missing === 'date' ? 'ASK_DATE' : 'COLLECT_TIME', response: '', silent: true }
}

/** '14:00' + 120 -> '16:00' */
function clockPlus(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number)
  const total = h * 60 + m + minutes
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** The message asks for a change, or names a day, date or time that is not the summary's. */
function asksForChange(message: string, visit: PendingVisit): boolean {
  if (/\b(?:instead|change|different|another|earlier|later)\b/i.test(message)) return true
  const day = mentionedWeekday(message)
  if (day !== null && day !== weekdayOf(visit.date)) return true
  const date = parseDate(message, todayNY())
  if (date && date !== visit.date) return true
  const time = parseClockTime(message)
  return time !== null && time !== visit.time
}

// What a correction is about, by the word the customer uses for it. Not parseServiceType: "move it to Friday" and
// "change the visit" are dates. Not "cleaning" either: that is what Carol herself calls the visit.
const SERVICE_WORD = /\b(?:service|deep|regular|move[\s-]?(?:in|out))\b/i
const ADDRESS_WORD = /\b(?:address|zip)\b/i
const WHEN_WORD = /\b(?:date|day|time|earlier|later)\b/i

/** The message names a day, a date or a time (the summary's own or another one), or asks for one by word. */
const namesWhen = (message: string): boolean =>
  WHEN_WORD.test(message) || /\d\s*[ap]\.?m\b|\b\d{1,2}:\d{2}\b/i.test(message) ||
  mentionedWeekday(message) !== null || parseDate(message, todayNY()) !== null

const ADDON_WORD = /\b(?:add-?ons?|add ons|extras?)\b/i
const nameWords = (name: string): string[] => name.toLowerCase().match(/[a-z]{4,}/g) ?? []
// "cleaning", "visit", "deep": words Carol uses for the visit itself, so never what names an add-on
const SERVICE_NAME_WORDS = new Set(Object.values(SERVICE_NAMES).flatMap(nameWords))

/**
 * The message is about the add-ons: it says "add-ons" or "extras", or it has a word that only ONE add-on's name has
 * ("oven" for "Inside the oven"; not "inside", which the fridge has too). Read by code from the names Carol shows.
 */
function namesAddon(message: string, addons: AddonInfo[]): boolean {
  if (ADDON_WORD.test(message)) return true
  const said = new Set(nameWords(message))
  const names = addons.map(addon => nameWords(addon.nome ?? '')) // a moved visit's stored add-on may have no name
  return names.some((name, i) => name.some(word =>
    said.has(word) && !SERVICE_NAME_WORDS.has(word) && !names.some((other, j) => j !== i && other.includes(word))))
}

const NAMING_FILLER = new Set(['the', 'my', 'a', 'new', 'just', 'only', 'and', 'please'])
/**
 * "the date", "the address please": the WHOLE message is the name of what to change (the answer to "what would you
 * like to change?"). One such word inside a sentence ("that time works", "have a great day") names nothing.
 */
function namesOnlyWhatToChange(message: string): boolean {
  const said = (message.toLowerCase().match(/[a-z]+/g) ?? []).filter(word => !NAMING_FILLER.has(word))
  return said.length > 0 && said.every(word => WHEN_WORD.test(word) || ADDRESS_WORD.test(word) || SERVICE_WORD.test(word))
}

/**
 * CONFIRM_SUMMARY: Show what Carol is about to book and ask. NOTHING is written here.
 * yes -> CREATE_BOOKING; correction -> the step it names (the service, the add-ons, a new date, the address), or the
 * question "what would you like to change?" when it names none; no -> nothing is booked; not understood -> the summary again.
 */
export const handleConfirmSummary: StateHandler = async (message, context, services, llm) => {
  const visit = pendingVisit(context)
  if (typeof visit === 'string') return collectMissing(visit, llm)

  const summary = await llm.generate('confirm_summary', {
    name: context.cliente_nome,
    phone: visit.phone,
    address: visit.address,
    service: visit.service,
    date: visit.date,
    time: visit.time,
    duration: visit.duration,
    addons: (context.selected_addons ?? []).map(a => a.nome).filter(Boolean), // a moved visit's stored add-on may have no name
  })

  // Silent entry: show the summary
  if (!message) {
    return { nextState: 'CONFIRM_SUMMARY', response: summary }
  }

  let intent = parseConfirmation(message, 'book') // writes: a sentence of the closed list, or ask again
  // "can we do wednesday instead", "3pm please": a correction phrased as a request. A correction writes nothing.
  if (intent === null && asksForChange(message, visit)) intent = 'correction'
  if (intent === null && namesOnlyWhatToChange(message)) intent = 'correction'

  // "remove the oven", "no add-ons", "can you take the oven off?": anything but a yes that names the add-ons is about
  // them, whatever else it says. The names are the ones the summary shows and the ones the menu offers (by code, once).
  const move = !!context.reschedule_from_id
  const offered = intent === 'yes' || move ? [] : await services.getAddons().catch((): AddonInfo[] => [])
  const addons = [...new Map([...offered, ...(context.selected_addons ?? [])].map(addon => [addon.codigo, addon])).values()]
  const aboutAddons = intent !== 'yes' && namesAddon(message, addons)
  if (aboutAddons) intent = 'correction'

  // Not understood: ask again. Nothing is booked on a guess.
  if (intent === null) {
    return askAgain(context, 'CONFIRM_SUMMARY', summary)
  }

  if (intent === 'yes') {
    return { nextState: 'CREATE_BOOKING', response: '', silent: true, contextUpdates: { retry_count: 0 } }
  }

  // correction / no: nothing was booked, so there is nothing to cancel.
  const kept: Partial<SessionContext> = { retry_count: 0 }

  // Except in a chat that was already at the summary when booking moved after the "yes": the old code had
  // written the visit. Cancel it, or a later booking here would be skipped as "already booked".
  // Only such an id gets here: every way into a new summary clears booking_id first.
  if (context.booking_id) {
    try {
      // not_found is as good as cancelled: that visit is already cancelled or past, nothing is left to cancel
      await services.cancelAppointment(context.booking_id, visit.client_id, 'Declined at the summary')
    } catch {
      // Still booked: do not say "I won't book it", and keep booking_id so the next "no" tries again
      return { nextState: 'CONFIRM_SUMMARY', response: await llm.generate('cancel_error', {}) }
    }
    kept.booking_id = null
    kept.booking_confirmed = false
  }

  // A new date, a new service and a "no": the pending date and time go
  const cleared: Partial<SessionContext> = { ...kept, selected_date: null, selected_time: null, available_slots: null }

  if (intent === 'correction') {
    // A day, a date or a time in the message is what changes: "the time of the cleaning" and "the 15th, same address"
    // ask for neither a new service nor a new address
    const when = namesWhen(message)
    // "change it to a deep cleaning": the service step asks it again, and add-ons, date and time follow from it.
    // Not on a move, which keeps the service of the visit it replaces.
    if (!move && !when && SERVICE_WORD.test(message)) {
      return { nextState: 'ASK_SERVICE_TYPE', response: await llm.generate('ask_service_type', {}), contextUpdates: cleared }
    }
    // The add-on step asks them again from nothing, and the date and time after it (the length changes). None of the
    // summary's add-ons is kept on a guess: what the next summary shows is what the customer picks there.
    // Not on a move, which keeps the add-ons of the visit it replaces.
    if (aboutAddons && !move) {
      return {
        nextState: 'ASK_ADDONS',
        response: await llm.generate('summary_change_addons', {}),
        silent: true,
        contextUpdates: { ...cleared, selected_addons: [], duration_minutes: await services.getServiceDuration(visit.service) },
      }
    }
    // A date or time inside the correction is not applied in the same turn: clear and ask
    if (when) return { nextState: 'ASK_DATE', response: await llm.generate('booking_correction', {}), contextUpdates: cleared }
    // "change the address": the address step asks it, checks its ZIP and saves it, then the summary comes back
    // (CREATE_LEAD) with the same date and time. Nothing in the correction itself is applied.
    if (ADDRESS_WORD.test(message)) {
      return {
        nextState: 'NEW_CUSTOMER_ADDRESS',
        response: await llm.generate('summary_change_address', {}),
        contextUpdates: { ...kept, cliente_endereco: null, cliente_zip: null },
      }
    }
    // "that's wrong", "can I change it": no step is guessed. Asked, and counted like any answer not understood.
    const again = askAgain(context, 'CONFIRM_SUMMARY', await llm.generate('summary_what_change', { move, addons: addons.length > 0 }))
    return { ...again, contextUpdates: { ...kept, ...again.contextUpdates } }
  }

  // "no" to the new time of a reschedule: the move is over. Say the old visit stays, and forget it here, so that
  // whatever the customer asks next ("yes, Friday") is not booked as if the old visit had been dealt with.
  if (context.reschedule_from_id) {
    const old = (context.appointments ?? []).find(a => a.id === context.reschedule_from_id)
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('reschedule_aborted', { date: old?.date, time: old?.time }),
      contextUpdates: { ...cleared, reschedule_from_id: null },
    }
  }

  return { nextState: 'DETECT_INTENT', response: await llm.generate('booking_cancelled_by_user', {}), contextUpdates: cleared }
}

/**
 * The visit is written: the customer reads that it is booked, in the same reply. Nothing sends a confirmation
 * message, so none is promised. booking_id only guards the visit being booked: a later one is a new visit.
 */
async function bookingDone(context: SessionContext, llm: CarolLLM): Promise<HandlerResult> {
  const { selected_date: date, selected_time: time } = context
  return {
    nextState: 'DONE',
    // Booked, but the context lost what the reply shows: close without stating a date
    response: date && time
      ? await llm.generate('done_booking', { name: context.cliente_nome, date, time })
      : await llm.generate('anything_else', {}),
    contextUpdates: { booking_id: null },
  }
}

/**
 * CREATE_BOOKING: The only step that writes the visit. Silent, reached in the same turn as the "yes" to the summary.
 */
export const handleCreateBooking: StateHandler = async (message, context, services, llm) => {
  // Already booked in this conversation: never a second visit
  if (context.booking_id) return bookingDone(context, llm)

  // A message here means the last try failed half-way: it is not a "yes" to the summary, so show it again
  if (message) {
    return { nextState: 'CONFIRM_SUMMARY', response: '', silent: true }
  }

  const visit = pendingVisit(context)
  if (typeof visit === 'string') return collectMissing(visit, llm)

  // The summary can wait past midnight (or for days) before the "yes": the date is checked again before any write
  const problem = dateProblem(visit.date, todayNY(), '', await services.getClosedWeekdays())
  if (problem) {
    return {
      nextState: 'COLLECT_DATE',
      response: await dateProblemReply(problem, visit.date, llm),
      contextUpdates: { selected_date: null, selected_time: null, available_slots: null },
    }
  }

  const result = await services.createAppointment({
    client_id: visit.client_id,
    service_type: visit.service,
    date: visit.date,
    time: visit.time,
    duration: visit.duration,
    addons: context.selected_addons ?? [],
    client_ip: context.browser_context?.clientIp,
    reschedule_from_id: context.reschedule_from_id ?? null,
    // What the customer wrote about a first visit. A move keeps the notes of the visit it replaces.
    notes: context.reschedule_from_id ? undefined : context.notas_visita ?? undefined,
  })

  if (result.status === 'conflict') {
    const open = result.available_times ?? []
    if (open.length === 0) {
      // Nothing left that day: look at other days
      return { nextState: 'NO_SLOTS', response: '', silent: true, contextUpdates: { selected_time: null, available_slots: null } }
    }
    return {
      nextState: 'COLLECT_TIME',
      response: await llm.generate('time_not_available', { time: visit.time, slots: open }),
      contextUpdates: {
        selected_time: null,
        available_slots: open.map(time => ({ time, end_time: clockPlus(time, visit.duration) })),
      },
    }
  }

  if (result.status === 'missing_address') {
    return collectMissing('address', llm)
  }

  if (result.status === 'limit') {
    return { nextState: 'ASK_CALLBACK_TIME', response: await llm.generate('booking_limit', {}) }
  }

  if (result.status !== 'created' || !result.appointment_id) {
    return {
      nextState: 'ASK_DATE',
      response: await llm.generate('booking_error', {}),
      contextUpdates: {
        selected_date: null,
        selected_time: null,
      },
    }
  }

  // From here the visit exists: nothing below may throw, or the engine would lose booking_id.

  // The customer already said yes
  try {
    await services.confirmAppointment(result.appointment_id)
  } catch {
    // Non-critical - the visit is booked, its status stays 'agendado'
  }

  // The one Schedule conversion (Meta CAPI + eventId for client dedup). Tracking never fails a booking.
  let pendingConversion: SessionContext['pending_conversion'] = null
  try {
    const conversion = fireServerConversion({
      eventName: 'Schedule',
      userData: {
        phone: context.cliente_telefone ?? undefined,
        email: context.cliente_email ?? undefined,
        first_name: context.cliente_nome ?? undefined,
        zip_code: context.cliente_zip ?? undefined,
        country: 'us',
      },
      customData: {
        content_name: context.service_type ?? 'cleaning',
        content_category: 'booking',
        order_id: result.appointment_id,
      },
      browserContext: context.browser_context,
    })
    pendingConversion = {
      eventId: conversion.eventId,
      eventName: conversion.eventName,
      userData: conversion.userData as Record<string, unknown>,
      customData: conversion.customData as Record<string, unknown>,
    }
  } catch {
    // The visit is booked either way
  }

  // A reschedule: the new visit exists, so the old one goes now, and only now. If that fails the new visit stays
  // (never undone) and the reply says so. The service booking the old visit itself again is not a move: nothing to cancel.
  let moved = ''
  // The old visit, once it is really cancelled: the owners then read one "moved" alert, not a new visit
  let replaced: { date: string; time: string } | null = null
  const oldId = context.reschedule_from_id
  if (oldId && oldId !== result.appointment_id) {
    // Only a visit from the session's own list, and the service cancels it only as a visit of this client
    const old = (context.appointments ?? []).find(a => a.id === oldId)
    let status = 'not_in_list'
    if (old) {
      try {
        status = (await services.cancelAppointment(oldId, visit.client_id, 'Rescheduled via chat')).status
      } catch {
        status = 'error'
      }
    }
    if (old && status === 'cancelled') {
      replaced = old
      moved = await llm.generate('reschedule_done', { old_date: old.date, old_time: old.time, date: visit.date, time: visit.time })
    } else {
      logger.error('[reschedule] new visit booked, old visit not cancelled', {
        appointmentId: result.appointment_id, rescheduleFromId: oldId, status,
      })
      // The reply promises the team: tell them, with the two ids only. Never awaited, never throws.
      void notifyAdmins('rescheduleOldVisitKept', { new_id: result.appointment_id, old_id: oldId })
      moved = await llm.generate('reschedule_old_kept', { date: visit.date, time: visit.time })
    }
  }

  // One WhatsApp alert to the owners per visit written. A visit this client already held (the same request
  // again after a turn that failed) was announced when it was written, unless the old visit goes in this turn:
  // then this is the turn in which the visit moved. Never awaited, never throws.
  if (!result.already_booked || replaced) {
    void notifyAdmins(replaced ? 'appointmentRescheduled' : 'newAppointment', {
      name: result.details?.client_name ?? context.cliente_nome,
      phone: context.cliente_telefone,
      service: visit.service,
      date: visit.date,
      time: visit.time,
      address: result.details?.address ?? context.cliente_endereco,
      source: 'Carol (chat)',
      ...(replaced ? { old_date: replaced.date, old_time: replaced.time } : {}),
    })
  }

  const done = await bookingDone(context, llm)
  return {
    ...done,
    response: [moved, done.response].filter(Boolean).join('\n\n'),
    contextUpdates: {
      ...done.contextUpdates,
      booking_confirmed: true,
      pending_conversion: pendingConversion,
      // Used once, whatever the result: they must never reach a later booking
      reschedule_from_id: null,
      notas_visita: null,
      retry_count: 0,
    },
  }
}

/**
 * COLLECT_PREFERENCE: no longer asked. Only a session parked there by the old "SMS or WhatsApp?" question gets
 * here: its visit is booked (booking_id), so whatever it answers it reads that, never the question again.
 */
export const handleBookingDone: StateHandler = async (_message, context, _services, llm) =>
  context.booking_id
    ? bookingDone(context, llm)
    : { nextState: 'DETECT_INTENT', response: await llm.generate('anything_else', {}) }
