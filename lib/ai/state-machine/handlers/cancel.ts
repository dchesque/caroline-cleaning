// lib/ai/state-machine/handlers/cancel.ts

import type { HandlerResult, StateHandler } from '../types'
import { parseConfirmation, parseIndex } from '../parsers'
import { askAgain } from './ask-again'
import { todayNY } from '@/lib/utils'
import { notifyAdmins } from '@/lib/services/evolutionService'

/** The chosen visit is not on the session's list: nothing is done to it, and the list is shown again in the same reply. */
export const backToList: HandlerResult = {
  nextState: 'SHOW_APPOINTMENTS',
  response: '',
  silent: true,
  contextUpdates: { target_appointment_id: null },
}

/**
 * SHOW_APPOINTMENTS: Fetch future appointments and display a numbered list.
 * Silent entry — generates the list and waits for selection.
 */
export const handleShowAppointments: StateHandler = async (_message, context, services, llm) => {
  if (!context.cliente_id) {
    const response = await llm.generate('no_client_id', {})
    return {
      nextState: 'COLLECT_PHONE',
      response,
    }
  }

  let history
  try {
    history = await services.getClientHistory(context.cliente_id)
  } catch {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('booking_error', {}),
    }
  }

  // Only what can be acted on: the service cancels (and so moves) a visit that is agendado or confirmado, today or later
  const now = todayNY()
  const futureAppointments = history.appointments.filter(
    a => a.date >= now && (a.status === 'agendado' || a.status === 'confirmado')
  )

  if (futureAppointments.length === 0) {
    const response = await llm.generate('no_upcoming_appointments', {
      name: context.cliente_nome,
    })
    return {
      nextState: 'DETECT_INTENT',
      response,
      // The reply ends with "Would you like to schedule one?": the next message answers it
      contextUpdates: { schedule_offered: true },
    }
  }

  // The numbered list the customer answers is the same one `parseIndex` reads
  const response = await llm.generate('show_appointments', {
    appointments: futureAppointments.map(a => ({ date: a.date, time: a.time, service: a.service_type })),
  })

  return {
    nextState: 'SELECT_APPOINTMENT',
    response,
    contextUpdates: {
      appointments: futureAppointments,
      retry_count: 0,
    },
  }
}

/**
 * SELECT_APPOINTMENT: Identify which appointment the user selected.
 * Routes to CONFIRM_CANCEL or CONFIRM_RESCHEDULE based on intent_flow.
 */
export const handleSelectAppointment: StateHandler = async (message, context, _services, llm) => {
  const appointments = context.appointments ?? []

  if (appointments.length === 0) {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('no_upcoming_appointments', { name: context.cliente_nome }),
      contextUpdates: { schedule_offered: true },
    }
  }

  // The row is always picked by position in OUR list; an id or date from the model is never used
  let index = parseIndex(message, appointments.length)
  if (index === null) {
    const extracted = await llm.extract('appointment_selection', message, {
      appointments: appointments.map((a, i) => ({
        number: i + 1,
        date: a.date,
        time: a.time,
        service_type: a.service_type,
      })),
    })
    const n = extracted?.index
    if (typeof n === 'number' && n >= 1 && n <= appointments.length) index = n - 1
  }

  if (index === null) {
    return askAgain(context, 'SELECT_APPOINTMENT', await llm.generate('invalid_selection', {}))
  }
  const selectedId = appointments[index].id

  const flow = context.intent_flow ?? 'cancel'

  if (flow === 'reschedule') {
    return {
      nextState: 'CONFIRM_RESCHEDULE',
      response: '',
      silent: true,
      contextUpdates: {
        target_appointment_id: selectedId,
        retry_count: 0,
      },
    }
  }

  return {
    nextState: 'CONFIRM_CANCEL',
    response: '',
    silent: true,
    contextUpdates: {
      target_appointment_id: selectedId,
      retry_count: 0,
    },
  }
}

/**
 * CONFIRM_CANCEL: Ask the user to confirm cancellation, then process yes/no.
 * On silent entry (no message), shows the confirmation prompt.
 * On user response, processes yes/no.
 */
export const handleConfirmCancelResponse: StateHandler = async (message, context, _services, llm) => {
  // Only a visit from the session's own list can be cancelled
  const appointment = (context.appointments ?? []).find(a => a.id === context.target_appointment_id)
  if (!appointment) return backToList

  const confirmation = () => llm.generate('confirm_cancel', { date: appointment.date, time: appointment.time })

  if (!message) {
    // Silent entry — show the confirmation prompt
    return {
      nextState: 'CONFIRM_CANCEL',
      response: await confirmation(),
    }
  }

  // "cancel it" answers "cancel this visit?" with yes; "keep it" with no. A writing step: no model.
  const answer = parseConfirmation(message, 'cancel')

  // Only a clear yes cancels. Not understood (or "actually, ..."): ask again, nothing changes.
  if (answer === null || answer === 'correction') {
    return askAgain(context, 'CONFIRM_CANCEL', await confirmation())
  }

  if (answer === 'yes') {
    return {
      nextState: 'CANCEL_APPOINTMENT',
      response: '',
      silent: true,
      contextUpdates: { retry_count: 0 },
    }
  }

  // User said no — go back to intent detection
  const response = await llm.generate('cancel_aborted', {})

  return {
    nextState: 'DETECT_INTENT',
    response,
    contextUpdates: {
      target_appointment_id: null,
      retry_count: 0,
    },
  }
}

/**
 * CANCEL_APPOINTMENT: The only step that cancels. Silent, reached in the same turn as the "yes" to CONFIRM_CANCEL.
 */
export const handleCancelAppointment: StateHandler = async (message, context, services, llm) => {
  // A message here means the last try failed half-way: it is not a "yes" to the question, so ask it again
  if (message) {
    return { nextState: 'CONFIRM_CANCEL', response: '', silent: true }
  }

  if (!context.cliente_id) {
    return { nextState: 'COLLECT_PHONE', response: await llm.generate('no_client_id', {}) }
  }

  // The reply names the visit: look it up before cancelling, and cancel nothing that is not on the session's list
  const appointment = (context.appointments ?? []).find(a => a.id === context.target_appointment_id)
  if (!appointment) return backToList

  let result
  try {
    // The service cancels it only as a visit of this client
    result = await services.cancelAppointment(appointment.id, context.cliente_id, 'Cancelled via chat')
  } catch {
    const response = await llm.generate('cancel_error', {})
    return {
      nextState: 'DETECT_INTENT',
      response,
      contextUpdates: {
        target_appointment_id: null,
      },
    }
  }

  if (result.status === 'cancelled') {
    // The owners hear of it now, not at the customer's door. Only a visit cancelled in this turn gets here
    // (a repeated "yes" is not_found), so it is one alert. Never awaited, never throws.
    void notifyAdmins('appointmentCancelled', {
      name: context.cliente_nome, phone: context.cliente_telefone, service: appointment.service_type,
      date: appointment.date, time: appointment.time, source: 'Carol (chat)',
    })

    const response = await llm.generate('cancel_success', {
      date: appointment.date,
      time: appointment.time,
    })

    return {
      nextState: 'DONE',
      response,
      contextUpdates: {
        target_appointment_id: null,
      },
    }
  }

  // not_found: no such upcoming visit of this client (cancelled or changed elsewhere since the list was shown).
  // Never reported as cancelled, and not "try again": say so, and the list as it is now follows in the same reply.
  return { ...backToList, response: await llm.generate('cancel_not_found', {}) }
}
