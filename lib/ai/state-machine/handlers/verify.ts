// lib/ai/state-machine/handlers/verify.ts
// The 6-digit code texted to an existing account's phone. Until it is typed back the context holds only
// `pending_cliente_id`: no `cliente_id`, no name, no address, no visits (the engine guard closes every account state).

import { timingSafeEqual } from 'crypto'
import type { HandlerResult, SessionContext, StateHandler } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '../../llm'
import { hashVerificationCode } from '../validators'
import { askAgain } from './ask-again'
import { logger } from '@/lib/logger'

/** Codes texted in one session: the first one and two resends. */
const MAX_CODE_SENDS = 3

const RESEND = /\bre-?send\b|\bsend\b.*\bagain\b|\b(?:new|another) code\b/i
/** The first run of exactly 6 digits; `123 456` and `123-456` are the same code. */
const CODE = /(?<!\d)\d{3}[ -]?\d{3}(?!\d)/

/**
 * No code can open the account any more in this session: the hash is dropped, `pending_cliente_id` stays,
 * so the guard keeps the account closed and VERIFY_PHONE only offers the call back again.
 */
const offerCallBack = (response: string, updates: Partial<SessionContext> = {}): HandlerResult => ({
  nextState: 'ASK_CALLBACK_TIME',
  response,
  contextUpdates: { verify_code_hash: null, verify_expires_at: null, ...updates },
})

/**
 * Texts a new code and keeps only its hash; the wrong-code count starts again. Refused (3 codes in this
 * session, 3 this hour for the phone, or the SMS cannot be sent): the call-back offer.
 */
export async function sendCode(
  context: SessionContext,
  services: CarolServices,
  llm: CarolLLM,
  reply: 'verify_code_sent' | 'verify_code_resent',
): Promise<HandlerResult> {
  const sends = context.verify_sends ?? 0
  const phone = context.cliente_telefone
  const sessionId = context.session_id
  const sent = phone && sessionId && sends < MAX_CODE_SENDS
    ? await services.sendVerificationCode(phone, sessionId)
    : { sent: false as const }

  if (!sent.sent || !sent.codeHash || !sent.expiresAt) {
    return offerCallBack(await llm.generate('verify_unavailable', {}))
  }
  return {
    nextState: 'VERIFY_PHONE',
    response: await llm.generate(reply, {}),
    contextUpdates: {
      verify_code_hash: sent.codeHash,
      verify_expires_at: sent.expiresAt,
      verify_attempts: 0,
      verify_sends: sends + 1,
      retry_count: 0,
    },
  }
}

function sameHash(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a, 'hex'), Buffer.from(b, 'hex')]
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * VERIFY_PHONE: the customer types the texted code. Right and in time: the account is read into the session.
 * Anything else that is not a resend request is a wrong attempt; the third one ends in the call-back offer.
 */
export const handleVerifyPhone: StateHandler = async (message, context, services, llm) => {
  const { cliente_telefone: phone, session_id: sessionId, verify_code_hash: hash, verify_expires_at: expiresAt } = context

  // No code is out (three wrong ones, or none could be texted): this session does not open the account
  if (!context.pending_cliente_id || !phone || !sessionId || !hash || !expiresAt) {
    return offerCallBack(await llm.generate('verify_failed', {}))
  }

  // Sent here by the engine guard in the middle of a turn: there is no answer to read, so nothing is counted
  if (!message.trim()) {
    return { nextState: 'VERIFY_PHONE', response: await llm.generate('verify_ask_code', {}) }
  }

  // "the new code is 123456" is a code, not a request for another one
  const typed = CODE.exec(message)?.[0].replace(/\D/g, '')
  if (!typed && RESEND.test(message)) return sendCode(context, services, llm, 'verify_code_resent')

  // Too late (or an expiry that cannot be read): not a wrong attempt, whatever was typed
  if (!(Date.now() <= Date.parse(expiresAt))) {
    return askAgain(context, 'VERIFY_PHONE', await llm.generate('verify_expired', {}))
  }

  if (!typed || !sameHash(hashVerificationCode(typed, sessionId), hash)) {
    const attempts = (context.verify_attempts ?? 0) + 1
    if (attempts >= MAX_COLLECTION_RETRIES) {
      logger.warn('[verify] three wrong codes, account stays closed', { sessionId })
      return offerCallBack(await llm.generate('verify_failed', {}), { verify_attempts: attempts })
    }
    return {
      nextState: 'VERIFY_PHONE',
      response: await llm.generate('verify_wrong_code', {}),
      contextUpdates: { verify_attempts: attempts },
    }
  }

  // The code is right: only now is the account read. It must still be the one the code was texted for.
  const result = await services.findCustomerByPhone(phone)
  if (!result.found || !result.customer || !result.client_id || result.client_id !== context.pending_cliente_id) {
    logger.warn('[verify] the account changed after the code was texted', { sessionId })
    return offerCallBack(await llm.generate('verify_failed', {}))
  }

  const account: Partial<SessionContext> = {
    phone_verified: true,
    verify_code_hash: null,
    verify_expires_at: null,
    cliente_id: result.client_id,
    cliente_nome: result.customer.name,
    cliente_endereco: result.customer.address,
    cliente_zip: result.customer.zip_code,
    cliente_email: result.customer.email,
    is_returning: true,
    canal_preferencia: (result.customer.preferred_channel as 'sms' | 'whatsapp') ?? null,
    pets_info: result.customer.pets_details ?? null,
    // The account is read anew: a reschedule left unfinished before this does not go on into what comes next
    reschedule_from_id: null,
  }

  // A customer who has never completed a service → first visit flow. Not one with a visit already ahead (booked
  // in an earlier chat): that customer must be able to cancel or move it, so the usual path, whatever the status.
  const visitAhead = (result.upcoming_appointments ?? []).some(a => a.status === 'agendado' || a.status === 'confirmado')
  if (!result.customer.has_completed_services && !visitAhead) {
    return {
      nextState: 'EXPLAIN_FIRST_VISIT',
      response: '',
      silent: true,
      contextUpdates: { ...account, service_type: 'visit', duration_minutes: 60 },
    }
  }

  return {
    nextState: 'RETURNING_CUSTOMER',
    response: '',
    silent: true,
    contextUpdates: { ...account, appointments: result.upcoming_appointments ?? null },
  }
}
