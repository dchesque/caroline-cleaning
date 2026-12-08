// lib/ai/state-machine/handlers/guardrail.ts

import type { StateHandler, CarolState, HandlerResult } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import { extractZipFromAddress } from '../validators'
import { askAgain } from './ask-again'
import type { SessionContext } from '@/lib/services/carol-services'
import { getServiceAreaCities } from '../../coverage'

/**
 * Route to the appropriate state based on a classified intent.
 * Shared by handleDetectIntent (in customer.ts) and handleDone.
 * Returns null if the intent is not a routable action (e.g. greeting/unknown).
 */
export function routeByIntent(
  intent: string,
  context: SessionContext,
  message: string,
): HandlerResult | null {
  const routed = routeTo(intent, context, message)
  // A new request starts here: a reschedule left unfinished must not cancel anything in what comes next
  return routed && { ...routed, contextUpdates: { ...routed.contextUpdates, reschedule_from_id: null } }
}

function routeTo(intent: string, context: SessionContext, message: string): HandlerResult | null {
  switch (intent) {
    case 'schedule': {
      if (context.is_returning && context.cliente_endereco) {
        return {
          nextState: 'CONFIRM_ADDRESS',
          response: '',
          silent: true,
          contextUpdates: { previousState: context.state, intent_retry_count: 0 },
        }
      }
      return {
        nextState: 'ASK_DATE',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }
    }

    case 'cancel':
      return {
        nextState: 'SHOW_APPOINTMENTS',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_flow: 'cancel', intent_retry_count: 0 },
      }

    case 'reschedule':
      return {
        nextState: 'SHOW_APPOINTMENTS',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_flow: 'reschedule', intent_retry_count: 0 },
      }

    case 'faq':
      return {
        nextState: 'FAQ_RESPONSE',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, faq_question: message, intent_retry_count: 0 },
      }

    case 'callback':
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }

    case 'update_info':
      return {
        nextState: 'UPDATE_CLIENT_INFO',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, update_request: message, intent_retry_count: 0 },
      }

    case 'price_inquiry':
      return {
        nextState: 'DEFLECT_PRICE',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }

    case 'pet_info':
      return {
        nextState: 'SAVE_PET_INFO',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }

    case 'allergy_info':
      return {
        nextState: 'SAVE_ALLERGY_INFO',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }

    case 'off_topic':
      return {
        nextState: 'GUARDRAIL',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0 },
      }

    default:
      return null
  }
}

/**
 * GUARDRAIL: The user said something off-topic. Politely redirect back to cleaning services.
 * Returns to previousState or DETECT_INTENT.
 */
export const handleGuardrail: StateHandler = async (_message, context, _services, llm) => {
  const response = await llm.generate('guardrail', {})

  let returnState = context.previousState ?? 'DETECT_INTENT'

  // Prevent self-loop and ping-pong
  if (returnState === 'GUARDRAIL' || returnState === 'DETECT_INTENT') {
    const guardrailRetries = (context._guardrail_retries || 0) + 1
    if (guardrailRetries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response,
        contextUpdates: { _guardrail_retries: 0 },
      }
    }
    return {
      nextState: 'DETECT_INTENT',
      response,
      contextUpdates: { _guardrail_retries: guardrailRetries },
    }
  }

  return {
    nextState: returnState,
    response,
  }
}

/**
 * UPDATE_CLIENT_INFO: Extract what the user wants to update and persist it.
 */
export const handleUpdateClientInfo: StateHandler = async (message, context, services, llm) => {
  const updateRequest = context.update_request ?? message ?? ''

  if (!context.cliente_id) {
    const response = await llm.generate('no_client_id', {})
    return {
      nextState: 'COLLECT_PHONE',
      response,
    }
  }

  // The `client_update` prompt answers {"updates": {name, phone, address, email}}; the schema checked it
  const extracted = await llm.extract('client_update', updateRequest)
  const found = extracted?.updates ?? {}

  const updates: Record<string, any> = {}

  if (found.name) updates.nome = found.name
  if (found.email) updates.email = found.email
  if (found.address) {
    // A new address must carry its ZIP, or the old ZIP would stay on the new address. Nothing is saved without it.
    const zip = extractZipFromAddress(found.address)
    if (!zip) {
      // update_request is cleared so the NEXT message is read fresh, not the old request again
      const again = askAgain(context, 'UPDATE_CLIENT_INFO', await llm.generate('need_zip_update', {}))
      return { ...again, contextUpdates: { ...again.contextUpdates, update_request: null } }
    }
    // The same area check a first address gets, BEFORE anything is saved: a visit is booked on the address on file.
    // Not covered (or the check failed): nothing of this request is saved and the session's address stays as it was.
    let covered
    try {
      covered = (await services.checkZipCoverage(zip)).covered
    } catch {
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('update_failed', {}),
        // The reply ends with "...or have someone call you back?": the next message answers it
        contextUpdates: { update_request: null, callback_offered: true },
      }
    }
    if (!covered) {
      const cities = await getServiceAreaCities()
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('zip_not_covered', {
          name: context.cliente_nome,
          cities: [...cities.nc.map(c => `${c} NC`), ...cities.sc.map(c => `${c} SC`)],
        }),
        contextUpdates: { update_request: null },
      }
    }
    updates.endereco_completo = found.address
    updates.zip_code = zip
  }
  // A phone change is an identity change: not done in chat

  if (Object.keys(updates).length === 0) {
    const retries = (context.retry_count || 0) + 1

    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('ask_intent', { name: context.cliente_nome }),
        contextUpdates: { update_request: null, retry_count: 0, intent_retry_count: 0 },
      }
    }

    const response = await llm.generate('ask_update_details', {})
    return {
      nextState: 'UPDATE_CLIENT_INFO',
      response,
      contextUpdates: { update_request: null, retry_count: retries },
    }
  }

  let result
  try {
    result = await services.updateLead(context.cliente_id, updates)
  } catch {
    result = null
  }

  // Only what was really written is confirmed, named in English (never a column name)
  const labels: Record<string, string> = { nome: 'name', endereco_completo: 'address', email: 'email' }
  const written = result?.status === 'updated' ? result.updated_fields.filter(f => f in labels) : []
  if (written.length === 0) {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('update_failed', {}),
      contextUpdates: { update_request: null, callback_offered: true },
    }
  }

  // Reflect changes in context
  const contextUpdates: Record<string, any> = { update_request: null }
  if (written.includes('nome')) contextUpdates.cliente_nome = updates.nome
  if (written.includes('endereco_completo')) {
    contextUpdates.cliente_endereco = updates.endereco_completo
    contextUpdates.cliente_zip = updates.zip_code
  }
  if (written.includes('email')) contextUpdates.cliente_email = updates.email

  const response = await llm.generate('info_updated', { saved: written.map(f => ({ label: labels[f], value: String(updates[f]) })) })

  return {
    nextState: 'DETECT_INTENT',
    response,
    contextUpdates,
  }
}

/**
 * DONE: The conversation has concluded. If the user sends another message,
 * classify the intent and route them back into the flow, or say goodbye.
 */
export const handleDone: StateHandler = async (message, context, _services, llm) => {
  if (!message) {
    // Silent entry — just say goodbye
    const response = await llm.generate('goodbye', {
      name: context.cliente_nome,
    })
    return {
      nextState: 'DONE',
      response,
    }
  }

  // User is still talking — check if they need something else
  const intent = await llm.classifyIntent(message, [
    'schedule',
    'cancel',
    'reschedule',
    'faq',
    'callback',
    'update_info',
    'price_inquiry',
    'pet_info',
    'allergy_info',
    'greeting',
    'off_topic',
    'unknown',
  ])

  // Route using shared helper (avoids duplicating DETECT_INTENT logic)
  const routed = routeByIntent(intent, context, message)
  if (routed) {
    return routed
  }

  // Just a farewell or off-topic
  const response = await llm.generate('goodbye', {
    name: context.cliente_nome,
  })

  return {
    nextState: 'DONE',
    response,
  }
}
