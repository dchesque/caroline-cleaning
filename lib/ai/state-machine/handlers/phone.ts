// lib/ai/state-machine/handlers/phone.ts

import type { StateHandler } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import { normalizePhone, formatPhone, extractPhoneFromText } from '../validators'
import { parseYesNo } from '../parsers'
import { askAgain, readYesNo } from './ask-again'
import { sendCode } from './verify'
import { recordCallback } from './callback'

/**
 * COLLECT_PHONE: Extract and validate a US phone number from the message.
 * Max retries before offering a callback instead.
 */
export const handleCollectPhone: StateHandler = async (message, context, services, llm) => {
  // Silent/empty message means we were chained here — ask for phone directly
  if (!message || !message.trim()) {
    return {
      nextState: 'COLLECT_PHONE',
      response: await llm.generate('ask_phone_lookup', {}),
      contextUpdates: { retry_count: 0 },
    }
  }

  // Try regex extraction first (fast, reliable, no LLM needed)
  const regexPhone = extractPhoneFromText(message)
  // Fall back to LLM only if regex found nothing
  const extracted = regexPhone ? null : await llm.extract('phone', message)
  const raw = regexPhone ?? extracted?.phone ?? null

  if (!raw) {
    const retries = (context.retry_count || 0) + 1

    if (retries >= MAX_COLLECTION_RETRIES) {
      const response = await llm.generate('max_retries_phone', {})
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response,
        contextUpdates: { retry_count: retries },
      }
    }

    const response = await llm.generate('ask_phone_retry', {})
    return {
      nextState: 'COLLECT_PHONE',
      response,
      contextUpdates: { retry_count: retries },
    }
  }

  const normalized = normalizePhone(String(raw))

  if (!normalized) {
    const retries = (context.retry_count ?? 0) + 1

    if (retries >= MAX_COLLECTION_RETRIES) {
      return {
        nextState: 'ASK_CALLBACK_TIME',
        response: await llm.generate('max_retries_phone', {}),
        contextUpdates: { retry_count: retries },
      }
    }

    const response = await llm.generate('invalid_phone', {})
    return {
      nextState: 'COLLECT_PHONE',
      response,
      contextUpdates: { retry_count: retries },
    }
  }

  const formatted = formatPhone(normalized)
  return {
    nextState: 'CONFIRM_PHONE',
    response: await llm.generate('confirm_phone', { phone: formatted }),
    contextUpdates: {
      cliente_telefone: normalized,
      retry_count: 0,
    },
  }
}

/**
 * CONFIRM_PHONE: User confirms or corrects the phone number.
 */
export const handleConfirmPhone: StateHandler = async (message, context, services, llm) => {
  const phone = context.cliente_telefone
  if (!phone) {
    return { nextState: 'COLLECT_PHONE', response: await llm.generate('ask_phone_lookup', {}) }
  }

  // With a call back waiting, a yes here records it (a write): that yes is read by code only, never by the model
  const intent = context.pending_callback ? parseYesNo(message) : await readYesNo(message, llm)

  // Not understood: confirm again, nothing else happens
  if (intent === null) {
    return askAgain(context, 'CONFIRM_PHONE', await llm.generate('confirm_phone', { phone }))
  }

  if (intent === 'yes') {
    // A call back asked for before there was a number: recorded now, with no lookup and no code. It needs the
    // number only, so the session still identifies nobody; anything of an account asks for the phone again.
    if (context.pending_callback) {
      return recordCallback(context, services, llm, context.pending_callback.preferred_time, context.pending_callback.said)
    }
    // Proceed to lookup — silent transition, no user-facing message needed
    return {
      nextState: 'LOOKUP_CUSTOMER',
      response: '',
      silent: true,
      contextUpdates: { retry_count: 0 },
    }
  }

  if (intent === 'correction') {
    // "no, it's 704-555-9999": the number is in the message
    const raw = extractPhoneFromText(message) ?? (await llm.extract('phone', message))?.phone ?? ''
    const normalized = normalizePhone(String(raw))

    if (normalized) {
      const formatted = formatPhone(normalized)
      const response = await llm.generate('confirm_phone', { phone: formatted })
      return {
        nextState: 'CONFIRM_PHONE',
        response,
        contextUpdates: { cliente_telefone: normalized },
      }
    }

    // Could not extract a correction — ask again
    return {
      nextState: 'COLLECT_PHONE',
      response: await llm.generate('invalid_phone', {}),
      contextUpdates: { cliente_telefone: null },
    }
  }

  // intent === 'no' — start over
  return {
    nextState: 'COLLECT_PHONE',
    response: await llm.generate('ask_correct_phone', {}),
    contextUpdates: { cliente_telefone: null, retry_count: 0 },
  }
}

/**
 * LOOKUP_CUSTOMER: Look up a customer by phone. Silent handler.
 * If found → only the account's id is kept, as `pending_cliente_id`, and a code is texted → VERIFY_PHONE.
 * If not found → NEW_CUSTOMER_NAME to start onboarding (no code: there is no account to protect).
 */
export const handleLookupCustomer: StateHandler = async (_message, context, services, llm) => {
  const phone = context.cliente_telefone
  if (!phone) {
    // Guard: shouldn't reach here without a phone — restart collection
    return {
      nextState: 'COLLECT_PHONE',
      response: await llm.generate('ask_phone_retry', {}),
    }
  }

  const result = await services.findCustomerByPhone(phone)

  if (result.found && result.client_id) {
    // Knowing the number is not enough: nothing of the account enters the session before the texted code
    // is typed back (handleVerifyPhone reads it then). Whatever an earlier identity left is dropped too.
    const code = await sendCode(context, services, llm, 'verify_code_sent')
    return {
      ...code,
      contextUpdates: {
        ...code.contextUpdates,
        pending_cliente_id: result.client_id,
        phone_verified: false,
        cliente_id: null,
        cliente_nome: null,
        cliente_endereco: null,
        cliente_zip: null,
        cliente_email: null,
        appointments: null,
        is_returning: false,
      },
    }
  }

  // Not found — new customer flow. A code still out for a number given before is forgotten: it was for another
  // account, and with `pending_cliente_id` left the guard would send every onboarding step back to the code.
  const response = await llm.generate('ask_name', {})
  return {
    nextState: 'NEW_CUSTOMER_NAME',
    response,
    contextUpdates: { pending_cliente_id: null, verify_code_hash: null, verify_expires_at: null, verify_attempts: 0 },
  }
}
