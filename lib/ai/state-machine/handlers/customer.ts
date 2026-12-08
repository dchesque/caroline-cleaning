// lib/ai/state-machine/handlers/customer.ts

import type { StateHandler } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import { extractZipFromAddress, getDurationForService } from '../validators'
import { parseServiceType, parseYesNo } from '../parsers'
import { askAgain } from './ask-again'
import { routeByIntent } from './guardrail'
import { fireServerConversion } from '@/lib/tracking/server'
import { getServiceAreaCities } from '../../coverage'

/**
 * NEW_CUSTOMER_NAME: Extract the customer's name from their message.
 */
export const handleNewCustomerName: StateHandler = async (message, context, _services, llm) => {
  const extracted = await llm.extract('name', message)
  const name = extracted?.name ?? null

  if (!name || name.length < 2) {
    const retries = (context.retry_count || 0) + 1

    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('callback_offer_for', { item: 'name' }),
        contextUpdates: { retry_count: 0 },
      }
    }

    return {
      nextState: 'NEW_CUSTOMER_NAME',
      response: await llm.generate('ask_name', {}),
      contextUpdates: { retry_count: retries },
    }
  }

  return {
    nextState: 'EXPLAIN_FIRST_VISIT',
    response: '',
    silent: true,
    contextUpdates: {
      cliente_nome: name,
    },
  }
}

/**
 * EXPLAIN_FIRST_VISIT: Tell the customer about the free first visit / estimate.
 * - New customer (is_returning=false): ask for address next.
 * - Returning customer with no completed service (is_returning=true): ask for service preferences next.
 */
export const handleExplainFirstVisit: StateHandler = async (_message, context, _services, llm) => {
  if (context.is_returning) {
    const response = await llm.generate('explain_first_visit_returning', {
      name: context.cliente_nome,
    })
    return {
      nextState: 'COLLECT_VISIT_PREFERENCES',
      response,
    }
  }

  const response = await llm.generate('explain_first_visit', {
    name: context.cliente_nome,
  })
  return {
    nextState: 'NEW_CUSTOMER_ADDRESS',
    response,
  }
}

/**
 * COLLECT_VISIT_PREFERENCES: Collect service type and notes from returning customer
 * who needs a first visit. Then route to ASK_DATE silently.
 */
export const handleCollectVisitPreferences: StateHandler = async (message, context, _services, llm) => {
  const extracted = await llm.extract('visit_preferences', message)
  // The model is still asked for the notes; the service type comes from the words first
  const serviceType = parseServiceType(message) ?? extracted?.service_type ?? null
  const notes = extracted?.extra_notes ?? null

  // Nothing understood: ask again, then offer a call back
  if (!serviceType && !notes) {
    return askAgain(
      context,
      'COLLECT_VISIT_PREFERENCES',
      await llm.generate('ask_visit_preferences', { name: context.cliente_nome }),
    )
  }

  return {
    nextState: 'ASK_DATE',
    response: '',
    silent: true,
    contextUpdates: {
      service_type: serviceType ?? 'visit',
      duration_minutes: 60,
      ...(notes ? { notas_visita: notes } : {}),
      retry_count: 0,
    },
  }
}

/**
 * NEW_CUSTOMER_ADDRESS: Extract address + ZIP from the user's message.
 * If ZIP is missing, try to extract it from the address text.
 */
export const handleNewCustomerAddress: StateHandler = async (message, context, _services, llm) => {
  const extracted = await llm.extract('address', message)
  const address = extracted?.address ?? null
  const retries = (context.retry_count || 0) + 1

  if (!address || address.length < 5) {
    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('callback_offer_for', { item: 'address' }),
        contextUpdates: { retry_count: 0 },
      }
    }
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('ask_address_again', {}),
      contextUpdates: { retry_count: retries },
    }
  }

  let zip = extracted?.zip_code ?? null

  if (!zip) {
    zip = extractZipFromAddress(address)
  }

  if (!zip) {
    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('callback_offer_for', { item: 'ZIP code' }),
        contextUpdates: { cliente_endereco: address, retry_count: 0 },
      }
    }
    const response = await llm.generate('ask_zip', { address })
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response,
      contextUpdates: { cliente_endereco: address, retry_count: retries },
    }
  }

  return {
    nextState: 'CHECK_ZIP',
    response: '',
    silent: true,
    contextUpdates: {
      cliente_endereco: address,
      cliente_zip: zip,
    },
  }
}

/**
 * CHECK_ZIP: Verify service area coverage. Silent handler.
 */
export const handleCheckZip: StateHandler = async (_message, context, services, llm) => {
  const zip = context.cliente_zip
  if (!zip) {
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('need_zip', {}),
    }
  }

  let result
  try {
    result = await services.checkZipCoverage(zip)
  } catch {
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('zip_check_error', {}),
    }
  }

  if (result.covered) {
    return {
      nextState: 'CREATE_LEAD',
      response: '',
      silent: true,
    }
  }

  return {
    nextState: 'ZIP_NOT_COVERED',
    response: '',
    silent: true,
  }
}

/**
 * ZIP_NOT_COVERED: Inform user we don't cover their area.
 * Still create a lead on the waitlist.
 */
export const handleZipNotCovered: StateHandler = async (_message, context, services, llm) => {
  // Create a waitlist lead even though not covered
  if (context.cliente_nome && context.cliente_telefone) {
    try {
      await services.createLead({
        name: context.cliente_nome,
        phone: context.cliente_telefone,
        address: context.cliente_endereco,
        zip_code: context.cliente_zip,
        notes: 'Waitlist - ZIP not covered',
      })
    } catch {
      // Non-critical — waitlist add failed, still inform user
    }
  }

  const cities = await getServiceAreaCities()
  const response = await llm.generate('zip_not_covered', {
    name: context.cliente_nome,
    cities: [...cities.nc.map(c => `${c} NC`), ...cities.sc.map(c => `${c} SC`)],
  })

  return {
    nextState: 'DONE',
    response,
  }
}

/**
 * CREATE_LEAD: Persist the new customer as a lead. Silent handler.
 */
export const handleCreateLead: StateHandler = async (_message, context, services, llm) => {
  let result
  try {
    result = await services.createLead({
      name: context.cliente_nome ?? 'New Lead',
      phone: context.cliente_telefone ?? '',
      email: context.cliente_email,
      address: context.cliente_endereco,
      zip_code: context.cliente_zip,
    })
  } catch {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('booking_error', {}),
    }
  }

  if (result.status === 'error') {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('booking_error', {}),
    }
  }

  const clientId = result.client_id

  // The number became an account after this chat looked it up (the lookup found none, so no code was asked).
  // This session neither created that account nor opened it with the code: the lookup runs again and texts one.
  if (result.status === 'existing' && clientId !== context.cliente_id && !context.phone_verified) {
    return { nextState: 'LOOKUP_CUSTOMER', response: '', silent: true }
  }

  // The client already existed: createLead wrote nothing, so the address just given (its ZIP passed CHECK_ZIP)
  // is still only in this conversation. Save it, or the visit would be booked on what is on file (or refused
  // for having none). Never without both values: an empty one must not replace a stored address.
  if (result.status === 'existing' && clientId && context.cliente_endereco && context.cliente_zip) {
    let saved = false
    try {
      const update = await services.updateLead(clientId, {
        endereco_completo: context.cliente_endereco,
        zip_code: context.cliente_zip,
      })
      saved = update.status === 'updated'
        && update.updated_fields.includes('endereco_completo') && update.updated_fields.includes('zip_code')
    } catch {
      // answered below
    }
    // Not saved: no summary and no booking on it. Ask again; the summary guard needs an address in the context.
    if (!saved) {
      return {
        nextState: 'NEW_CUSTOMER_ADDRESS',
        response: await llm.generate('need_address', {}),
        contextUpdates: { cliente_id: clientId, cliente_endereco: null, cliente_zip: null },
      }
    }
  }

  // Fire Lead conversion (Meta CAPI + return eventId for client-side dedup)
  const conversion = fireServerConversion({
    eventName: 'Lead',
    userData: {
      phone: context.cliente_telefone ?? undefined,
      email: context.cliente_email ?? undefined,
      first_name: context.cliente_nome ?? undefined,
      zip_code: context.cliente_zip ?? undefined,
      country: 'us',
    },
    customData: {
      content_category: 'lead',
      content_name: 'Carol Chat Lead',
    },
    browserContext: context.browser_context,
  })

  const contextUpdates = {
    cliente_id: clientId,
    pending_conversion: {
      eventId: conversion.eventId,
      eventName: conversion.eventName,
      userData: conversion.userData as Record<string, unknown>,
      customData: conversion.customData as Record<string, unknown>,
    },
  }

  // The address was the only piece missing at the summary: date and time are chosen, do not ask them again.
  // As on every way into a summary, a booking_id from an earlier visit does not go with it.
  if (context.selected_date && context.selected_time) {
    return {
      nextState: 'CONFIRM_SUMMARY',
      response: '',
      silent: true,
      contextUpdates: { ...contextUpdates, booking_id: null, booking_confirmed: false },
    }
  }

  return { nextState: 'ASK_DATE', response: await llm.generate('ask_date', {}), contextUpdates }
}

/**
 * RETURNING_CUSTOMER: Greet a known customer by name and wait for their intent.
 */
export const handleReturningCustomer: StateHandler = async (_message, context, _services, llm) => {
  const response = await llm.generate('greet_returning', {
    name: context.cliente_nome,
  })

  return {
    nextState: 'DETECT_INTENT',
    response,
  }
}

/**
 * DETECT_INTENT: Classify what the user wants and route to the right flow.
 */
export const handleDetectIntent: StateHandler = async (message, context, services, llm) => {
  // The FAQ fallback asked "Would you like a call back?": read the answer with code, no model
  if (context.callback_offered) {
    const answer = parseYesNo(message)
    if (answer === 'yes') {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: '',
        silent: true,
        contextUpdates: { previousState: context.state, intent_retry_count: 0, callback_offered: false },
      }
    }
    if (answer === 'no') {
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('anything_else', {}),
        contextUpdates: { callback_offered: false },
      }
    }
  }
  // Every other answer is classified as usual, and the offer is over
  const result = await detectIntent(message, context, services, llm)
  return { ...result, contextUpdates: { ...result.contextUpdates, callback_offered: false } }
}

const detectIntent: StateHandler = async (message, context, _services, llm) => {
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
    'off_topic',
    'greeting',
    'unknown',
  ])

  const intentRetries = (context.intent_retry_count as number) || 0

  // Use shared routing helper for known intents
  const routed = routeByIntent(intent, context, message)
  if (routed) {
    return routed
  }

  // greeting / unknown / unrecognized — ask again or escalate
  const retries = intentRetries + 1

  if (retries >= MAX_COLLECTION_RETRIES) {
    // Escalate to callback after 3 failed classifications
    const response = await llm.generate('ask_intent', { name: context.cliente_nome })
    return {
      nextState: 'ASK_CALLBACK_TIME',
      response: `${response}\n\n${await llm.generate('callback_offer', {})}`,
      contextUpdates: { intent_retry_count: 0 },
    }
  }

  const response = await llm.generate('ask_intent', { name: context.cliente_nome })
  return {
    nextState: 'DETECT_INTENT',
    response,
    contextUpdates: { intent_retry_count: retries },
  }
}
