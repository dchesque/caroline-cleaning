// lib/ai/state-machine/handlers/callback.ts

import type { CarolState, HandlerResult, SessionContext, StateHandler } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '../../llm'
import { isNegated, parseClockTime, parseDecline, parseYesNo } from '../parsers'
import { ANY_TIME } from '../../replies'
import { handleDetectIntent } from './customer'
import { fireServerConversion } from '@/lib/tracking/server'
import { notifyAdmins } from '@/lib/services/evolutionService'

/** Answers with no time in them before the call back is scheduled without one. */
const MAX_TIME_TRIES = 2

/**
 * What the customer wrote about when to call, for the person who calls. Only one HH:MM is kept as the time, so the
 * day ("Friday at 3pm") and anything that is not a clock time ("tomorrow morning") reach that person only here.
 */
const SAID_MAX = 300
const saidSoFar = (context: SessionContext, message: string): string =>
  [context.callback_said, message.trim()].filter(Boolean).join(' / ').slice(0, SAID_MAX)

// A refusal of the call back itself, and nothing else in the message: "never mind", "no need, thanks", "I'm good", "no, don't call me"
const NO_CALL = /^(?:no[\s,]+)?(?:never ?mind|forget it|no need|(?:i.?m|i am) (?:good|fine|ok|okay|all set)|(?:please )?(?:don.?t|do not) call(?: me)?(?: back)?)(?:[\s,]+(?:thanks|thank you|please))?[\s.!]*$/i
// The call itself is refused, whatever time or time word follows: "I don't want a call, it's too late",
// "no call before I decide", "no thanks, I'll call you at 2pm", "no, don't call me at 5"
const REFUSES_CALL = /\b(?:don.?t|do not|no longer) (?:want|need)\b[^.!?]*\bcalls?\b|\bno (?:more )?calls?\b|^\s*(?:no|nope|nah)[\s,]+(?:thanks|thank you|(?:please )?(?:don.?t|do not) call)\b/i
// Read before any time is looked for, by code or by the model: a refusal never records a call back
const declines = (message: string): boolean =>
  parseDecline(message) || NO_CALL.test(message.trim()) || REFUSES_CALL.test(message)
// At the time question, after the call was accepted: an answer about WHEN ("not in the morning", "no rush",
// "any time but lunch") gives no time, and does not refuse the call either. "after all" is not about when.
const NO_PREFERENCE = /\b(?:not sure|no idea|preference|(?:doesn.?t|does not) (?:really )?matter|(?:don.?t|do not) (?:know|mind|care)|mornings?|afternoons?|evenings?|nights?|lunch|noon|any ?time|whenever|specific|particular|rush|early|late|before|after(?! all))\b/i
const STARTS_WITH_NO = /^\s*(?:no|nope|nah)\b/i
const HAS_DIGIT = /\d/
// The offer came from one of these steps: a clock time typed there is for the visit, not for a call
const DATE_OR_TIME_STEP: ReadonlyArray<CarolState | null> = ['COLLECT_TIME', 'COLLECT_DATE', 'ASK_DATE']

// A yes to the offer with more words: "yes but call after 5", "sure, tomorrow morning", "ok call me".
// Never a question, never with a no in it ("but" alone is not one), never a yes followed by a refusal ("sure, I'm good").
const YES_LEAD = /^\s*(?:yes|yeah|yep|sure)\b[\s,]*/i
const CALL_ME = /^\s*(?:ok(?:ay)?[\s,]+)?(?:please )?call me\b/i
function accepts(message: string): boolean {
  if (message.includes('?') || /\bno\b/i.test(message) || isNegated(message.replace(/\bbut\b/gi, ' '))) return false
  return CALL_ME.test(message) || (YES_LEAD.test(message) && !declines(message.replace(YES_LEAD, '')))
}

/** "No" to the call back, at the offer or at the time question: nothing is recorded and no event is fired. */
const declined = async (llm: CarolLLM): Promise<HandlerResult> => ({
  nextState: 'DETECT_INTENT',
  response: await llm.generate('anything_else', {}),
  contextUpdates: { _callback_retries: 0, pending_callback: null, callback_said: null },
})

/**
 * ASK_CALLBACK_TIME: Ask the user when they'd like to receive a callback.
 * Reached with no message when the customer asked for the call, or with the answer to "would you like a call back?".
 * That answer goes on only as a yes or a time. A no, in any wording, records nothing; anything else was not an
 * answer to the offer ("I just want to book for friday"), so it is read as a new request.
 */
export const handleAskCallbackTime: StateHandler = async (message, context, services, llm) => {
  // A call back starts here: nothing written for an earlier one goes with it
  let said: string | null = null
  if (message.trim() && parseYesNo(message) !== 'yes') {
    // A no is read before any time: "no thanks, I'll call you at 2pm" is not a call back for 2 PM
    if (declines(message) || STARTS_WITH_NO.test(message)) return declined(llm)
    if (parseClockTime(message)) {
      // Back to the step that made the offer, which asks its question again. Nothing is recorded.
      // Not when the message talks about the call ("yes, call me at 2pm"): that is the answer to the offer.
      if (DATE_OR_TIME_STEP.includes(context.previousState) && !/\bcall\b/i.test(message)) {
        return {
          // COLLECT_DATE has no question of its own for an empty message: ASK_DATE asks it
          nextState: context.previousState === 'COLLECT_TIME' ? 'COLLECT_TIME' : 'ASK_DATE',
          response: '',
          silent: true,
          contextUpdates: { retry_count: 0 },
        }
      }
      // The tries of an earlier call back do not count for this one
      return handleScheduleCallback(message, { ...context, _callback_retries: 0, callback_said: null }, services, llm)
    }
    if (!accepts(message)) {
      if (isNegated(message)) return declined(llm)
      return handleDetectIntent(message, context, services, llm)
    }
    // An acceptance with more words ("sure, on Friday morning") may already say when
    said = saidSoFar({ ...context, callback_said: null }, message)
  }

  return {
    nextState: 'SCHEDULE_CALLBACK',
    response: await llm.generate('ask_callback_time', {}),
    contextUpdates: { _callback_retries: 0, callback_said: said },
  }
}

/**
 * SCHEDULE_CALLBACK: Extract the preferred callback time and schedule it.
 */
export const handleScheduleCallback: StateHandler = async (message, context, services, llm) => {
  // A no is read first: it is not "no time given", and no clock time is read out of it
  if (declines(message)) return declined(llm)
  // "I said I don't want a call", "no call please". Not "not sure" or "not in the morning": those give no time, and no refusal.
  const negated = isNegated(message)
  const refuses = !NO_PREFERENCE.test(message) && (negated || STARTS_WITH_NO.test(message))

  // "3pm" / "15:00" by code; the model only for what code cannot read, and its HH:MM is schema-checked
  // The time is a hint for a person ("3 or so", "between 2pm and 4pm"), so no unclear-guard here.
  // A message with no number in it has no hour to find ("tomorrow morning", "not in the morning" are not 9 AM):
  // the model is not asked, so Carol never promises an hour the customer did not write. The words go in the note.
  let preferredTime = parseClockTime(message)
    ?? (HAS_DIGIT.test(message) ? (await llm.extract('callback_time', message))?.time ?? null : null)
  const said = saidSoFar(context, message)

  if (!preferredTime) {
    if (refuses) return declined(llm) // not a counted try: a refusal is never recorded as "any time"
    const retries = (context._callback_retries || 0) + 1
    if (retries < MAX_TIME_TRIES) {
      // Stay in SCHEDULE_CALLBACK so the user's next reply (the actual time) is processed here,
      // not swallowed by ASK_CALLBACK_TIME which only generates a prompt.
      return {
        nextState: 'SCHEDULE_CALLBACK',
        response: await llm.generate('ask_callback_time_again', {}),
        contextUpdates: { _callback_retries: retries, callback_said: said },
      }
    }
    // Still no time: the customer asked for the call, so it is scheduled and the team picks the time. Never a loop.
    preferredTime = ANY_TIME
  }

  return recordCallback(context, services, llm, preferredTime, said)
}

/**
 * Records the call back for the session's phone. With no phone yet it waits in `pending_callback`, and
 * CONFIRM_PHONE calls this again as soon as a number is confirmed: a call back needs the number, never the account.
 */
export async function recordCallback(
  context: SessionContext,
  services: CarolServices,
  llm: CarolLLM,
  preferredTime: string,
  said = '',
): Promise<HandlerResult> {
  if (!context.cliente_telefone) {
    return {
      nextState: 'COLLECT_PHONE',
      response: await llm.generate('callback_need_phone', {}),
      contextUpdates: { pending_callback: { preferred_time: preferredTime, said }, callback_said: null, _callback_retries: 0, retry_count: 0 },
    }
  }

  // Whatever the outcome, the waiting call back is used up: it is never recorded twice
  const failed = async (): Promise<HandlerResult> => ({
    nextState: 'DETECT_INTENT',
    response: await llm.generate('callback_error', {}),
    contextUpdates: { pending_callback: null, callback_said: null },
  })

  let result
  try {
    result = await services.scheduleCallback({
      client_id: context.cliente_id,
      phone: context.cliente_telefone,
      preferred_time: preferredTime,
      notes: `Callback requested via chat.${said ? ` Customer wrote: "${said}"` : ''}`,
    })
  } catch {
    return failed()
  }
  if (result.status !== 'scheduled') return failed()

  // The reply promises a call: the owners get who to call and when, once per call back recorded.
  // ANY_TIME is ours, not a time the customer gave. Never awaited, never throws.
  void notifyAdmins('callbackRequested', {
    name: context.cliente_nome, phone: context.cliente_telefone, time: preferredTime === ANY_TIME ? null : preferredTime,
    ...(said ? { said } : {}),
  })

  const response = await llm.generate('callback_scheduled', {
    name: context.cliente_nome,
    time: preferredTime,
  })

  // Fire Contact conversion (Meta CAPI + eventId for client dedup)
  const conversion = fireServerConversion({
    eventName: 'Contact',
    userData: {
      phone: context.cliente_telefone ?? undefined,
      first_name: context.cliente_nome ?? undefined,
      country: 'us',
    },
    customData: {
      content_name: 'Callback Requested',
      content_category: 'callback',
    },
    browserContext: context.browser_context,
  })

  return {
    nextState: 'DONE',
    response,
    contextUpdates: {
      _callback_retries: 0,
      pending_callback: null,
      callback_said: null,
      pending_conversion: {
        eventId: conversion.eventId,
        eventName: conversion.eventName,
        userData: conversion.userData as Record<string, unknown>,
        customData: conversion.customData as Record<string, unknown>,
      },
    },
  }
}
