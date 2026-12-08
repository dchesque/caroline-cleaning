// lib/ai/state-machine/handlers/reschedule.ts

import type { StateHandler } from '../types'
import { parseConfirmation } from '../parsers'
import { askAgain } from './ask-again'
import { backToList } from './cancel'

/**
 * CONFIRM_RESCHEDULE: Confirm that the user wants to reschedule the selected appointment.
 * If yes → remember the old visit and go to ASK_DATE for the new one. NOTHING is cancelled here:
 *          the old visit is cancelled by CREATE_BOOKING, once the new one exists.
 * If no → return to DETECT_INTENT.
 */
export const handleConfirmReschedule: StateHandler = async (message, context, _services, llm) => {
  // Only a visit from the session's own list can be rescheduled
  const selected = (context.appointments ?? []).find(a => a.id === context.target_appointment_id)
  if (!selected) return backToList

  const confirmation = () => llm.generate('confirm_reschedule', { date: selected.date, time: selected.time })

  if (!message) {
    // Silent entry — show the reschedule confirmation prompt
    return {
      nextState: 'CONFIRM_RESCHEDULE',
      response: await confirmation(),
    }
  }

  // "change it" answers "reschedule this visit?" with yes; "keep it" with no. A writing step: no model.
  const answer = parseConfirmation(message, 'reschedule')

  // Only a clear yes reschedules. Not understood (or "actually, ..."): ask again, nothing changes.
  if (answer === null || answer === 'correction') {
    return askAgain(context, 'CONFIRM_RESCHEDULE', await confirmation())
  }

  if (answer === 'yes') {
    return {
      nextState: 'ASK_DATE',
      response: await llm.generate('reschedule_pick_date', {}),
      contextUpdates: {
        // If the customer gives up on the way, the old visit simply stays
        reschedule_from_id: selected.id,
        target_appointment_id: null,
        selected_date: null,
        selected_time: null,
        booking_id: null,
        booking_confirmed: false,
        // Same service, length and add-ons as the visit being moved: times are searched for that length
        service_type: selected.service_type ?? context.service_type,
        duration_minutes: selected.duration_minutes ?? null,
        selected_addons: selected.addons ?? [],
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
