// lib/ai/state-machine/handlers/cancel.ts

import type { StateHandler } from '../types'
import { parseIndex } from '../parsers'
import { askAgain, readYesNo, UNCLEAR_REASSURANCE } from './ask-again'
import { todayNY } from '@/lib/utils'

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

  // Filter to future appointments that are not cancelled/completed
  const now = todayNY()
  const futureAppointments = history.appointments.filter(
    (a: any) => a.date >= now && !['cancelado', 'concluido', 'reagendado'].includes(a.status)
  )

  if (futureAppointments.length === 0) {
    const response = await llm.generate('no_upcoming_appointments', {
      name: context.cliente_nome,
    })
    return {
      nextState: 'DETECT_INTENT',
      response,
    }
  }

  // The numbered list the customer answers is the same one `parseIndex` reads
  const response = await llm.generate('show_appointments', {
    appointments: futureAppointments.map((a: any) => ({ date: a.date, time: a.time, service: a.service_type })),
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
    }
  }

  // The row is always picked by position in OUR list; an id or date from the model is never used
  let index = parseIndex(message, appointments.length)
  if (index === null) {
    const extracted = await llm.extract('appointment_selection', message, {
      appointments: appointments.map((a: any, i: number) => ({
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
  const selectedId: string = appointments[index].id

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
export const handleConfirmCancelResponse: StateHandler = async (message, context, services, llm) => {
  if (!context.target_appointment_id) {
    return {
      nextState: 'SHOW_APPOINTMENTS',
      response: await llm.generate('invalid_selection', {}),
    }
  }

  const appointment = (context.appointments ?? []).find(
    (a: any) => a.id === context.target_appointment_id
  )
  if (!appointment) {
    return {
      nextState: 'SHOW_APPOINTMENTS',
      response: await llm.generate('invalid_selection', {}),
      contextUpdates: { target_appointment_id: null },
    }
  }

  const confirmation = () => llm.generate('confirm_cancel', { date: appointment.date, time: appointment.time })

  if (!message) {
    // Silent entry — show the confirmation prompt
    return {
      nextState: 'CONFIRM_CANCEL',
      response: await confirmation(),
    }
  }

  // "cancel it" answers "cancel this visit?" with yes; "keep it" with no. A writing step: no model.
  const answer = await readYesNo(message, llm, {
    model: false,
    polarity: { yes: /\bcancel\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/, unclear: UNCLEAR_REASSURANCE },
  })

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
 * CANCEL_APPOINTMENT: Execute the cancellation. Silent handler.
 */
export const handleCancelAppointment: StateHandler = async (_message, context, services, llm) => {
  const appointmentId = context.target_appointment_id

  if (!appointmentId) {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('cancel_error', {}),
    }
  }

  // The reply names the visit: look it up before cancelling, and cancel nothing we cannot name
  const appointment = (context.appointments ?? []).find((a: any) => a.id === appointmentId)
  if (!appointment) {
    return {
      nextState: 'SHOW_APPOINTMENTS',
      response: await llm.generate('invalid_selection', {}),
      contextUpdates: { target_appointment_id: null },
    }
  }

  let result
  try {
    result = await services.cancelAppointment(appointmentId)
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

  const response = await llm.generate('cancel_error', {})
  return {
    nextState: 'DETECT_INTENT',
    response,
    contextUpdates: {
      target_appointment_id: null,
    },
  }
}
