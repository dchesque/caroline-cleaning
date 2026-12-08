// lib/ai/state-machine/handlers/verify.ts
// The 6-digit code texted to an existing account's phone. Until it is typed back the context holds only
// `pending_cliente_id`: no `cliente_id`, no name, no address, no visits (the engine guard closes every account state).

import { timingSafeEqual } from 'crypto'
import type { HandlerResult, SessionContext, StateHandler } from '../types'
import { MAX_COLLECTION_RETRIES } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '../../llm'
import { extractPhoneFromText, formatPhone, hashVerificationCode, normalizePhone } from '../validators'
import { askAgain } from './ask-again'
import { savePendingLeadInfo } from './faq'
import { logger } from '@/lib/logger'

/** Codes texted in one session: the first one and two resends. */
const MAX_CODE_SENDS = 3

// A closed list, matched against the WHOLE message (lower case, no apostrophes, punctuation as spaces): a longer
// sentence that happens to contain "send" or "again" is not a request for a new code.
const WHAT = '(?:it|one|the code|the text|the sms|the message|a code|a text|my code|any code|any text|anything)'
const NEW_ONE = '(?:a |the )?(?:new|another) (?:code|one|text)'
const RESEND = new RegExp('^(?:' + [
  `(?:please |can you |could you |would you )?(?:re ?send|send)(?: me)?(?: ${WHAT}| ${NEW_ONE})?(?: again)?(?: please)?`,
  `(?:i need |i want |can i get |can i have |give me |get me )?${NEW_ONE}(?: please)?`,
  `(?:i )?(?:didnt|did not|dont|do not|havent|have not|never) (?:get|got|gotten|receive|received|see|have)(?: ${WHAT})?(?: yet)?`,
  'no (?:code|text|sms|message)(?: yet| came| arrived| received)?',
  'nothing (?:came|arrived|yet|came through)',
  '(?:it|the code|the text) (?:didnt|did not|never|hasnt|has not) (?:come|came|arrive|arrived)(?: through)?(?: yet)?',
].join('|') + ')$')
const asksForNewCode = (message: string) =>
  RESEND.test(message.toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, ' ').trim())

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
 * session, 3 this hour for the phone, 30 this hour for everyone, or the SMS cannot be sent): the call-back offer.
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
 * Only a message with digits in it is a guess, and a guess is counted in the stored session BEFORE it is compared;
 * the third wrong one ends in the call-back offer. Words alone ask for the code again and cost no guess.
 */
export const handleVerifyPhone: StateHandler = async (message, context, services, llm) => {
  const { cliente_telefone: phone, session_id: sessionId, verify_code_hash: hash, verify_expires_at: expiresAt } = context
  const guesses = context.verify_attempts ?? 0

  // No code is out (three wrong ones, or none could be texted): this session does not open the account.
  // The count alone closes it too: the turn of the third wrong code may not have been saved, and its hash is still stored.
  if (!context.pending_cliente_id || !phone || !sessionId || !hash || !expiresAt || guesses >= MAX_COLLECTION_RETRIES) {
    return offerCallBack(await llm.generate('verify_failed', {}))
  }

  // Sent here by the engine guard in the middle of a turn: there is no answer to read, so nothing is counted
  if (!message.trim()) {
    return { nextState: 'VERIFY_PHONE', response: await llm.generate('verify_ask_code', {}) }
  }

  if (asksForNewCode(message)) return sendCode(context, services, llm, 'verify_code_resent')

  // A full phone number is not a guess at the code and costs none. Another number than this session's is a
  // correction: back to "is this your number?", then its own lookup and its own code (the caps on codes still count;
  // the lookup replaces or clears what is pending for the first number).
  const typedPhone = extractPhoneFromText(message)
  const otherPhone = typedPhone ? normalizePhone(typedPhone) : null
  if (otherPhone && otherPhone !== phone) {
    return {
      nextState: 'CONFIRM_PHONE',
      response: await llm.generate('confirm_phone', { phone: formatPhone(otherPhone) }),
      contextUpdates: { cliente_telefone: otherPhone, retry_count: 0 },
    }
  }
  // The session's own number typed again: only the rest of the message can be the code
  const answer = typedPhone ? message.replace(typedPhone, ' ') : message

  // Too late (or an expiry that cannot be read): not a wrong attempt, whatever was typed
  if (!(Date.now() <= Date.parse(expiresAt))) {
    return askAgain(context, 'VERIFY_PHONE', await llm.generate('verify_expired', {}))
  }

  // No digits: not a guess. The code is asked for again (three of these in a row end in the call-back offer).
  if (!/\d/.test(answer)) {
    return askAgain(context, 'VERIFY_PHONE', await llm.generate('verify_ask_code', {}))
  }

  // The guess is counted where the next turn will read it BEFORE it is compared. A write that fails gives no
  // verdict at all, right or wrong: the engine answers its technical-problem reply and the step stays here.
  // Set on the context itself (not in contextUpdates) so no later save of this turn can store a lower count.
  const attempts = guesses + 1
  context.verify_attempts = attempts
  try {
    await services.updateSession(sessionId, context)
  } catch {
    throw Object.assign(new Error('verify: the attempt could not be saved'), { code: 'VERIFY_ATTEMPT_NOT_SAVED' })
  }

  const typed = CODE.exec(answer)?.[0].replace(/\D/g, '')
  if (!typed || !sameHash(hashVerificationCode(typed, sessionId), hash)) {
    if (attempts >= MAX_COLLECTION_RETRIES) {
      logger.warn('[verify] three wrong codes, account stays closed', { sessionId })
      return offerCallBack(await llm.generate('verify_failed', {}))
    }
    return { nextState: 'VERIFY_PHONE', response: await llm.generate('verify_wrong_code', {}) }
  }

  // The code is right: only now is the account read. It must still be the one the code was texted for.
  const result = await services.findCustomerByPhone(phone)
  if (!result.found || !result.customer || !result.client_id) {
    // The account is gone since the code was texted. A read that fails throws instead: the engine answers its
    // technical-problem reply and the step stays here, so the code can be typed again (the try was counted).
    logger.warn('[verify] account not readable after the right code', { sessionId })
    return offerCallBack(await llm.generate('verify_failed', {}))
  }
  if (result.client_id !== context.pending_cliente_id) {
    logger.warn('[verify] the account changed after the code was texted', { sessionId })
    return offerCallBack(await llm.generate('verify_failed', {}))
  }

  const account: Partial<SessionContext> = {
    phone_verified: true,
    verify_code_hash: null,
    verify_expires_at: null,
    verify_attempts: 0,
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
  // Pet or allergy info typed before the account was open: written to it now, and only now
  if (context.pending_lead_info) {
    Object.assign(account, await savePendingLeadInfo(result.client_id, context.pending_lead_info, services))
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
