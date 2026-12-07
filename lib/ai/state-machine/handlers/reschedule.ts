// lib/ai/state-machine/handlers/reschedule.ts

import type { StateHandler } from '../types'
import { logger } from '@/lib/logger'

/**
 * CONFIRM_RESCHEDULE: Confirm that the user wants to reschedule the selected appointment.
 * If yes → cancel the old appointment and go to ASK_DATE for a new one.
 * If no → return to DETECT_INTENT.
 */
export const handleConfirmReschedule: StateHandler = async (message, context, services, llm) => {
  if (!message) {
    // Silent entry — show the reschedule confirmation prompt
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

    const response = await llm.generate('confirm_reschedule', {
      date: appointment.date,
      time: appointment.time,
    })

    return {
      nextState: 'CONFIRM_RESCHEDULE',
      response,
    }
  }

  const intent = await llm.classifyIntent(message, ['yes', 'no'])

  if (intent === 'yes') {
    // Cancel the old appointment first
    const appointmentId = context.target_appointment_id
    if (appointmentId) {
      try {
        await services.cancelAppointment(appointmentId, 'Rescheduled via chat')
      } catch (cancelError) {
        logger.error('[reschedule] Failed to cancel old appointment', { error: cancelError instanceof Error ? cancelError.message : String(cancelError) })
        return {
          nextState: 'DONE',
          response: 'There was an issue cancelling the previous appointment. Please contact us directly.',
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
    },
  }
}
