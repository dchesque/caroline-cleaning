// lib/ai/state-machine/handlers/faq.ts

import type { CarolState, SessionContext, StateHandler } from '../types'
import type { CarolServices, UpdateResult } from '@/lib/services/carol-services'
import { logger } from '@/lib/logger'
import { FAQ_FALLBACK } from '@/lib/ai/replies'
import { guardFaqAnswer } from '@/lib/ai/llm'

/** True only when the write reports 'updated' with at least one field written. */
async function saved(write: () => Promise<UpdateResult>, what: string): Promise<boolean> {
  try {
    const result = await write()
    return result.status === 'updated' && result.updated_fields.length > 0
  } catch (err) {
    // The error's name only: its message can quote the row
    logger.error(`[faq] Failed to save ${what}`, { error: err instanceof Error ? err.name : 'unknown' })
    return false
  }
}

const savePets = (services: CarolServices, clientId: string, pets: string) =>
  saved(() => services.updateLead(clientId, { tem_pets: 'true', pets_detalhes: pets }), 'pet info')

// Added to the notes on file, never in their place: the service reads them in the call that writes
const saveAllergy = (services: CarolServices, clientId: string, allergy: string) =>
  saved(() => services.appendLeadNote(clientId, `Allergy: ${allergy}`), 'allergy info')

/**
 * Pet / allergy info given before the session had a client row: written now that there is one.
 * What could not be written stays pending.
 */
export async function savePendingLeadInfo(
  clientId: string,
  pending: NonNullable<SessionContext['pending_lead_info']>,
  services: CarolServices,
): Promise<Partial<SessionContext>> {
  const { pets, allergy } = pending
  const left: typeof pending = {}
  const updates: Partial<SessionContext> = {}
  if (pets) {
    if (await savePets(services, clientId, pets)) updates.pets_info = pets
    else left.pets = pets
  }
  if (allergy) {
    if (await saveAllergy(services, clientId, allergy)) updates.allergy_info = allergy
    else left.allergy = allergy
  }
  return { ...updates, pending_lead_info: left.pets || left.allergy ? left : null }
}

/** Back to where the customer was, never to the info step itself. */
const backFrom = (context: SessionContext, step: CarolState): CarolState =>
  !context.previousState || context.previousState === step ? 'DETECT_INTENT' : context.previousState

/**
 * FAQ_RESPONSE: answer a general question only from what the admin stored, checked by guardFaqAnswer.
 * Any failure (read, model, empty or guarded answer) ends in the fixed FAQ_FALLBACK.
 * After answering, return to DETECT_INTENT for the next user request.
 */
export const handleFaqResponse: StateHandler = async (message, context, services, llm) => {
  const question = context.faq_question ?? message ?? ''
  let answer = FAQ_FALLBACK
  try {
    const facts = await services.getBusinessInfo()
    const stored = facts.name || facts.phone || facts.email || facts.hours || facts.cities.length || facts.faq.length
    if (question.trim() && stored) answer = guardFaqAnswer(await llm.generateFaq(question, facts), facts)
  } catch (err) {
    logger.error('[faq] Could not answer from stored data', { error: err instanceof Error ? err.name : 'unknown' })
  }

  return {
    nextState: 'DETECT_INTENT',
    // The fallback already ends with a question: a second one would confuse the customer
    response: answer === FAQ_FALLBACK ? answer : `${answer}\n\n${await llm.generate('anything_else', {})}`,
    contextUpdates: {
      faq_question: null,
      callback_offered: answer === FAQ_FALLBACK,
    },
  }
}

/**
 * DEFLECT_PRICE: Explain the free first visit model and deflect direct pricing questions.
 */
export const handleDeflectPrice: StateHandler = async (_message, _context, _services, llm) => {
  const response = await llm.generate('deflect_price', {})

  return {
    nextState: 'DETECT_INTENT',
    response,
    // The reply ends with "Want me to schedule it?": the next message answers it
    contextUpdates: { schedule_offered: true },
  }
}

/**
 * SAVE_PET_INFO: Extract pet details from the user's message and update customer record.
 * Returns to the previous state so the flow continues where it left off.
 */
export const handleSavePetInfo: StateHandler = async (message, context, services, llm) => {
  if (!message) {
    const response = await llm.generate('ask_pet_info', {})
    return {
      nextState: 'SAVE_PET_INFO',
      response,
    }
  }

  // What the customer typed, not a paraphrase by the model: the team reads this note before a visit
  const petDetails = message.trim()

  // No client row yet: kept in the session and written when the lead is created. Not called "saved".
  const clientId = context.cliente_id
  if (!clientId) {
    return {
      nextState: backFrom(context, 'SAVE_PET_INFO'),
      response: await llm.generate('info_noted', {}),
      contextUpdates: { pending_lead_info: { ...context.pending_lead_info, pets: petDetails } },
    }
  }

  // "Saved" is only said when the record was really updated
  if (!(await savePets(services, clientId, petDetails))) {
    // The reply ends with "...or have someone call you back?": the next message answers it
    return { nextState: 'DETECT_INTENT', response: await llm.generate('update_failed', {}), contextUpdates: { callback_offered: true } }
  }

  const response = await llm.generate('pet_info_saved', {})

  return {
    nextState: backFrom(context, 'SAVE_PET_INFO'),
    response,
    contextUpdates: {
      pets_info: petDetails,
    },
  }
}

/**
 * SAVE_ALLERGY_INFO: Extract allergy details from the user's message and update customer record.
 * Returns to the previous state so the flow continues where it left off.
 */
export const handleSaveAllergyInfo: StateHandler = async (message, context, services, llm) => {
  if (!message) {
    const response = await llm.generate('ask_allergy_info', {})
    return {
      nextState: 'SAVE_ALLERGY_INFO',
      response,
    }
  }

  // Safety information: what the customer typed, never a paraphrase by the model
  const allergyDetails = message.trim()

  // No client row yet: kept in the session and written when the lead is created. Not called "saved".
  const clientId = context.cliente_id
  if (!clientId) {
    return {
      nextState: backFrom(context, 'SAVE_ALLERGY_INFO'),
      response: await llm.generate('info_noted', {}),
      contextUpdates: { pending_lead_info: { ...context.pending_lead_info, allergy: allergyDetails } },
    }
  }

  if (!(await saveAllergy(services, clientId, allergyDetails))) {
    // The reply ends with "...or have someone call you back?": the next message answers it
    return { nextState: 'DETECT_INTENT', response: await llm.generate('update_failed', {}), contextUpdates: { callback_offered: true } }
  }

  const response = await llm.generate('allergy_info_saved', {})

  return {
    nextState: backFrom(context, 'SAVE_ALLERGY_INFO'),
    response,
    contextUpdates: {
      allergy_info: allergyDetails,
    },
  }
}
