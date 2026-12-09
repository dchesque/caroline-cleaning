// lib/ai/state-machine/handlers/customer.ts

import type { SessionContext, StateHandler } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import { extractZipFromAddress } from '../validators'
import { parseServiceType, parseYesNo } from '../parsers'
import { askAgain } from './ask-again'
import { routeByIntent } from './guardrail'
import { savePendingLeadInfo } from './faq'
import { fireServerConversion } from '@/lib/tracking/server'
import { getServiceAreaCities } from '../../coverage'
import { notifyAdmins } from '@/lib/services/evolutionService'

/**
 * NEW_CUSTOMER_NAME: Extract the customer's name from their message.
 */
export const handleNewCustomerName: StateHandler = async (message, context, _services, llm) => {
  const extracted = await llm.extract('name', message)
  // Only a name the customer typed (case and accents aside): one the model made up is asked for again
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const typed = fold(message)
  const name = extracted?.name && fold(extracted.name).split(/\s+/).every(word => typed.includes(word)) ? extracted.name : null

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

/** The customer's own words, as the team reads them in the visit's notes. */
const VISIT_NOTE_MAX = 500

/**
 * COLLECT_VISIT_PREFERENCES: The cleaning a returning customer with no service yet has in mind. Then ASK_DATE, silently.
 * What is booked stays the free 60-minute visit Carol has just announced (set when the account opened): the answer
 * is kept in the customer's own words and goes to the team with that visit.
 */
export const handleCollectVisitPreferences: StateHandler = async (message, context, _services, llm) => {
  // The model only says whether the message answers the question: nothing it writes is stored
  let answered: string | null = parseServiceType(message)
  if (!answered) {
    const read = await llm.extract('visit_preferences', message)
    answered = read?.service_type ?? read?.extra_notes ?? null
  }

  // Nothing understood: ask again, then offer a call back
  if (!answered) {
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
      service_type: 'visit',
      duration_minutes: 60,
      notas_visita: `Customer wrote in the chat: ${message.trim().slice(0, VISIT_NOTE_MAX)}`,
      retry_count: 0,
    },
  }
}

/**
 * An address that was neither saved nor checked does not stay in the session: a later booking would show it
 * while the visit is booked for what is on the client row.
 */
const NO_ADDRESS = { cliente_endereco: null, cliente_zip: null, address_awaiting_zip: null }

/** "29708", "it's 29708", "ZIP is 29708.": a ZIP and nothing else. */
const ZIP_ONLY = /^\s*(?:(?:it'?s|it is|the|my|zip|code|is)\b[\s:,]*)*(\d{5})(?:-\d{4})?[\s.!]*$/i

/** The one Lead conversion of a lead this chat created (Meta CAPI + the eventId for client-side dedup). */
function leadConversion(context: SessionContext): SessionContext['pending_conversion'] {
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
  return {
    eventId: conversion.eventId,
    eventName: conversion.eventName,
    userData: conversion.userData as Record<string, unknown>,
    customData: conversion.customData as Record<string, unknown>,
  }
}

/**
 * NEW_CUSTOMER_ADDRESS: Extract address + ZIP from the user's message.
 * If ZIP is missing, try to extract it from the address text.
 */
export const handleNewCustomerAddress: StateHandler = async (message, context, _services, llm) => {
  // The ZIP alone, in reply to "I still need the ZIP code for <address>": it completes that address
  const zipOnly = context.address_awaiting_zip ? ZIP_ONLY.exec(message)?.[1] : undefined
  if (context.address_awaiting_zip && zipOnly) {
    return {
      nextState: 'CHECK_ZIP',
      response: '',
      silent: true,
      contextUpdates: { cliente_endereco: `${context.address_awaiting_zip} ${zipOnly}`, cliente_zip: zipOnly, address_awaiting_zip: null },
    }
  }

  const extracted = await llm.extract('address', message)
  let address = extracted?.address ?? null
  const retries = (context.retry_count || 0) + 1

  if (!address || address.length < 5) {
    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('callback_offer_for', { item: 'address' }),
        contextUpdates: { ...NO_ADDRESS, retry_count: 0 },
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

  // A ZIP the customer did not type is the model's guess: it is neither checked nor stored, Carol asks for it
  if (zip && !message.includes(zip)) {
    address = address.replace(zip, '').replace(/[\s,]+$/, '')
    zip = null
  }

  if (!zip) {
    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('callback_offer_for', { item: 'ZIP code' }),
        contextUpdates: { ...NO_ADDRESS, retry_count: 0 },
      }
    }
    const response = await llm.generate('ask_zip', { address })
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response,
      // Not the client's address yet: it waits here for its ZIP
      contextUpdates: { ...NO_ADDRESS, address_awaiting_zip: address, retry_count: retries },
    }
  }

  return {
    nextState: 'CHECK_ZIP',
    response: '',
    silent: true,
    contextUpdates: {
      cliente_endereco: address,
      cliente_zip: zip,
      address_awaiting_zip: null,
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
      contextUpdates: NO_ADDRESS,
    }
  }

  let result
  try {
    result = await services.checkZipCoverage(zip)
  } catch {
    return {
      nextState: 'NEW_CUSTOMER_ADDRESS',
      response: await llm.generate('zip_check_error', {}),
      contextUpdates: NO_ADDRESS,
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
  // The address did not pass the area check: it leaves the session, whoever the customer is
  const contextUpdates: Partial<SessionContext> = { ...NO_ADDRESS }

  // Create a waitlist lead even though not covered
  if (context.cliente_nome && context.cliente_telefone) {
    try {
      // The address goes in the notes, not on the row: a client with no address on file cannot be booked a visit,
      // so this lead books nothing (in this chat or after a new lookup) before an address passes the area check
      const lead = await services.createLead({
        name: context.cliente_nome,
        phone: context.cliente_telefone,
        zip_code: context.cliente_zip,
        notes: `Waitlist - ZIP not covered${context.cliente_endereco ? `. Address given: ${context.cliente_endereco}` : ''}`,
      })
      // A row this chat created is this session's own client; an account that already existed is not opened here
      if (lead.status === 'created' && lead.client_id) {
        // One alert per row created (a number that already has a row is `existing`). Never awaited, never throws.
        void notifyAdmins('newLead', {
          name: lead.client_name ?? context.cliente_nome, phone: context.cliente_telefone,
          source: `Carol (chat) — fora da área de atendimento${context.cliente_zip ? ` (ZIP ${context.cliente_zip})` : ''}`,
        })
        contextUpdates.cliente_id = lead.client_id
        contextUpdates.pending_conversion = leadConversion(context)
        // Pet or allergy info given before there was a row to write it to
        if (context.pending_lead_info) {
          Object.assign(contextUpdates, await savePendingLeadInfo(lead.client_id, context.pending_lead_info, services))
        }
      }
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
    contextUpdates,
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
      contextUpdates: NO_ADDRESS,
    }
  }

  if (result.status === 'error') {
    return {
      nextState: 'DETECT_INTENT',
      response: await llm.generate('booking_error', {}),
      contextUpdates: NO_ADDRESS,
    }
  }

  const clientId = result.client_id

  // The number became an account after this chat looked it up (the lookup found none, so no code was asked).
  // This session neither created that account nor opened it with the code: the lookup runs again and texts one.
  // A session verified for ANOTHER account does not adopt this one either.
  if (result.status === 'existing' && clientId !== context.cliente_id) {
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

  const contextUpdates: Partial<SessionContext> = { cliente_id: clientId }
  // One Lead conversion per lead created. A client that already existed (its address was just saved) is not a new lead.
  if (result.status === 'created') {
    contextUpdates.pending_conversion = leadConversion(context)
    // The owners hear of the lead now, even if the customer stops before booking. Never awaited, never throws.
    void notifyAdmins('newLead', {
      name: result.client_name ?? context.cliente_nome, phone: context.cliente_telefone,
      service: context.service_type, source: 'Carol (chat)',
    })
  }

  // Pet or allergy info given before there was a row to write it to
  if (clientId && context.pending_lead_info) {
    Object.assign(contextUpdates, await savePendingLeadInfo(clientId, context.pending_lead_info, services))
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

  // No service chosen yet: that question first, so the answer to it is not read as a date
  if (!context.service_type) {
    return { nextState: 'ASK_SERVICE_TYPE', response: await llm.generate('ask_service_type', {}), contextUpdates }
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
  // "Want me to schedule it?" (after a price question): the same, and a yes starts the booking
  if (context.schedule_offered) {
    const answer = parseYesNo(message)
    const routed = answer === 'yes' ? routeByIntent('schedule', context, message) : null
    if (routed) return { ...routed, contextUpdates: { ...routed.contextUpdates, schedule_offered: false } }
    if (answer === 'no') {
      return {
        nextState: 'DETECT_INTENT',
        response: await llm.generate('anything_else', {}),
        contextUpdates: { schedule_offered: false },
      }
    }
  }
  // Every other answer is classified as usual, and the offer is over
  const result = await detectIntent(message, context, services, llm)
  return { ...result, contextUpdates: { ...result.contextUpdates, callback_offered: false, schedule_offered: false } }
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
