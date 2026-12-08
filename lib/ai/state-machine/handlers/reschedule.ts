// lib/ai/state-machine/handlers/reschedule.ts

import type { StateHandler } from '../types'
import { askAgain, readYesNo, UNCLEAR_REASSURANCE } from './ask-again'
import { logger } from '@/lib/logger'

/**
 * CONFIRM_RESCHEDULE: Confirm that the user wants to reschedule the selected appointment.
 * If yes → cancel the old appointment and go to ASK_DATE for a new one.
 * If no → return to DETECT_INTENT.
 */
export const handleConfirmReschedule: StateHandler = async (message, context, services, llm) => {
  const selected = (context.appointments ?? []).find(
    (a: any) => a.id === context.target_appointment_id
  )

  if (!selected) {
    return {
      nextState: 'SHOW_APPOINTMENTS',
      response: await llm.generate('invalid_selection', {}),
      contextUpdates: { target_appointment_id: null },
    }
  }

  const confirmation = () => llm.generate('confirm_reschedule', { date: selected.date, time: selected.time })

  if (!message) {
    // Silent entry — show the reschedule confirmation prompt
    return {
      nextState: 'CONFIRM_RESCHEDULE',
      response: await confirmation(),
    }
  }

  // "change it" answers "reschedule this visit?" with yes; "keep it" with no. A writing step: no model.
  const answer = await readYesNo(message, llm, {
    model: false,
    polarity: { yes: /\b(?:change|reschedule|move)\b/, no: /\b(?:keep|leave)\b|\bnever ?mind\b/, unclear: UNCLEAR_REASSURANCE },
  })

  // Only a clear yes reschedules. Not understood (or "actually, ..."): ask again, nothing changes.
  if (answer === null || answer === 'correction') {
    return askAgain(context, 'CONFIRM_RESCHEDULE', await confirmation())
  }

  if (answer === 'yes') {
    // Cancel the old appointment first
    const appointmentId = context.target_appointment_id
    if (appointmentId) {
      try {
        await services.cancelAppointment(appointmentId, 'Rescheduled via chat')
      } catch (cancelError) {
        logger.error('[reschedule] Failed to cancel old appointment', { error: cancelError instanceof Error ? cancelError.message : String(cancelError) })
        return {
          nextState: 'DONE',
          response: await llm.generate('reschedule_cancel_failed', {}),
        }
      }
    }

    // Preserve service type from the old appointment if possible
    const appointment = (context.appointments ?? []).find(
      (a: any) => a.id === context.target_appointment_id
    )
    const serviceType = appointment?.service_type ?? context.service_type

    const response = await llm.generate('reschedule_pick_date', {})

    return {
      nextState: 'ASK_DATE',
      response,
      contextUpdates: {
        target_appointment_id: null,
        selected_date: null,
        selected_time: null,
        booking_id: null,
        booking_confirmed: false,
        service_type: serviceType,
        retry_count: 0,
      },
    }
  }

  // User said no — go back to intent detection
  const response = await llm.generate('reschedule_aborted', {})

  return {
    nextState: 'DETECT_INTENT',
    response,
    contextUpdates: {
      target_appointment_id: null,
      retry_count: 0,
    },
  }
}
