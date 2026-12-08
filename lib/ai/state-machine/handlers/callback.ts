// lib/ai/state-machine/handlers/callback.ts

import type { HandlerResult, SessionContext, StateHandler } from '../types'
import type { CarolServices } from '@/lib/services/carol-services'
import type { CarolLLM } from '../../llm'
import { isNegated, parseClockTime, parseDecline, parseYesNo } from '../parsers'
import { ANY_TIME } from '../../replies'
import { handleDetectIntent } from './customer'
import { fireServerConversion } from '@/lib/tracking/server'

/** Answers with no time in them before the call back is scheduled without one. */
const MAX_TIME_TRIES = 2

// A refusal of the call back itself, and nothing else in the message: "never mind", "no need, thanks", "I'm good", "no, don't call me"
const NO_CALL = /^(?:no[\s,]+)?(?:never ?mind|forget it|no need|(?:i.?m|i am) (?:good|fine|ok|okay|all set)|(?:please )?(?:don.?t|do not) call(?: me)?(?: back)?)(?:[\s,]+(?:thanks|thank you|please))?[\s.!]*$/i
const declines = (message: string): boolean => parseDecline(message) || NO_CALL.test(message.trim())
// At the time question, after the call was accepted: no time is given, and the call is not refused either
const NO_PREFERENCE = /\b(?:not sure|no idea|no preference|(?:doesn.?t|does not) matter|(?:don.?t|do not) (?:know|mind|care))\b/i
const STARTS_WITH_NO = /^\s*(?:no|nope|nah)\b/i
const HAS_DIGIT = /\d/

/** "No" to the call back, at the offer or at the time question: nothing is recorded and no event is fired. */
const declined = async (llm: CarolLLM): Promise<HandlerResult> => ({
  nextState: 'DETECT_INTENT',
  response: await llm.generate('anything_else', {}),
  contextUpdates: { _callback_retries: 0, pending_callback: null },
})

/**
 * ASK_CALLBACK_TIME: Ask the user when they'd like to receive a callback.
 * Reached with no message when the customer asked for the call, or with the answer to "would you like a call back?".
 * That answer goes on only as a yes or a time. A no, in any wording, records nothing; anything else was not an
 * answer to the offer ("I just want to book for friday"), so it is read as a new request.
 */
export const handleAskCallbackTime: StateHandler = async (message, context, services, llm) => {
  if (message.trim() && parseYesNo(message) !== 'yes') {
    // The tries of an earlier call back do not count for this one
    if (parseClockTime(message)) return handleScheduleCallback(message, { ...context, _callback_retries: 0 }, services, llm)
    if (declines(message) || isNegated(message) || STARTS_WITH_NO.test(message)) return declined(llm)
    return handleDetectIntent(message, context, services, llm)
  }

  return {
    nextState: 'SCHEDULE_CALLBACK',
    response: await llm.generate('ask_callback_time', {}),
    contextUpdates: { _callback_retries: 0 },
  }
}

/**
 * SCHEDULE_CALLBACK: Extract the preferred callback time and schedule it.
 */
export const handleScheduleCallback: StateHandler = async (message, context, services, llm) => {
  // A no is read first: it is not "no time given"
  if (declines(message)) return declined(llm)
  // "I said I don't want a call", "no call please". Not "not sure" or "doesn't matter": those give no time, and no refusal.
  const refuses = !NO_PREFERENCE.test(message) && (isNegated(message) || STARTS_WITH_NO.test(message))

  // "3pm" / "15:00" by code; the model only for what code cannot read, and its HH:MM is schema-checked
  // The time is a hint for a person ("3 or so", "between 2pm and 4pm"), so no unclear-guard here.
  // A refusal with no number in it has no time to find: the model is not asked.
  let preferredTime = parseClockTime(message)
    ?? (refuses && !HAS_DIGIT.test(message) ? null : (await llm.extract('callback_time', message))?.time ?? null)

  if (!preferredTime) {
    if (refuses) return declined(llm) // not a counted try: a refusal is never recorded as "any time"
    const retries = (context._callback_retries || 0) + 1
    if (retries < MAX_TIME_TRIES) {
      // Stay in SCHEDULE_CALLBACK so the user's next reply (the actual time) is processed here,
      // not swallowed by ASK_CALLBACK_TIME which only generates a prompt.
      return {
        nextState: 'SCHEDULE_CALLBACK',
        response: await llm.generate('ask_callback_time_again', {}),
        contextUpdates: { _callback_retries: retries },
      }
    }
    // Still no time: the customer asked for the call, so it is scheduled and the team picks the time. Never a loop.
    preferredTime = ANY_TIME
  }

  return recordCallback(context, services, llm, preferredTime)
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
): Promise<HandlerResult> {
  if (!context.cliente_telefone) {
    return {
      nextState: 'COLLECT_PHONE',
      response: await llm.generate('callback_need_phone', {}),
      contextUpdates: { pending_callback: { preferred_time: preferredTime }, _callback_retries: 0, retry_count: 0 },
    }
  }

  // Whatever the outcome, the waiting call back is used up: it is never recorded twice
  const failed = async (): Promise<HandlerResult> => ({
    nextState: 'DETECT_INTENT',
    response: await llm.generate('callback_error', {}),
    contextUpdates: { pending_callback: null },
  })

  let result
  try {
    result = await services.scheduleCallback({
      client_id: context.cliente_id,
      phone: context.cliente_telefone,
      preferred_time: preferredTime,
      notes: 'Callback requested via chat.',
    })
  } catch {
    return failed()
  }
  if (result.status !== 'scheduled') return failed()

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
      pending_conversion: {
        eventId: conversion.eventId,
        eventName: conversion.eventName,
        userData: conversion.userData as Record<string, unknown>,
        customData: conversion.customData as Record<string, unknown>,
      },
    },
  }
}
