// lib/ai/state-machine/handlers/faq.ts

import type { StateHandler } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import { logger } from '@/lib/logger'
import { FAQ_FALLBACK } from '@/lib/ai/replies'
import { guardFaqAnswer } from '@/lib/ai/llm'

/** True only when there is a client and `updateLead` reports 'updated' with at least one field written. */
async function saveLeadFields(
  services: CarolServices,
  clientId: string | null,
  updates: Parameters<CarolServices['updateLead']>[1],
  what: string,
): Promise<boolean> {
  if (!clientId) return false
  try {
    const result = await services.updateLead(clientId, updates)
    return result.status === 'updated' && result.updated_fields.length > 0
  } catch (err) {
    logger.error(`[faq] Failed to save ${what}`, { error: err instanceof Error ? err.message : String(err) })
    return false
  }
}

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
    logger.error('[faq] Could not answer from stored data', { error: err instanceof Error ? err.message : String(err) })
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

  const extracted = await llm.extract('pet_info', message)
  const petDetails = extracted?.pets ?? extracted?.details ?? message.trim()

  // "Saved" is only said when the record was really updated
  const saved = await saveLeadFields(services, context.cliente_id, {
    tem_pets: 'true',
    pets_detalhes: petDetails,
  }, 'pet info')
  if (!saved) {
    return { nextState: 'DETECT_INTENT', response: await llm.generate('update_failed', {}) }
  }

  const response = await llm.generate('pet_info_saved', {})

  // Return to the previous state, with fallback and self-loop prevention
  let returnState = context.previousState ?? 'DETECT_INTENT'
  if (returnState === 'SAVE_PET_INFO') {
    returnState = 'DETECT_INTENT'
  }

  return {
    nextState: returnState,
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

  const extracted = await llm.extract('allergy_info', message)
  const allergyDetails = extracted?.allergies ?? extracted?.details ?? message.trim()

  const saved = await saveLeadFields(services, context.cliente_id, {
    notas: `Allergies: ${allergyDetails}`,
  }, 'allergy info')
  if (!saved) {
    return { nextState: 'DETECT_INTENT', response: await llm.generate('update_failed', {}) }
  }

  const response = await llm.generate('allergy_info_saved', {})

  // Return to the previous state, with fallback and self-loop prevention
  let returnState = context.previousState ?? 'DETECT_INTENT'
  if (returnState === 'SAVE_ALLERGY_INFO') {
    returnState = 'DETECT_INTENT'
  }

  return {
    nextState: returnState,
    response,
    contextUpdates: {
      allergy_info: allergyDetails,
    },
  }
}
